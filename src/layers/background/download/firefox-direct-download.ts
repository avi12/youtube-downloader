import { required } from "@/lib/required";
import { createPageProxyFetch } from "./page-proxy-fetch";
import { sendNetworkChunkToOffscreen, sendStreamFinishedMarker } from "./stream-chunk-transfer";
import { buildSubtitleTracks } from "./subtitle-track-builder";
import { MessageType, sendMessageToTab } from "@/lib/messaging/messaging";
import { OffscreenMessageType, sendToOffscreen } from "@/lib/messaging/offscreen-messaging";
import { DEFAULT_AUDIO_MIME_TYPE, DEFAULT_VIDEO_MIME_TYPE } from "@/lib/utils/containers";
import { AUDIO_EXTRA_STREAM_PREFIX, DownloadType, ProgressType, StreamType } from "@/types";
import type { DownloadRequest, Prettify, VideoMetadata } from "@/types";
import { resolveDirectUrls } from "#background/lib/youtube/direct-player";

const DIRECT_CHUNK_SIZE = 10 * 1024 * 1024;
const PROGRESS_THROTTLE_MS = 250;
const HTTP_STATUS_OK = 200;
const HTTP_STATUS_PARTIAL_CONTENT = 206;

const activeDownloads = new Map<string, AbortController>();
const cancelledDownloads = new Set<string>();

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type DirectUrls = Awaited<ReturnType<typeof resolveDirectUrls>>;

interface StreamDescriptor {
  url: string;
  contentLength: number;
  streamType: string;
  label: string;
}

type VideoTabRequestParams = Prettify<{
  request: DownloadRequest;
  tabId: number;
}>;

export function cancelFirefoxDirectDownload(videoId: string) {
  cancelledDownloads.add(videoId);
  activeDownloads.get(videoId)?.abort();
}

// Not Prettify-wrapped: flattening RequestInit's body union breaks its assignability
interface FetchRangeParams {
  performFetch: FetchFn;
  url: string;
  init: RequestInit;
}

async function fetchRange({ performFetch, url, init }: FetchRangeParams) {
  const response = await performFetch(url, init);
  const isAcceptableStatus = response.status === HTTP_STATUS_PARTIAL_CONTENT || response.status === HTTP_STATUS_OK;
  if (!isAcceptableStatus) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response;
}

type FetchDirectChunkedParams = Prettify<{
  stream: StreamDescriptor;
  pageProxyFetch: FetchFn | null;
  onChunk: (chunk: Uint8Array, iChunk: number) => void;
  signal: AbortSignal;
}>;

// Closed-range chunked GETs (yt-dlp's --http-chunk-size default of 10 MB). The CDN URLs are
// self-authenticated by signature, so `credentials: "include"` is safe. A failing background fetch
// switches to the page proxy for the rest of the stream
async function fetchDirectChunked({ stream, pageProxyFetch, onChunk, signal }: FetchDirectChunkedParams) {
  const { url, contentLength, label } = stream;
  let byteOffset = 0;
  let iChunk = 0;
  let performFetch: FetchFn = fetch;
  while (byteOffset < contentLength && !signal.aborted) {
    const rangeEnd = Math.min(byteOffset + DIRECT_CHUNK_SIZE - 1, contentLength - 1);
    const init: RequestInit = {
      credentials: "include",
      signal,
      headers: {
        Range: `bytes=${byteOffset}-${rangeEnd}`
      }
    };
    const response = await fetchRange({
      performFetch,
      url,
      init
    }).catch((error: unknown) => {
      const canFallback = performFetch === fetch && pageProxyFetch && !signal.aborted;
      if (!canFallback) {
        throw new Error(`${label} chunk fetch failed at offset ${byteOffset}: ${String(error)}`, { cause: error });
      }

      performFetch = pageProxyFetch;
      return fetchRange({
        performFetch,
        url,
        init
      });
    });

    const chunk = new Uint8Array(await response.arrayBuffer());
    if (chunk.byteLength === 0) {
      throw new Error(`${label} chunk fetch empty at offset ${byteOffset}`);
    }

    onChunk(chunk, iChunk);
    iChunk++;
    byteOffset += chunk.byteLength;
  }

  return iChunk;
}

function buildWantedFormats(request: DownloadRequest) {
  const { videoId, type, videoItag, audioItag, audioTrackId } = request;
  const isVideoWanted = type !== DownloadType.Audio;
  const isAudioWanted = type !== DownloadType.Video;
  return {
    videoId,
    video: isVideoWanted ? { itag: videoItag } : undefined,
    audio: isAudioWanted ? {
      itag: audioItag,
      audioTrackId
    } : undefined,
    extraAudio: isAudioWanted
      ? (request.additionalAudioFormats ?? []).map(format => ({
        itag: format.itag,
        audioTrackId: format.audioTrack?.id
      }))
      : undefined
  };
}

type ResolveStreamsParams = Prettify<{
  request: DownloadRequest;
  pageProxyFetch: FetchFn | null;
}>;

// The background fetch is the fast path; the page proxy carries the watch tab's cookies and TLS
// context past the anti-bot gate when it refuses
async function resolveStreams({ request, pageProxyFetch }: ResolveStreamsParams) {
  const wanted = buildWantedFormats(request);
  const resolved = await resolveDirectUrls(wanted).catch((error: unknown) => {
    if (!pageProxyFetch) {
      throw error;
    }

    return resolveDirectUrls({
      ...wanted,
      customFetch: pageProxyFetch
    });
  });
  if (wanted.video && !resolved.video.url) {
    throw new Error(`Direct client did not return URL for video itag ${request.videoItag}`);
  }

  if (wanted.audio && !resolved.audio.url) {
    throw new Error(`Direct client did not return URL for audio itag ${request.audioItag}`);
  }

  return toStreamDescriptors(resolved);
}

function toStreamDescriptors(resolved: DirectUrls) {
  const candidates = [
    {
      ...resolved.video,
      streamType: StreamType.Video,
      label: "video"
    },
    {
      ...resolved.audio,
      streamType: StreamType.Audio,
      label: "audio"
    },
    ...resolved.extraAudio.map((extra, iExtra) => ({
      ...extra,
      streamType: `${AUDIO_EXTRA_STREAM_PREFIX}-${iExtra}`,
      label: `audio-extra-${iExtra}`
    }))
  ];
  const streams: StreamDescriptor[] = [];
  for (const { url, ...rest } of candidates) {
    if (url) {
      streams.push({
        url,
        ...rest
      });
    }
  }

  return streams;
}

type ProgressReporterParams = Prettify<{
  videoId: string;
  tabId: number;
  totalExpectedBytes: number;
}>;

function createProgressReporter({ videoId, tabId, totalExpectedBytes }: ProgressReporterParams) {
  let receivedBytes = 0;
  let lastReportAt = 0;
  function report(isForced: boolean) {
    const now = Date.now();
    const isThrottled = !isForced && now - lastReportAt < PROGRESS_THROTTLE_MS;
    if (totalExpectedBytes === 0 || isThrottled) {
      return;
    }

    lastReportAt = now;
    sendMessageToTab({
      type: MessageType.UpdateDownloadProgress,
      data: {
        videoId,
        progress: Math.min(receivedBytes / totalExpectedBytes, 1),
        progressType: ProgressType.Video
      },
      tabId
    }).catch(() => {});
  }

  return {
    add(byteCount: number) {
      receivedBytes += byteCount;
      report(false);
    },
    finish() {
      report(true);
    }
  };
}

type FinishStreamsParams = Prettify<VideoTabRequestParams & {
  enrichedMetadata: VideoMetadata | null;
}>;

// The codecs parameter decides whether the muxer can copy a stream, so the MIME types keep it
function sendProcessStreamEnd({ request, tabId, enrichedMetadata }: FinishStreamsParams) {
  const additionalAudioFormats = request.additionalAudioFormats ?? [];
  sendToOffscreen({
    type: OffscreenMessageType.ProcessStreamEnd,
    data: {
      type: request.type,
      videoId: request.videoId,
      filenameOutput: request.filenameOutput,
      videoMimeType: request.videoFormat?.mimeType ?? DEFAULT_VIDEO_MIME_TYPE,
      audioMimeType: request.audioFormat?.mimeType ?? DEFAULT_AUDIO_MIME_TYPE,
      audioTrackLabels: [
        request.primaryAudioLabel ?? "",
        ...additionalAudioFormats.map(format => format.audioTrack?.displayName ?? "")
      ],
      audioTrackLanguages: [
        request.primaryAudioLanguageCode ?? "",
        ...additionalAudioFormats.map(format => format.audioTrack?.id?.split(".")[0] ?? "")
      ],
      defaultAudioTrackIndex: 0,
      subtitleTracks: buildSubtitleTracks({
        captionTracks: request.captionTracks,
        captionVttData: request.captionVttData ?? []
      }),
      tabId,
      playlistId: request.playlistId,
      playlistTitle: request.playlistTitle,
      playlistTotalCount: request.playlistTotalCount,
      metadata: enrichedMetadata
    }
  });
}

type DownloadStreamsParams = Prettify<VideoTabRequestParams & {
  streams: StreamDescriptor[];
  pageProxyFetch: FetchFn | null;
  signal: AbortSignal;
}>;

// Resolves with each stream's chunk count, or null when the download was cancelled
async function downloadStreams({ request, tabId, streams, pageProxyFetch, signal }: DownloadStreamsParams) {
  const { videoId } = request;
  const progress = createProgressReporter({
    videoId,
    tabId,
    totalExpectedBytes: streams.reduce((total, stream) => total + stream.contentLength, 0)
  });
  const downloads = streams.map(stream => fetchDirectChunked({
    stream,
    pageProxyFetch,
    signal,
    onChunk(chunk, iChunk) {
      sendNetworkChunkToOffscreen({
        videoId,
        streamType: stream.streamType,
        iChunk,
        chunk,
        tabId
      });
      progress.add(chunk.byteLength);
    }
  }));
  const chunkCounts = await Promise.all(downloads).catch((error: unknown) => {
    if (signal.aborted) {
      return null;
    }

    throw error;
  });
  const isStopped = !chunkCounts || signal.aborted || cancelledDownloads.delete(videoId);
  if (isStopped) {
    return null;
  }

  progress.finish();
  return chunkCounts;
}

// Firefox-only download path. YouTube's anti-bot gate refuses SABR requests carrying Firefox's TLS
// fingerprint, so Firefox asks InnerTube's mobile client (`direct-player.ts`) for direct CDN URLs,
// pulls them in chunks and streams them to the offscreen frame's shared FFmpeg pipeline
export async function runFirefoxDirectDownload({ request, tabId, enrichedMetadata }: FinishStreamsParams) {
  const { videoId } = request;
  if (cancelledDownloads.delete(videoId)) {
    return;
  }

  const abortController = new AbortController();
  activeDownloads.set(videoId, abortController);
  try {
    const pageProxyFetch = tabId >= 0 ? createPageProxyFetch(tabId) : null;
    const streams = await resolveStreams({
      request,
      pageProxyFetch
    });
    const chunkCounts = await downloadStreams({
      request,
      tabId,
      streams,
      pageProxyFetch,
      signal: abortController.signal
    });
    if (!chunkCounts) {
      return;
    }

    for (const [iStream, { streamType }] of streams.entries()) {
      sendStreamFinishedMarker({
        videoId,
        streamType,
        totalChunks: required(chunkCounts[iStream]),
        tabId
      });
    }

    sendProcessStreamEnd({
      request,
      tabId,
      enrichedMetadata
    });
  } finally {
    activeDownloads.delete(videoId);
  }
}
