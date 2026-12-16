import { required } from "@/lib/required";
import { isVideoCancelled } from "@/layers/background/handlers/pipeline-state";
import { MessageType, sendMessageToTab } from "@/lib/messaging/messaging";
import { interruptedDownloadsItem, mutateStorageItem } from "@/lib/storage/storage";
import { createLogger, LogScope } from "@/lib/utils/logger";
import { ProgressType } from "@/types";
import type { DownloadRequest, Prettify } from "@/types";

const log = createLogger(LogScope.Background);

const MAX_AUTO_RETRY_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [5_000, 20_000, 60_000];

const pendingNetworkRetries = new Map<string, {
  request: DownloadRequest;
  tabId: number;
}>();

const pendingBackoffTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
const autoRetryAttempts = new Map<string, number>();

async function persistInterruptedDownload(request: DownloadRequest) {
  await mutateStorageItem({
    item: interruptedDownloadsItem,
    mutator(current) {
      current[request.videoId] = {
        videoId: request.videoId,
        type: request.type,
        filenameOutput: request.filenameOutput,
        videoItag: request.videoItag,
        audioItag: request.audioItag,
        timestamp: Date.now()
      };
    }
  });
}

export async function clearInterruptedDownload(videoId: string) {
  await mutateStorageItem({
    item: interruptedDownloadsItem,
    mutator(current) {
      delete current[videoId];
    }
  });
}

export async function dropPendingRetry(videoId: string) {
  pendingNetworkRetries.delete(videoId);
  const timeoutId = pendingBackoffTimeouts.get(videoId);
  if (timeoutId) {
    clearTimeout(timeoutId);
    pendingBackoffTimeouts.delete(videoId);
  }

  autoRetryAttempts.delete(videoId);
  await clearInterruptedDownload(videoId);
}

// Conservative classification. A throw is "recoverable" only if the message
// matches a known-transient pattern. Anything else (FFmpeg failure, OPFS error,
// codec parse, attestation wall) falls through to the terminal Retry state.
const RECOVERABLE_PATTERNS = [
  /HTTP\s*5\d\d/i,
  /HTTP\s*429/i,
  /NetworkError/i,
  /Failed to fetch/i,
  /network request failed/i,
  /ECONN/i,
  /ETIMEDOUT/i,
  /timeout/i,
  /chunk fetch failed/i,
  /chunk fetch empty/i,
  /chunk fetch HTTP 5/i,
  /stall/i
];
function describeError(error: unknown) {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const { cause } = error;
  if (cause instanceof Error) {
    return `${error.message} ${cause.message}`;
  }

  const causeText = typeof cause === "string" ? cause : "";
  return `${error.message} ${causeText}`;
}

export function isRecoverableError(error: unknown) {
  const message = describeError(error);
  return RECOVERABLE_PATTERNS.some(pattern => pattern.test(message));
}

// The video itself is gone (removed, private, or region-blocked), so retrying
// can't help. LOGIN_REQUIRED is deliberately excluded: on the ANDROID_VR path it
// signals the anti-bot gate, which the page-proxy fallback and auto-retry handle.
const UNAVAILABLE_PATTERNS = [
  /not playable:\s*UNPLAYABLE/i,
  /not playable:\s*ERROR/i
];
export function isVideoUnavailableError(error: unknown) {
  const message = describeError(error);
  return UNAVAILABLE_PATTERNS.some(pattern => pattern.test(message));
}

type QueueNetworkRetryParams = Prettify<{
  request: DownloadRequest;
  tabId: number;
}>;
export async function queueNetworkRetry({ request, tabId }: QueueNetworkRetryParams) {
  pendingNetworkRetries.set(request.videoId, {
    request,
    tabId
  });
  await persistInterruptedDownload(request);
  await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
     data: {
    videoId: request.videoId,
    progress: 0,
    progressType: ProgressType.Video,
    isRemoved: true,
    isInterrupted: true
  },
     tabId 
});
}

type StartBackgroundDownloadFn = (params: {
  request: DownloadRequest;
  tabId: number;
}) => Promise<void>;

type ScheduleAutoRetryParams = Prettify<{
  request: DownloadRequest;
  tabId: number;
  startBackgroundDownload: StartBackgroundDownloadFn;
}>;
export async function scheduleAutoRetry({ request, tabId, startBackgroundDownload }: ScheduleAutoRetryParams) {
  const { videoId } = request;
  const isRetryPending = pendingBackoffTimeouts.has(videoId);
  if (isRetryPending) {
    return true;
  }

  const previousAttempts = autoRetryAttempts.get(videoId) ?? 0;
  const isRetriesExhausted = previousAttempts >= MAX_AUTO_RETRY_ATTEMPTS;
  if (isRetriesExhausted) {
    autoRetryAttempts.delete(videoId);
    return false;
  }

  const delayMs = RETRY_BACKOFF_MS[previousAttempts] ?? required(RETRY_BACKOFF_MS.at(-1));
  autoRetryAttempts.set(videoId, previousAttempts + 1);
  log.warn(
    `Auto-retry ${previousAttempts + 1}/${MAX_AUTO_RETRY_ATTEMPTS} for ${videoId} in ${delayMs}ms`
  );

  const timeoutId = setTimeout(async () => {
    pendingBackoffTimeouts.delete(videoId);
    const isCancelled = isVideoCancelled(videoId);
    if (isCancelled) {
      autoRetryAttempts.delete(videoId);
      return;
    }

    await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
       data: {
      videoId,
      progress: 0,
      progressType: ProgressType.Video
    },
       tabId 
});
    await startBackgroundDownload({
      request,
      tabId
    });
  }, delayMs);
  pendingBackoffTimeouts.set(videoId, timeoutId);

  await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
     data: {
    videoId,
    progress: 0,
    progressType: ProgressType.Video,
    isRemoved: true,
    isInterrupted: true
  },
     tabId 
});
  return true;
}

export function clearAutoRetryCounter(videoId: string) {
  autoRetryAttempts.delete(videoId);
}

export function registerOnlineRetryListener(startBackgroundDownload: StartBackgroundDownloadFn) {
  addEventListener("online", async () => {
    const retries = [...pendingNetworkRetries.values()];
    pendingNetworkRetries.clear();
    for (const { request, tabId } of retries) {
      await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
         data: {
        videoId: request.videoId,
        progress: 0,
        progressType: ProgressType.Video
      },
         tabId 
});
      await startBackgroundDownload({
        request,
        tabId
      });
    }
  });
}
