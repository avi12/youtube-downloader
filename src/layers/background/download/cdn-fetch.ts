import { createLogger, LogScope } from "@/lib/utils/logger";
import { readStreamToBuffer, StreamStallError } from "@/lib/utils/stream";
import type { Prettify } from "@/types";

const log = createLogger(LogScope.Background);

const MAX_CDN_RETRY_ATTEMPTS = 10;
const RETRY_BASE_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 30_000;
const FETCH_HEADER_TIMEOUT_MS = 30_000;
const HTTP_STATUS_RANGE_NOT_SATISFIABLE = 416;
const HTTP_STATUS_OK = 200;
const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
const HTTP_STATUS_SERVER_ERROR_MIN = 500;
type MergeUint8ArraysParams = Prettify<{
  first: Uint8Array;
  second: Uint8Array;
}>;
function mergeUint8Arrays({ first, second }: MergeUint8ArraysParams) {
  const merged = new Uint8Array(first.byteLength + second.byteLength);
  merged.set(first, 0);
  merged.set(second, first.byteLength);
  return merged;
}

type AttemptFetchParams = Prettify<{
  url: string;
  signal: AbortSignal;
  byteOffset: number;
}>;
async function attemptFetch({ url, signal, byteOffset }: AttemptFetchParams) {
  const headerTimeoutController = new AbortController();
  const timeoutId = setTimeout(() => headerTimeoutController.abort(), FETCH_HEADER_TIMEOUT_MS);
  function abortOnUserCancel() {
    headerTimeoutController.abort();
  }
  signal.addEventListener("abort", abortOnUserCancel, { once: true });

  try {
    const response = await fetch(url, {
      signal: headerTimeoutController.signal,
      credentials: "include",
      ...byteOffset > 0 && {
        headers: {
          Range: `bytes=${byteOffset}-`
        }
      }
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    signal.removeEventListener("abort", abortOnUserCancel);
    throw error;
  }
}

type WaitBeforeRetryParams = Prettify<{
  attempt: number;
  reason: string;
  error?: unknown;
}>;
async function waitBeforeRetry({ attempt, reason, error }: WaitBeforeRetryParams) {
  const delay = Math.min(RETRY_BASE_DELAY_MS * (2 ** attempt), RETRY_MAX_DELAY_MS);
  const message = `${reason}, retrying (${attempt + 1}/${MAX_CDN_RETRY_ATTEMPTS})`;
  if (error === undefined) {
    log.warn(message);
  } else {
    log.warn(message, error);
  }

  await new Promise<void>(resolve => setTimeout(resolve, delay));
}

type AppendDataParams = Prettify<{
  partialData: Uint8Array | null;
  data: Uint8Array;
}>;
function appendData({ partialData, data }: AppendDataParams) {
  return partialData ? mergeUint8Arrays({
    first: partialData,
    second: data
  }) : data;
}

function isRetryableStatus(status: number) {
  return status >= HTTP_STATUS_SERVER_ERROR_MIN || status === HTTP_STATUS_TOO_MANY_REQUESTS;
}

type ReadResponseBodyParams = Prettify<{
  response: Response;
  onBytes: (bytes: number) => void;
  onChunk?: (chunk: Uint8Array) => void;
}>;
async function readResponseBody({ response, onBytes, onChunk }: ReadResponseBodyParams) {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    onBytes(buffer.byteLength);
    return new Uint8Array(buffer);
  }

  return readStreamToBuffer({
    reader: response.body.getReader(),
    expectedBytes: parseInt(response.headers.get("Content-Length") ?? "0", 10),
    onBytesReceived: onBytes,
    onChunk
  });
}

async function fetchOutcome(params: AttemptFetchParams) {
  try {
    return { response: await attemptFetch(params) };
  } catch (error) {
    return { error };
  }
}

type FetchWithProgressParams = Prettify<{
  url: string;
  signal: AbortSignal;
  onBytesReceived: (bytes: number) => void;
  initialData?: Uint8Array;
  onChunk?: (chunk: Uint8Array) => void;
}>;
export async function fetchWithProgress(
  { url, signal, onBytesReceived, initialData, onChunk }: FetchWithProgressParams
) {
  let partialData: Uint8Array | null = initialData ?? null;
  let byteOffset = initialData?.byteLength ?? 0;
  if (byteOffset > 0) {
    onBytesReceived(byteOffset);
  }

  let consecutiveRetries = 0;
  let stallsWithoutProgress = 0;
  function onBytes(bytes: number) {
    byteOffset += bytes;
    onBytesReceived(bytes);
  }

  while (true) {
    const isLastAttempt = consecutiveRetries >= MAX_CDN_RETRY_ATTEMPTS;
    const outcome = await fetchOutcome({
      url,
      signal,
      byteOffset
    });
    if (!outcome.response) {
      if (signal.aborted || isLastAttempt) {
        throw outcome.error;
      }

      await waitBeforeRetry({
        attempt: consecutiveRetries,
        reason: `CDN fetch error at byte ${byteOffset}`,
        error: outcome.error
      });
      consecutiveRetries++;
      continue;
    }

    const { response } = outcome;
    if (response.status === HTTP_STATUS_RANGE_NOT_SATISFIABLE) {
      if (partialData?.byteLength) {
        return partialData;
      }

      throw new Error(`HTTP ${HTTP_STATUS_RANGE_NOT_SATISFIABLE} Range Not Satisfiable`);
    }

    if (!response.ok) {
      const isUnrecoverable = !isRetryableStatus(response.status) || isLastAttempt;
      if (isUnrecoverable) {
        throw new Error(`HTTP ${response.status} fetching stream`);
      }

      await waitBeforeRetry({
        attempt: consecutiveRetries,
        reason: `CDN HTTP ${response.status} at byte ${byteOffset}`
      });
      consecutiveRetries++;
      continue;
    }

    const isRangeRequestIgnored = byteOffset > 0 && response.status === HTTP_STATUS_OK;
    if (isRangeRequestIgnored) {
      if (onChunk) {
        return new Uint8Array(0);
      }

      onBytesReceived(-byteOffset);
      byteOffset = 0;
      partialData = null;
    }

    consecutiveRetries = 0;
    try {
      return appendData({
        partialData,
        data: await readResponseBody({
          response,
          onBytes,
          onChunk
        })
      });
    } catch (error) {
      if (!(error instanceof StreamStallError)) {
        throw error;
      }

      if (onChunk) {
        return new Uint8Array(0);
      }

      // A stream that keeps stalling without delivering a byte would otherwise retry forever
      stallsWithoutProgress = error.partialData.byteLength > 0 ? 0 : stallsWithoutProgress + 1;

      if (stallsWithoutProgress > MAX_CDN_RETRY_ATTEMPTS) {
        throw error;
      }

      partialData = appendData({
        partialData,
        data: error.partialData
      });
      await waitBeforeRetry({
        attempt: consecutiveRetries,
        reason: `CDN stream interrupted at byte ${byteOffset}`
      });
      consecutiveRetries++;
    }
  }
}
