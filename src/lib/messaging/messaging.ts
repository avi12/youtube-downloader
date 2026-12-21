import type {
  DownloadRequest,
  DownloadType,
  Prettify,
  ProgressType,
  VideoMetadata
} from "@/types";
import type { PlaylistBundleItem } from "@/lib/download-pipeline/playlist-bundle";
import { defineExtensionMessaging, type GetDataType } from "@webext-core/messaging";

export const MessageType = {
  BackgroundProxyFetch: "backgroundProxyFetch",
  StreamChunk: "streamChunk",
  StreamEnd: "streamEnd",
  ProcessStreamError: "processStreamError",
  GetCapturedSabrBody: "getCapturedSabrBody",
  ClearInterruptedDownload: "clearInterruptedDownload",
  GetInterruptedDownload: "getInterruptedDownload",
  RequestPlaylistDownload: "requestPlaylistDownload",
  DownloadViaWatchPage: "downloadViaWatchPage",
  DownloadIframeReady: "downloadIframeReady",
  AwaitPlayerSession: "awaitPlayerSession",
  CancelDownload: "cancelDownload",
  StartBackgroundDownload: "startBackgroundDownload",
  StartKeepalive: "startKeepalive",
  Keepalive: "keepalive",
  ExecuteDownloadItem: "executeDownloadItem",
  SabrBodyReady: "sabrBodyReady",
  UpdateDownloadProgress: "updateDownloadProgress",
  PipelineProgress: "pipelineProgress",
  PipelineRemoval: "pipelineRemoval",
  PipelineQueueRemove: "pipelineQueueRemove",
  PipelineFFmpegReady: "pipelineFFmpegReady",
  PipelineFFmpegFailed: "pipelineFFmpegFailed",
  PipelineStart: "pipelineStart",
  PipelineDownload: "pipelineDownload",
  RecentDownloadsChanged: "recentDownloadsChanged",
  TranscodeRecentDownload: "transcodeRecentDownload",
  PipelineZipProgress: "pipelineZipProgress",
  PlaylistBundleFailure: "playlistBundleFailure",
  WatchDownloadCompleted: "watchDownloadCompleted",
  RevealDownloadFile: "revealDownloadFile",
  DownloadBlobUrl: "downloadBlobUrl",
  RequestDirectUrlDownload: "requestDirectUrlDownload",
  RequestWatchPageFallback: "requestWatchPageFallback",
  WorkerDownloadComplete: "workerDownloadComplete",
  ReportWorkerDownloadFailed: "reportWorkerDownloadFailed",
  ForwardProgressUpdate: "forwardProgressUpdate",
  ReportPageProgress: "reportPageProgress",
  StartWatchPageDownload: "startWatchPageDownload",
  StartPopupDownload: "startPopupDownload",
  AnnounceDownload: "announceDownload"
} as const;

export type BackgroundProxyFetchRequest = Prettify<{
  url: string;
  method: string;
  bodyBase64: string;
  headers: Record<string, string>;
}>;

export type BackgroundProxyFetchResponse = Prettify<{
  status: number;
  bodyBase64: string;
  responseHeaders: Record<string, string>;
}> | null;

export type StreamChunkMessage = Prettify<{
  videoId: string;
  streamType: string;
  iChunk: number;
  totalChunks: number;
  chunkBase64: string;
}>;

export type StreamEndMessage = Prettify<{
  type: DownloadType;
  videoId: string;
  filenameOutput: string;
  videoMimeType: string;
  audioMimeType: string;
  audioTrackLabels: string[];
  playlistId?: string;
  playlistTitle?: string;
  playlistTotalCount?: number;
  metadata?: VideoMetadata | null;
}>;

export type CapturedSabrBody = Prettify<{
  body: string;
  url: string;
  poToken: string;
}> | null;

export type RequestPlaylistDownloadMessage = Prettify<{
  items: DownloadRequest[];
  playlistTitle?: string;
  isZipBundle: boolean;
  isSequential: boolean;
}>;

export type DownloadAnnouncement = Prettify<{
  videoId: string;
  type: DownloadType;
  filenameOutput: string;
  title?: string;
  channel?: string;
  thumbnailUrl?: string;
  lengthSeconds?: number;
}>;

export type PipelineStartMessage = Prettify<{
  videoId: string;
  type: DownloadType;
  filenameOutput: string;
  tabId: number;
  sourceUrl?: string;
}>;

export type TranscodeRecentDownloadMessage = Prettify<{
  entryId: string;
  targetContainer: string;
  filenameOutput: string;
}>;

export type RecentDownloadContext = Prettify<{
  videoId: string;
  title: string;
  channel: string;
  thumbnailUrl?: string;
  videoMimeType?: string;
  audioMimeType?: string;
  tabId?: number;
  quality?: string;
  sourceUrl?: string;
  lengthSeconds?: number;
}>;

export type PipelineDownloadMessage = Prettify<{
  blobUrl: string;
  mimeType: string;
  filename: string;
  recentContext?: RecentDownloadContext;
}>;

export type InterruptedDownload = Prettify<{
  videoId: string;
  type: DownloadType;
  filenameOutput: string;
  videoItag: number;
  audioItag: number;
  timestamp: number;
}>;

export type ProgressUpdate = Prettify<{
  videoId: string;
  progress: number;
  progressType: ProgressType;
  downloadedBytes?: number;
  totalBytes?: number;
  bytesPerSecond?: number;
  isRemoved?: boolean;
  isFailed?: boolean;
  isUnavailable?: boolean;
  isInterrupted?: boolean;
  isCancelled?: boolean;
  isSaved?: boolean;
}>;

export interface ProtocolMap {
  backgroundProxyFetch(data: BackgroundProxyFetchRequest): BackgroundProxyFetchResponse;

  streamChunk(data: StreamChunkMessage): void;

  streamEnd(data: StreamEndMessage): void;

  processStreamError(data: {
    videoId: string;
    error: string;
  }): void;

  getCapturedSabrBody(): CapturedSabrBody;

  clearInterruptedDownload(data: {
    videoId: string;
  }): void;
  getInterruptedDownload(data: {
    videoId: string;
  }): InterruptedDownload | null;

  downloadViaWatchPage(data: DownloadRequest): void;

  /** Resolves once the sending frame's player has made an attested SABR request, or gave up */
  awaitPlayerSession(data: {
    videoId: string;
  }): void;

  downloadIframeReady(data: {
    videoId: string;
  }): DownloadRequest | null;

  requestPlaylistDownload(data: RequestPlaylistDownloadMessage): void;

  cancelDownload(data: {
    videoIds: string[];
  }): void;

  startBackgroundDownload(data: DownloadRequest): void;

  startKeepalive(data: {
    videoId: string;
  }): void;

  keepalive(): void;

  executeDownloadItem(data: DownloadRequest): void;

  sabrBodyReady(): void;

  updateDownloadProgress(data: ProgressUpdate): void;

  refreshPoToken(data: {
    videoId: string;
  }): string | null;

  pipelineProgress(data: ProgressUpdate & {
    tabId: number;
  }): void;
  pipelineRemoval(data: {
    videoId: string;
    tabId: number;
  }): void;
  pipelineQueueRemove(data: {
    videoId: string;
    type: DownloadType;
  }): void;
  pipelineFFmpegReady(): void;
  pipelineFFmpegFailed(data: { message: string }): void;
  pipelineStart(data: PipelineStartMessage): void;
  announceDownload(data: DownloadAnnouncement): void;
  pipelineDownload(data: PipelineDownloadMessage): {
    downloadId: number;
    // False when the browser gave up writing the file (disk full, no permission, canceled)
    isSaved: boolean;
  } | null;
  recentDownloadsChanged(): void;
  transcodeRecentDownload(data: TranscodeRecentDownloadMessage): void;
  pipelineZipProgress(data: {
    playlistId: string;
    isDone: boolean;
    isFailed: boolean;
    tabId: number;
  }): void;
  playlistBundleFailure(data: PlaylistBundleItem): void;
  watchDownloadCompleted(data: {
    videoId: string;
    downloadId: number;
    filename: string;
  }): void;
  revealDownloadFile(data: {
    downloadId: number;
  }): void;

  downloadBlobUrl(data: {
    blobUrl: string;
    filename: string;
    videoId: string;
  }): void;

  requestDirectUrlDownload(data: {
    videoId: string;
    tabId: number;
    request: DownloadRequest;
  }): void;

  requestWatchPageFallback(data: {
    videoId: string;
    tabId: number;
    request: DownloadRequest;
  }): void;

  workerDownloadComplete(data: {
    videoId: string;
  }): void;

  reportWorkerDownloadFailed(data: {
    videoId: string;
    tabId: number;
    isUnavailable?: boolean;
  }): void;

  forwardProgressUpdate(data: ProgressUpdate & {
    tabId: number;
  }): void;

  reportPageProgress(data: {
    videoId: string;
    progress: number;
    progressType: ProgressType;
  }): void;

  startWatchPageDownload(): boolean;

  startPopupDownload(data: {
    videoId: string;
    sourceUrl: string;
    request?: DownloadRequest;
  }): void;
}

export const { sendMessage, onMessage } =
  defineExtensionMessaging<ProtocolMap>();

const MISSING_RECEIVER_ERRORS = [
  "Receiving end does not exist",
  "message port closed before a response was received"
];

function isMissingReceiverError(error: unknown) {
  return error instanceof Error &&
    MISSING_RECEIVER_ERRORS.some(message => error.message.includes(message));
}

export async function sendMessageToTab<TType extends keyof ProtocolMap>(
  { type, data, tabId }: { type: TType; data: GetDataType<ProtocolMap[TType]>; tabId: number }
) {
  if (tabId < 0) {
    return undefined;
  }

  return sendMessage(type, data, tabId).catch((error: unknown) => {
    if (isMissingReceiverError(error)) {
      return undefined;
    }

    throw error;
  });
}
