import {
  buildPlaylistGridRequest,
  collectDownloadableVideos,
  estimateVideoSize,
  formatSize,
  isEveryVideoSettled
} from "./helpers/playlist-grid-request";
import { CrossWorldMessage, crossWorldMessenger } from "@/lib/messaging/cross-world-messenger";
import { MessageType, sendMessage } from "@/lib/messaging/messaging";
import { performCancelDownload } from "@/lib/ui/cancel-download";
import { completedDownloadsStore } from "@/lib/ui/completed-downloads-store.svelte";
import {
  CONTENT_OPTIONS,
  statusProgressSignal,
  videoDataFailedStore,
  videoDataStore
} from "@/lib/ui/synced-stores.svelte";
import {
  DownloadType,
  PlaylistOutputMode,
  type Prettify,
  ProgressType,
  type VideoData,
  VideoQualityMode
} from "@/types";
import { sendBatchDownloadMessage } from "#youtube/components/playlist-downloader/helpers/playlist-batch-ops";
import {
  optionsToQualityValue,
  resolveDefaultZipName
} from "#youtube/components/playlist-downloader/helpers/playlist-download-builder";
import {
  findGuaranteedHeight,
  listAvailableHeights
} from "#youtube/components/playlist-downloader/helpers/playlist-quality-helpers";
import { PrimaryButtonState } from "#youtube/lib/ui/panel-button-attachments.svelte";
import { fetchPlaylistContents } from "#youtube/lib/youtube/playlist-fetch";

const VIDEO_DATA_TIMEOUT_MS = 30_000;
const VIDEO_DATA_POLL_INTERVAL_MS = 100;
const PLAYLIST_FALLBACK_TITLE_PREFIX = "Playlist";
const FULL_PROGRESS_PERCENT = 100;

export const PlaylistGridStatus = {
  Idle: "idle",
  Fetching: "fetching",
  Loading: "loading",
  Downloading: "downloading",
  Done: "done",
  Failed: "failed"
} as const;
type PlaylistGridStatus = (typeof PlaylistGridStatus)[keyof typeof PlaylistGridStatus];

function aggregateProgress(videos: readonly VideoData[]) {
  let totalProgress = 0;
  let hasFFmpegProgress = false;
  let progressEntryCount = 0;

  for (const video of videos) {
    const entry = statusProgressSignal.value[video.videoId];
    if (!entry) {
      continue;
    }

    progressEntryCount++;

    if (entry.isDone) {
      totalProgress += FULL_PROGRESS_PERCENT;
      continue;
    }

    hasFFmpegProgress ||= entry.progressType === ProgressType.FFmpeg;
    totalProgress += entry.progress ?? 0;
  }

  if (progressEntryCount === 0) {
    return {
      progress: 0,
      progressType: ""
    };
  }

  return {
    progress: totalProgress / videos.length,
    progressType: hasFFmpegProgress ? ProgressType.FFmpeg : ""
  };
}

function requestMissingVideoData(videoIds: readonly string[]) {
  for (const videoId of videoIds) {
    const isAlreadyKnown = videoDataStore.get(videoId) || videoDataFailedStore.get(videoId);
    if (!isAlreadyKnown) {
      void crossWorldMessenger.sendMessage(CrossWorldMessage.RequestVideoData, { videoId });
    }
  }
}

async function awaitVideoData(videoIds: readonly string[]) {
  requestMissingVideoData(videoIds);

  const deadline = Date.now() + VIDEO_DATA_TIMEOUT_MS;
  while (Date.now() < deadline && !isEveryVideoSettled(videoIds)) {
    await new Promise(resolve => setTimeout(resolve, VIDEO_DATA_POLL_INTERVAL_MS));
  }

  return collectDownloadableVideos(videoIds);
}

type OverrideParams<T> = Prettify<{
  value: T;
  defaultValue: T;
}>;

function overrideOrNull<T>({ value, defaultValue }: OverrideParams<T>) {
  return value === defaultValue ? null : value;
}

type CreatePlaylistGridItemStateParams = Prettify<{
  playlistId: string;
  gridTitle: string;
}>;
export function createPlaylistGridItemState({ playlistId, gridTitle }: CreatePlaylistGridItemStateParams) {
  let qualityOverride = $state<string | null>(null);
  let outputModeOverride = $state<PlaylistOutputMode | null>(null);
  let videoExtOverride = $state<string | null>(null);
  let audioExtOverride = $state<string | null>(null);
  let zipNameOverride = $state<string | null>(null);
  let downloadModeOverride = $state<DownloadType | null>(null);

  let status = $state<PlaylistGridStatus>(PlaylistGridStatus.Idle);
  let downloadToken = 0;
  let errorMessage = $state("");
  let totalCount = $state(0);
  let resolvedTitle = $state(gridTitle);
  let playlistVideoIds = $state<readonly string[]>([]);

  const loadedVideos = $derived<readonly VideoData[]>(collectDownloadableVideos(playlistVideoIds));

  const effectiveDownloadType = $derived(downloadModeOverride ?? CONTENT_OPTIONS.defaultDownloadType);

  const effectiveQuality = $derived(qualityOverride ?? optionsToQualityValue(CONTENT_OPTIONS));
  const effectiveOutputMode = $derived(outputModeOverride ?? CONTENT_OPTIONS.playlistOutputMode);
  const effectiveVideoExt = $derived(videoExtOverride ?? CONTENT_OPTIONS.ext.video);
  const effectiveAudioExt = $derived(audioExtOverride ?? CONTENT_OPTIONS.ext.audio);

  const defaultZipName = $derived(
    resolveDefaultZipName({
      playlistId,
      playlistTitle: resolvedTitle,
      playlistOwner: ""
    })
  );
  const effectiveZipName = $derived(zipNameOverride ?? defaultZipName);

  const isWorking = $derived(
    status === PlaylistGridStatus.Fetching
    || status === PlaylistGridStatus.Loading
    || status === PlaylistGridStatus.Downloading
  );

  const primaryState = $derived.by<PrimaryButtonState>(() => {
    if (isWorking) {
      return PrimaryButtonState.Downloading;
    }

    if (status === PlaylistGridStatus.Done) {
      return PrimaryButtonState.Done;
    }

    if (status === PlaylistGridStatus.Failed) {
      return PrimaryButtonState.Failed;
    }

    return PrimaryButtonState.Idle;
  });

  function buildOptions() {
    return {
      ...CONTENT_OPTIONS,
      defaultDownloadType: DownloadType.Auto,
      ext: {
        video: effectiveVideoExt,
        audio: effectiveAudioExt
      },
      videoQualityMode: effectiveQuality === VideoQualityMode.Best ? VideoQualityMode.Best : VideoQualityMode.Custom,
      videoQuality: effectiveQuality === VideoQualityMode.Best ? CONTENT_OPTIONS.videoQuality : Number(effectiveQuality)
    };
  }

  const isMetadataComplete = $derived(playlistVideoIds.length > 0 && isEveryVideoSettled(playlistVideoIds));

  const estimatedTotalBytes = $derived.by(() => {
    if (!isMetadataComplete || loadedVideos.length === 0) {
      return 0;
    }

    const options = buildOptions();
    let total = 0;
    for (const video of loadedVideos) {
      total += estimateVideoSize({
        video,
        options,
        playlistDownloadType: effectiveDownloadType
      });
    }
    return total;
  });
  const estimatedSizeLabel = $derived(estimatedTotalBytes > 0 ? `~${formatSize(estimatedTotalBytes)}` : "");

  const batchProgress = $derived(aggregateProgress(loadedVideos));


  const completedDownloadId = $derived(completedDownloadsStore.get(playlistId)?.downloadId ?? null);
  const isZipDownload = $derived(effectiveOutputMode === PlaylistOutputMode.Zip);

  const availableQualities = $derived(listAvailableHeights(loadedVideos));
  const guaranteedQuality = $derived(findGuaranteedHeight(loadedVideos));

  let metadataPromise: Promise<readonly VideoData[]> | null = null;

  async function ensureMetadataLoaded() {
    if (metadataPromise) {
      return metadataPromise;
    }

    metadataPromise = (async () => {
      errorMessage = "";

      const contents = await fetchPlaylistContents(playlistId);
      if (!contents || contents.videoIds.length === 0) {
        errorMessage = "Could not fetch playlist";
        metadataPromise = null;
        return [];
      }

      totalCount = contents.videoIds.length;
      resolvedTitle = contents.title || gridTitle || `${PLAYLIST_FALLBACK_TITLE_PREFIX} ${playlistId}`;
      playlistVideoIds = contents.videoIds;
      return awaitVideoData(contents.videoIds);
    })();

    return metadataPromise;
  }

  async function startDownload() {
    if (isWorking) {
      return;
    }

    const token = ++downloadToken;
    status = PlaylistGridStatus.Fetching;
    errorMessage = "";

    const videos = await ensureMetadataLoaded();
    if (token !== downloadToken) {
      return;
    }

    if (videos.length === 0) {
      status = PlaylistGridStatus.Failed;
      errorMessage = errorMessage || "No downloadable videos in playlist";
      return;
    }

    const isZipBundle = effectiveOutputMode === PlaylistOutputMode.Zip;
    const options = buildOptions();
    const downloadRequests = videos.map(video => buildPlaylistGridRequest({
      video,
      options,
      playlistId,
      playlistTitle: effectiveZipName,
      playlistTotalCount: videos.length,
      isZipBundle,
      playlistDownloadType: effectiveDownloadType
    }));

    status = PlaylistGridStatus.Downloading;
    try {
      await sendBatchDownloadMessage({
        downloadRequests,
        zipName: effectiveZipName,
        isZipBundle,
        getDownloadMode: () => CONTENT_OPTIONS.playlistDownloadMode
      });
    } catch {
      status = PlaylistGridStatus.Failed;
      errorMessage = "Failed to start downloads";
    }
  }

  function cancelDownload() {
    downloadToken++;
    const videoIds = loadedVideos.map(video => video.videoId);
    if (videoIds.length > 0) {
      void performCancelDownload(videoIds);
    }

    status = PlaylistGridStatus.Idle;
  }

  function revealDownload() {
    if (completedDownloadId === null) {
      return;
    }

    void sendMessage(MessageType.RevealDownloadFile, { downloadId: completedDownloadId });
  }

  function handlePrimaryClick() {
    if (isWorking) {
      cancelDownload();
      return;
    }

    void startDownload();
  }

  $effect.root(() => {
    $effect(() => {
      const isAllDone = loadedVideos.length > 0
        && loadedVideos.every(video => statusProgressSignal.value[video.videoId]?.isDone);
      if (!isAllDone) {
        return;
      }

      if (isZipDownload && completedDownloadId === null) {
        return;
      }

      if (status === PlaylistGridStatus.Downloading) {
        status = PlaylistGridStatus.Done;
      }
    });
  });

  function resetOverrides() {
    qualityOverride = null;
    outputModeOverride = null;
    videoExtOverride = null;
    audioExtOverride = null;
    zipNameOverride = null;
    downloadModeOverride = null;
  }

  return {
    get status() {
      return status;
    },
    get isWorking() {
      return isWorking;
    },
    get errorMessage() {
      return errorMessage;
    },
    get totalCount() {
      return totalCount;
    },
    get primaryState() {
      return primaryState;
    },
    get displayProgress() {
      return batchProgress.progress;
    },
    get progressType() {
      return batchProgress.progressType;
    },
    get estimatedSizeLabel() {
      return estimatedSizeLabel;
    },
    get isReadyToDownload() {
      return !isWorking;
    },
    get completedDownloadId() {
      return completedDownloadId;
    },
    get availableQualities() {
      return availableQualities;
    },
    get guaranteedQuality() {
      return guaranteedQuality;
    },
    get isMetadataLoaded() {
      return isMetadataComplete;
    },
    get effectiveQuality() {
      return effectiveQuality;
    },
    set effectiveQuality(value: string) {
      qualityOverride = overrideOrNull({
        value,
        defaultValue: optionsToQualityValue(CONTENT_OPTIONS)
      });
    },
    get effectiveOutputMode() {
      return effectiveOutputMode;
    },
    set effectiveOutputMode(value: PlaylistOutputMode) {
      outputModeOverride = overrideOrNull({
        value,
        defaultValue: CONTENT_OPTIONS.playlistOutputMode
      });
    },
    get effectiveVideoExt() {
      return effectiveVideoExt;
    },
    set effectiveVideoExt(value: string) {
      videoExtOverride = overrideOrNull({
        value,
        defaultValue: CONTENT_OPTIONS.ext.video
      });
    },
    get effectiveAudioExt() {
      return effectiveAudioExt;
    },
    set effectiveAudioExt(value: string) {
      audioExtOverride = overrideOrNull({
        value,
        defaultValue: CONTENT_OPTIONS.ext.audio
      });
    },
    get effectiveZipName() {
      return effectiveZipName;
    },
    set effectiveZipName(value: string) {
      zipNameOverride = overrideOrNull({
        value: value.trim() || defaultZipName,
        defaultValue: defaultZipName
      });
    },
    get isZipNameOverridden() {
      return zipNameOverride !== null;
    },
    get effectiveDownloadType() {
      return effectiveDownloadType;
    },
    set effectiveDownloadType(value: DownloadType) {
      downloadModeOverride = overrideOrNull({
        value,
        defaultValue: CONTENT_OPTIONS.defaultDownloadType
      });
    },
    get isAnyOverrideActive() {
      return qualityOverride !== null
        || outputModeOverride !== null
        || videoExtOverride !== null
        || audioExtOverride !== null
        || zipNameOverride !== null
        || downloadModeOverride !== null;
    },
    startDownload,
    ensureMetadataLoaded,
    cancelDownload,
    revealDownload,
    handlePrimaryClick,
    resetOverrides
  };
}
