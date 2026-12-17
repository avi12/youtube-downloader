import { required } from "@/lib/required";
import { clearCancelledVideo, isVideoCancelled } from "@/layers/background/handlers/pipeline-state";
import { ensureProcessor } from "@/layers/background/handlers/processor";
import { getTabIdsForVideo } from "@/layers/background/queue/tab-tracker";
import { reportDownloadFailed, reportVideoUnavailable } from "./download-failure-reporter";
import { cancelFirefoxDirectDownload, runFirefoxDirectDownload } from "./firefox-direct-download";
import { enrichMetadataFromYouTubeMusic } from "./metadata-enrichment";
import {
  clearAutoRetryCounter,
  clearInterruptedDownload,
  dropPendingRetry,
  isRecoverableError,
  isVideoUnavailableError,
  queueNetworkRetry,
  registerOnlineRetryListener,
  scheduleAutoRetry
} from "./network-retry";
import { clearIframeAutoRetry } from "./iframe-auto-retries";
import { buildEffectiveSabrConfig } from "./sabr-utils";
import { buildSubtitleTracks } from "./subtitle-track-builder";
import { OffscreenMessageType, sendToOffscreen } from "@/lib/messaging/offscreen-messaging";
import { createLogger, LogScope } from "@/lib/utils/logger";
import { DownloadType } from "@/types";
import type { DownloadRequest, Prettify, VideoMetadata, VideoTabParams } from "@/types";
import { withPlayerSession } from "#background/lib/youtube/sabr/player-session";

const log = createLogger(LogScope.Background);

// The request for each in-flight download, keyed by videoId. On Chrome the
// worker download runs async in the offscreen iframe, so a failure reported back
// by message has no request attached; this lets the terminal-failure funnel
// re-dispatch a full fresh attempt. Cleared on completion, cancel, or after
// retries are exhausted.
const inFlightDownloads = new Map<string, {
  request: DownloadRequest;
  tabId: number;
}>();

export function clearInFlightDownload(videoId: string) {
  inFlightDownloads.delete(videoId);
  clearAutoRetryCounter(videoId);
}

// Chrome MV3 has `chrome.offscreen`. Firefox MV3 does not, so this acts as a
// reliable browser discriminator throughout the download pipeline.
function isFirefoxRuntime() {
  return typeof browser.offscreen === "undefined";
}

export type { DownloadResult } from "./download-result-types";
export { dropPendingRetry, reportDownloadFailed };

// Single funnel for every terminal download failure (worker error, exhausted
// SABR/CDN/iframe fallback). Auto-retries the whole pipeline with backoff before
// surfacing the manual Retry state, so a transient cold-session failure recovers
// on its own instead of silently resetting the button.
export async function handleTerminalFailure({ videoId, tabId }: VideoTabParams) {
  if (settleIfCancelled(videoId)) {
    return;
  }

  const inFlight = inFlightDownloads.get(videoId);
  const effectiveTabId = tabId >= 0 ? tabId : (inFlight?.tabId ?? getTabIdsForVideo(videoId)[0] ?? -1);
  if (inFlight) {
    const isRescheduled = await scheduleAutoRetry({
      request: inFlight.request,
      tabId: effectiveTabId,
      startBackgroundDownload
    });
    if (isRescheduled) {
      return;
    }
  }

  clearInFlightDownload(videoId);
  await reportDownloadFailed({
    videoId,
    tabId: effectiveTabId
  });
}

// The video is gone (removed, private or region-blocked), so retrying can't recover it
export async function handleUnavailableVideo({ videoId, tabId }: VideoTabParams) {
  clearInFlightDownload(videoId);
  await dropPendingRetry(videoId);
  await reportVideoUnavailable({
    videoId,
    tabId
  });
}

registerOnlineRetryListener(startBackgroundDownload);

export function cancelBackgroundDownload(videoId: string) {
  cancelFirefoxDirectDownload(videoId);
}

// Firefox bypasses SABR entirely, audio-only downloads included
function isOffscreenSabrAudio(request: DownloadRequest) {
  const isAudioOnly = request.type === DownloadType.Audio;
  const isSabrConfigPresent = !!(request.sabrConfig && request.audioFormat);
  return isAudioOnly && isSabrConfigPresent && !isFirefoxRuntime();
}

// A cancelled video ends quietly: its state is cleared and nothing is reported
function settleIfCancelled(videoId: string) {
  if (!isVideoCancelled(videoId)) {
    return false;
  }

  clearCancelledVideo(videoId);
  clearInFlightDownload(videoId);
  return true;
}

type StartBackgroundDownloadParams = Prettify<{
  request: DownloadRequest;
  tabId: number;
}>;

type RouteParams = Prettify<StartBackgroundDownloadParams & {
  enrichedMetadata: VideoMetadata | null;
}>;

function sendOffscreenSabrAudio({ request, tabId, enrichedMetadata }: RouteParams) {
  const audioFormat = required(request.audioFormat);
  sendToOffscreen({
    type: OffscreenMessageType.DownloadAudioViaSabr,
    data: {
      videoId: request.videoId,
      tabId,
      sabrConfig: buildEffectiveSabrConfig({
        sabrConfig: required(request.sabrConfig),
        sabrUrl: request.sabrUrl
      }),
      audioFormat,
      poToken: request.poToken ?? "",
      type: request.type,
      filenameOutput: request.filenameOutput,
      audioMimeType: audioFormat.mimeType,
      audioTrackLabels: [request.primaryAudioLabel ?? ""],
      audioTrackLanguages: [request.primaryAudioLanguageCode ?? ""],
      subtitleTracks: buildSubtitleTracks({
        captionTracks: request.captionTracks,
        captionVttData: request.captionVttData ?? []
      }),
      playlistId: request.playlistId,
      playlistTitle: request.playlistTitle,
      playlistTotalCount: request.playlistTotalCount,
      enrichedMetadata
    }
  });
}

// Three routes: offscreen SABR for Chrome audio, the direct-URL path on Firefox, and otherwise the
// offscreen worker frame, which tries SABR first and falls back to direct CDN (`download-worker/main.ts`)
async function routeDownload(params: RouteParams) {
  const { request, tabId, enrichedMetadata } = params;
  const { videoId } = request;
  if (isOffscreenSabrAudio(request)) {
    sendOffscreenSabrAudio(params);
    await clearInterruptedDownload(videoId);
    return;
  }

  if (isFirefoxRuntime()) {
    await runFirefoxDirectDownload(params);
    await clearInterruptedDownload(videoId);
    inFlightDownloads.delete(videoId);
    return;
  }

  sendToOffscreen({
    type: OffscreenMessageType.StartDownloadInIframe,
    data: {
      request,
      tabId,
      enrichedMetadata
    }
  });
}

type HandleStartFailureParams = Prettify<StartBackgroundDownloadParams & {
  error: unknown;
}>;

async function handleStartFailure({ error, request, tabId }: HandleStartFailureParams) {
  const { videoId } = request;
  if (settleIfCancelled(videoId)) {
    return;
  }

  if (isVideoUnavailableError(error)) {
    await handleUnavailableVideo({
      videoId,
      tabId
    });
    return;
  }

  if (!navigator.onLine) {
    await queueNetworkRetry({
      request,
      tabId
    });
    return;
  }

  const isRescheduled = isRecoverableError(error) && await scheduleAutoRetry({
    request,
    tabId,
    startBackgroundDownload
  });
  if (isRescheduled) {
    log.warn("Recoverable error, auto-retrying:", error);
    return;
  }

  log.warn("Background download failed:", error);
  clearInFlightDownload(videoId);
  await reportDownloadFailed({
    videoId,
    tabId
  });
}

export async function startBackgroundDownload({ request: originalRequest, tabId }: StartBackgroundDownloadParams) {
  const { videoId, metadata } = originalRequest;
  inFlightDownloads.set(videoId, {
    request: originalRequest,
    tabId
  });
  const request = withPlayerSession({
    request: originalRequest,
    tabId
  });
  if (!request.isIframeFallback) {
    clearIframeAutoRetry(videoId);
  }

  try {
    const [enrichedMetadata] = await Promise.all([
      enrichMetadataFromYouTubeMusic(metadata).then(enriched => enriched ?? null),
      ensureProcessor()
    ]);
    await routeDownload({
      request,
      tabId,
      enrichedMetadata
    });
  } catch (error) {
    await handleStartFailure({
      error,
      request,
      tabId
    });
  }
}
