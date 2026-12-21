import { copyToArrayBuffer, createStreamingCallbacks, postToParent } from "./parent-messages";
import { buildStreamEnd } from "./stream-end";
import {
  FrameCommandKind,
  isFrameCommand,
  WorkerMessageKind,
} from "@/layers/processing/worker-frame-messages";
import { createLogger, LogScope } from "@/lib/utils/logger";
import { DownloadType } from "@/types";
import type { DownloadRequest, Prettify, VideoMetadata } from "@/types";
import type { DownloadResult } from "#background/download/background-downloader";
import { downloadViaCdn } from "#background/download/cdn-downloader";
import { downloadViaSabr } from "#background/download/sabr-downloader";
import { createSabrStallTimer } from "#background/download/sabr-stall-timer";

const log = createLogger(LogScope.Worker);

const abortController = new AbortController();
const { signal } = abortController;

addEventListener(
  "message",
  (event) => {
    const isExternalOrigin = event.origin !== location.origin;
    if (isExternalOrigin) {
      return;
    }

    const command: unknown = event.data;
    if (!isFrameCommand(command)) {
      return;
    }

    if (command.type === FrameCommandKind.Cancel) {
      abortController.abort();
      return;
    }

    runDownload(command).catch(() => {});
  },
  { once: false },
);

type DownloadContext = Prettify<{
  request: DownloadRequest;
  tabId: number;
}>;

type SabrResult = Awaited<ReturnType<typeof downloadViaSabr>>;
type CdnResult = Awaited<ReturnType<typeof downloadViaCdn>>;

async function trySabrWithStallTimer({ request, tabId }: DownloadContext) {
  const stallTimer = createSabrStallTimer(signal);
  const isStreaming = request.type !== DownloadType.Audio;

  try {
    return await downloadViaSabr({
      request,
      signal: stallTimer.signal,
      tabId,
      onProgress: stallTimer.onProgress,
      ...(isStreaming &&
        createStreamingCallbacks({
          videoId: request.videoId,
          tabId,
        })),
    });
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }

    log.warn("SABR failed, trying CDN:", error);
    return null;
  } finally {
    stallTimer.cleanup();
  }
}

type IsSabrIncompleteParams = Prettify<{
  type: DownloadType;
  sabrResult: SabrResult | null;
}>;
function isSabrIncomplete({ type, sabrResult }: IsSabrIncompleteParams) {
  const isStreamed = !!sabrResult?.streamedToOffscreen;
  const isVideoOnly = type === DownloadType.Video;
  const isAudioDataMissing = !isVideoOnly && !sabrResult?.audioData?.byteLength && !isStreamed;
  const isVideoDataMissing = isVideoOnly && !sabrResult?.videoData?.byteLength;
  return isAudioDataMissing || isVideoDataMissing || sabrResult?.isPartialVideo || sabrResult?.isPartialAudio;
}

type TryCdnFallbackParams = Prettify<DownloadContext & { sabrResult: SabrResult | null }>;
async function tryCdnFallback({ request, tabId, sabrResult }: TryCdnFallbackParams) {
  const { videoId, type, resolvedVideoUrl, resolvedAudioUrl } = request;
  const isCdnUrlsPresent = !!(resolvedVideoUrl || resolvedAudioUrl);
  const shouldUseCdn = isSabrIncomplete({
    type,
    sabrResult,
  }) && isCdnUrlsPresent;
  if (!shouldUseCdn) {
    return null;
  }

  const partialAudioData = sabrResult?.isPartialAudio
    ? (sabrResult.audioData ?? undefined)
    : undefined;
  const isStreaming = type !== DownloadType.Audio && !partialAudioData;

  return downloadViaCdn({
    request,
    signal,
    videoId,
    tabId,
    partialAudioData,
    ...(isStreaming &&
      createStreamingCallbacks({
        videoId,
        tabId,
      })),
  }).catch((error) => {
    if (signal.aborted) {
      throw error;
    }

    log.warn("CDN failed:", error);
    return null;
  });
}

function postMissingData({ request, tabId }: DownloadContext) {
  const isDirectUrlEligible = request.type === DownloadType.Audio && !!request.resolvedAudioUrl;
  postToParent({
    message: {
      type: isDirectUrlEligible
        ? WorkerMessageKind.NeedsDirectUrl
        : WorkerMessageKind.NeedsFallback,
      videoId: request.videoId,
      tabId,
      request,
    },
  });
}

function toArrayBuffer(data: Uint8Array | null | undefined) {
  return data?.byteLength ? copyToArrayBuffer(data) : null;
}

type PostCompleteParams = Prettify<
  DownloadContext & {
    enrichedMetadata: VideoMetadata | null;
    result: NonNullable<SabrResult | CdnResult>;
  }
>;
function postComplete({ request, tabId, enrichedMetadata, result }: PostCompleteParams) {
  const additionalAudioTracks: DownloadResult["additionalAudioTracks"] =
    result.additionalAudioTracks ?? [];
  const isStreamed = result.streamedToOffscreen === true;
  const videoBuffer = isStreamed ? null : toArrayBuffer(result.videoData);
  const audioBuffers = [
    isStreamed ? null : toArrayBuffer(result.audioData),
    ...additionalAudioTracks.map((track) => toArrayBuffer(track.data)),
  ];
  const transferList = [videoBuffer, ...audioBuffers].filter((buffer) => buffer !== null);
  postToParent({
    message: {
      type: WorkerMessageKind.Complete,
      videoId: request.videoId,
      streamEnd: buildStreamEnd({
        request,
        tabId,
        enrichedMetadata,
        additionalAudioTracks,
      }),
      videoBuffer,
      audioBuffers,
    },
    transferList,
  });
}

type RunDownloadParams = Prettify<DownloadContext & { enrichedMetadata: VideoMetadata | null }>;
async function runDownload({ request, tabId, enrichedMetadata }: RunDownloadParams) {
  const { videoId } = request;

  try {
    const sabrResult = await trySabrWithStallTimer({
      request,
      tabId,
    });
    if (signal.aborted) {
      return;
    }

    const isSabrPartial = !!(sabrResult?.isPartialVideo || sabrResult?.isPartialAudio);
    const isSabrStreamPartial = !!sabrResult?.streamedToOffscreen && isSabrPartial;
    if (isSabrStreamPartial) {
      postToParent({
        message: {
          type: WorkerMessageKind.DiscardStreams,
          videoId,
        },
      });
    }

    const cdnResult = await tryCdnFallback({
      request,
      tabId,
      sabrResult,
    });
    if (signal.aborted) {
      return;
    }

    const result = cdnResult ?? sabrResult;
    const isPartialUnrecovered = !cdnResult && isSabrPartial;
    const isEmpty =
      !result?.videoData?.byteLength &&
      !result?.audioData?.byteLength &&
      !result?.streamedToOffscreen;
    if (!result || isPartialUnrecovered || isEmpty) {
      postMissingData({
        request,
        tabId,
      });
      return;
    }

    postComplete({
      request,
      tabId,
      enrichedMetadata,
      result,
    });
  } catch (error) {
    if (signal.aborted) {
      return;
    }

    log.error("Download failed:", error);
    postToParent({
      message: {
        type: WorkerMessageKind.Error,
        videoId,
        tabId,
        error: String(error),
      },
    });
  }
}
