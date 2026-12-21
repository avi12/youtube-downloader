import {
  downloadAudioOnlyViaSabr,
  downloadExtraAudioTracksViaSabr,
  downloadVideoAudioViaSabr,
  downloadVideoOnlyViaSabr
} from "./sabr-fetch-helpers";
import { createProgressAccumulator } from "./sabr-progress";
import { buildEffectiveSabrConfig } from "./sabr-utils";
import { required } from "@/lib/required";
import { DownloadType } from "@/types";
import type { AdaptiveFormatItem, DownloadRequest, Prettify, SabrConfig } from "@/types";

export { buildEffectiveSabrConfig, parseContentLength } from "./sabr-utils";

type StreamCallbacks = Prettify<{
  onVideoChunk?: (chunk: Uint8Array, iChunk: number) => void;
  onAudioChunk?: (chunk: Uint8Array, iChunk: number) => void;
  onVideoStreamEnd?: (totalChunks: number) => void;
  onAudioStreamEnd?: (totalChunks: number) => void;
}>;

type DownloadViaSabrParams = Prettify<StreamCallbacks & {
  request: DownloadRequest;
  signal: AbortSignal;
  tabId: number;
  onProgress?: () => void;
}>;

type ProgressAccumulator = ReturnType<typeof createProgressAccumulator>;

type SabrSessionParams = Prettify<{
  config: SabrConfig;
  poToken: string;
  signal: AbortSignal;
  progress: ProgressAccumulator;
}>;

type DownloadSingleStreamParams = Prettify<SabrSessionParams & {
  videoFormat: AdaptiveFormatItem | null;
  audioFormat: AdaptiveFormatItem | null;
}>;
// A single stream is returned whole, as the CDN layer does, so the worker hands it to the
// offscreen document with its completion message and can resume a partial one over CDN
async function downloadSingleStream({
  config, poToken, signal, progress, videoFormat, audioFormat
}: DownloadSingleStreamParams) {
  if (videoFormat) {
    const videoResult = await downloadVideoOnlyViaSabr({
      config,
      videoFormat,
      poToken,
      signal,
      onBytesReceived: bytes => progress.onVideoBytes(bytes)
    });
    return {
      videoData: videoResult.data,
      audioData: null,
      additionalAudioTracks: [],
      isPartialVideo: !videoResult.isComplete,
      streamedToOffscreen: false
    };
  }

  const audioResult = await downloadAudioOnlyViaSabr({
    config,
    audioFormat: required(audioFormat),
    poToken,
    signal,
    onBytesReceived: bytes => progress.onAudioBytes(bytes)
  });
  return {
    videoData: null,
    audioData: audioResult.data,
    additionalAudioTracks: [],
    isPartialAudio: !audioResult.isComplete,
    streamedToOffscreen: false
  };
}

type DownloadMuxedStreamsParams = Prettify<SabrSessionParams & StreamCallbacks & {
  videoFormat: AdaptiveFormatItem;
  audioFormat: AdaptiveFormatItem;
  additionalFormats: AdaptiveFormatItem[];
}>;
async function downloadMuxedStreams({
  config, poToken, signal, progress, videoFormat, audioFormat, additionalFormats,
  onVideoChunk, onAudioChunk, onVideoStreamEnd, onAudioStreamEnd
}: DownloadMuxedStreamsParams) {
  const isStreamingMode = !!(onVideoChunk && onAudioChunk);
  let iVideoChunk = 0;
  let iAudioChunk = 0;
  const [videoResult, audioResult] = await downloadVideoAudioViaSabr({
    config,
    videoFormat,
    audioFormat,
    poToken,
    signal,
    onVideoChunk(chunk) {
      progress.onVideoBytes(chunk.byteLength);
      onVideoChunk?.(chunk, iVideoChunk++);
    },
    onAudioChunk(chunk) {
      progress.onAudioBytes(chunk.byteLength);
      onAudioChunk?.(chunk, iAudioChunk++);
    }
  });
  if (isStreamingMode) {
    onVideoStreamEnd?.(iVideoChunk);
    onAudioStreamEnd?.(iAudioChunk);
  }

  const additionalAudioTracks = await downloadExtraAudioTracksViaSabr({
    config,
    formats: additionalFormats,
    poToken,
    signal,
    onTrackChunk: ({ trackIndex, chunk }) => progress.onExtraTrackBytes({
      trackIndex,
      bytes: chunk.byteLength
    })
  });
  if (isStreamingMode) {
    return {
      videoData: null,
      audioData: null,
      additionalAudioTracks,
      isPartialVideo: !videoResult.isComplete,
      isPartialAudio: !audioResult.isComplete,
      streamedToOffscreen: true
    };
  }

  return {
    videoData: videoResult.data,
    audioData: audioResult.data,
    additionalAudioTracks,
    isPartialVideo: !videoResult.isComplete,
    isPartialAudio: !audioResult.isComplete
  };
}

export async function downloadViaSabr({
  request, signal, tabId, onProgress, ...streamCallbacks
}: DownloadViaSabrParams) {
  const { videoId, type, sabrConfig, poToken, sabrUrl, videoFormat, audioFormat, additionalAudioFormats } = request;
  const requestedVideoFormat = type === DownloadType.Audio ? null : (videoFormat ?? null);
  const requestedAudioFormat = type === DownloadType.Video ? null : (audioFormat ?? null);
  const isVideoFormatMissing = type !== DownloadType.Audio && !requestedVideoFormat;
  const isAudioFormatMissing = type !== DownloadType.Video && !requestedAudioFormat;
  const isMissingRequiredConfig = !sabrConfig || isVideoFormatMissing || isAudioFormatMissing;
  if (isMissingRequiredConfig) {
    return null;
  }

  const additionalFormats = additionalAudioFormats ?? [];
  const session = {
    config: buildEffectiveSabrConfig({
      sabrConfig,
      sabrUrl
    }),
    poToken: poToken ?? "",
    signal,
    // Counts parsed media bytes (after googlevideo strips UMP framing and dedupes re-deliveries);
    // raw network bytes overcount by 10-100x because of UMP envelopes and SABR session retries
    progress: createProgressAccumulator({
      videoId,
      tabId,
      captionCount: request.captionTracks?.length ?? 0,
      videoFormat: requestedVideoFormat,
      audioFormat: requestedAudioFormat,
      additionalFormats,
      onProgress
    })
  };
  const isSingleStream = !requestedVideoFormat || !requestedAudioFormat;
  if (isSingleStream) {
    return downloadSingleStream({
      ...session,
      videoFormat: requestedVideoFormat,
      audioFormat: requestedAudioFormat
    });
  }

  return downloadMuxedStreams({
    ...session,
    ...streamCallbacks,
    videoFormat: requestedVideoFormat,
    audioFormat: requestedAudioFormat,
    additionalFormats
  });
}
