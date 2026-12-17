import { fetchWithProgress } from "./cdn-fetch";
import { createCdnProgressTracker } from "./cdn-progress";
import { estimateBytesFromBitrate, parseContentLength } from "./sabr-utils";
import { sendNetworkChunkToOffscreen, sendStreamFinishedMarker } from "./stream-chunk-transfer";
import { stripMimeParams } from "@/lib/utils/containers";
import { DownloadType, StreamType } from "@/types";
import type { DownloadRequest, Prettify, VideoTabParams } from "@/types";

type FetchStreamParams = Prettify<{
  url: string | null | undefined;
  signal: AbortSignal;
  onBytes: (bytes: number) => void;
  initialData?: Uint8Array;
  onChunk?: (chunk: Uint8Array) => void;
}>;
function fetchStream({ url, signal, onBytes, initialData, onChunk }: FetchStreamParams) {
  if (!url) {
    return Promise.resolve(null);
  }

  return fetchWithProgress({
    url,
    signal,
    onBytesReceived: onBytes,
    initialData,
    onChunk,
  });
}

type StreamFormat = Parameters<typeof parseContentLength>[0];
function expectedBytesOf(format: StreamFormat | null | undefined) {
  return format ? (parseContentLength(format) || estimateBytesFromBitrate(format)) : 0;
}

type ChunkCallback = (chunk: Uint8Array, iChunk: number) => void;
type StreamEndCallback = (totalChunks: number) => void;

type CreateChunkForwarderParams = Prettify<VideoTabParams & {
  streamType: StreamType;
  onChunk?: ChunkCallback;
}>;
function createChunkForwarder({ videoId, tabId, streamType, onChunk }: CreateChunkForwarderParams) {
  let chunkCount = 0;
  return {
    forward(chunk: Uint8Array) {
      const iChunk = chunkCount++;
      if (onChunk) {
        onChunk(chunk, iChunk);
        return;
      }

      sendNetworkChunkToOffscreen({
        videoId,
        streamType,
        iChunk,
        chunk,
        tabId
      });
    },
    get count() {
      return chunkCount;
    }
  };
}

type ChunkForwarder = ReturnType<typeof createChunkForwarder>;

type FinishStreamsParams = Prettify<VideoTabParams & {
  video: ChunkForwarder;
  audio: ChunkForwarder;
  onVideoStreamEnd?: StreamEndCallback;
  onAudioStreamEnd?: StreamEndCallback;
}>;
function finishStreams({ videoId, tabId, video, audio, onVideoStreamEnd, onAudioStreamEnd }: FinishStreamsParams) {
  if (onVideoStreamEnd) {
    onVideoStreamEnd(video.count);
    onAudioStreamEnd?.(audio.count);
    return;
  }

  for (const [streamType, forwarder] of [[StreamType.Video, video], [StreamType.Audio, audio]] as const) {
    sendStreamFinishedMarker({
      videoId,
      streamType,
      totalChunks: forwarder.count,
      tabId
    });
  }
}

type BuildAdditionalAudioTracksParams = Prettify<{
  formats: NonNullable<DownloadRequest["additionalAudioFormats"]>;
  extraAudioBytes: (Uint8Array | null)[];
}>;
function buildAdditionalAudioTracks({ formats, extraAudioBytes }: BuildAdditionalAudioTracksParams) {
  return formats.map((format, i) => ({
    data: extraAudioBytes[i] ?? null,
    mimeType: stripMimeParams(format.mimeType),
    label: format.audioTrack?.displayName ?? `Track ${i + 2}`,
    languageCode: format.audioTrack?.id?.split(".")[0] ?? "",
    isDefault: format.audioTrack?.audioIsDefault ?? false
  }));
}

type DownloadViaCdnParams = Prettify<{
  request: DownloadRequest;
  signal: AbortSignal;
  videoId: string;
  tabId: number;
  partialVideoData?: Uint8Array;
  partialAudioData?: Uint8Array;
  onVideoChunk?: ChunkCallback;
  onAudioChunk?: ChunkCallback;
  onVideoStreamEnd?: StreamEndCallback;
  onAudioStreamEnd?: StreamEndCallback;
}>;
export async function downloadViaCdn({
  request, signal, videoId, tabId, partialVideoData, partialAudioData,
  onVideoChunk, onAudioChunk, onVideoStreamEnd, onAudioStreamEnd
}: DownloadViaCdnParams) {
  const { type, resolvedVideoUrl, resolvedAudioUrl } = request;
  if (!resolvedVideoUrl && !resolvedAudioUrl) {
    return null;
  }

  const additionalAudioFormats = request.additionalAudioFormats ?? [];
  const isVideoPresent = type !== DownloadType.Audio;
  const isAudioPresent = type !== DownloadType.Video;
  const tracker = createCdnProgressTracker({
    videoId,
    tabId,
    captionCount: request.captionTracks?.length ?? 0,
    hasVideo: isVideoPresent,
    hasAudio: isAudioPresent,
    videoExpectedBytes: expectedBytesOf(request.videoFormat),
    audioExpectedBytes: expectedBytesOf(request.audioFormat),
    extraExpectedBytesArray: additionalAudioFormats.map(expectedBytesOf),
    initialVideoBytes: partialVideoData?.byteLength ?? 0,
    initialAudioBytes: partialAudioData?.byteLength ?? 0
  });

  const isStreamingMode = isVideoPresent && isAudioPresent && !partialVideoData && !partialAudioData;
  const video = createChunkForwarder({
    videoId,
    tabId,
    streamType: StreamType.Video,
    onChunk: onVideoChunk
  });
  const audio = createChunkForwarder({
    videoId,
    tabId,
    streamType: StreamType.Audio,
    onChunk: onAudioChunk
  });

  const [videoData, audioData, ...extraAudioBytes] = await Promise.all([
    isVideoPresent ? fetchStream({
      url: resolvedVideoUrl,
      signal,
      onBytes: bytes => tracker.onVideoBytes(bytes),
      initialData: partialVideoData,
      onChunk: isStreamingMode ? chunk => video.forward(chunk) : undefined
    }) : Promise.resolve(null),
    isAudioPresent ? fetchStream({
      url: resolvedAudioUrl,
      signal,
      onBytes: bytes => tracker.onAudioBytes(bytes),
      initialData: partialAudioData,
      onChunk: isStreamingMode ? chunk => audio.forward(chunk) : undefined
    }) : Promise.resolve(null),
    ...(request.resolvedExtraAudioUrls ?? []).map((url, i) => fetchStream({
      url,
      signal,
      onBytes: bytes => tracker.onExtraBytes({
        i,
        bytes
      })
    }))
  ]);

  const additionalAudioTracks = buildAdditionalAudioTracks({
    formats: additionalAudioFormats,
    extraAudioBytes
  });
  if (!isStreamingMode) {
    return {
      videoData,
      audioData,
      additionalAudioTracks
    };
  }

  finishStreams({
    videoId,
    tabId,
    video,
    audio,
    onVideoStreamEnd,
    onAudioStreamEnd
  });
  return {
    videoData: null,
    audioData: null,
    additionalAudioTracks,
    streamedToOffscreen: true
  };
}
