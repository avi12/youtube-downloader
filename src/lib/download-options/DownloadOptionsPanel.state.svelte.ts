import {
  lockPanelOptions,
  PANEL_OPTIONS,
  unlockPanelOptions,
} from "./DownloadOptions.state.svelte";
import { createDownloadStoreState } from "./DownloadOptionsPanel.download-state.svelte";
import { createTrackStates } from "./DownloadOptionsPanel.tracks.svelte";
import { formatEstimatedSize } from "./estimated-size-label";
import {
  applyDownloadTypeChange,
  buildDownloadPlanParams,
  sendCancelDownload,
  sendDiscardInterrupted,
  sendRevealDownload,
  sendStartDownload,
} from "./helpers/panel-download-actions";
import {
  IS_WATCH_PAGE,
  resolveInitialAudioFormat,
  resolveInitialDownloadType,
  resolveInitialExtension,
  resolveInitialFilename,
} from "./helpers/panel-init";
import {
  resolveActualExtension,
  resolvePrimaryState,
  resolveQualityLabel,
} from "./helpers/panel-state-derived";
import { syncAudioFromFormat } from "./helpers/player-active-tracks.svelte";
import type { PanelHost } from "./panel-host";
import { watchSettingChange } from "./watch-setting-change.svelte";
import {
  CONTENT_OPTIONS,
  interruptedDownloadStore,
  statusProgressSignal,
} from "@/lib/ui/synced-stores.svelte";
import {
  getCompatibleFilename,
  isAudioMimeNativeForContainer,
  resolveAutoExtension,
} from "@/lib/utils/containers";
import {
  pinAudioCodecPreferences,
  pinVideoCodecPreferences,
} from "@/lib/youtube/align-formats-to-container";
import { resolveDownloadPlan } from "@/lib/youtube/download-plan";
import { predictOutputSize, type SizeInputs } from "@/lib/youtube/output-size";
import { selectVideoFormatForQuality } from "@/lib/youtube/select-video-quality";
import {
  alignAudioFormatToExtension,
  calculateWeightedProgress,
} from "@/lib/youtube/video-helpers";
import {
  type AdaptiveFormatItem,
  type CodecPreferences,
  DownloadType,
  type VideoData,
} from "@/types";
import { untrack } from "svelte";

function snapshotCodecSettings() {
  return {
    videoCodec: CONTENT_OPTIONS.videoCodec,
    audioCodec: CONTENT_OPTIONS.audioCodec,
    dynamicRange: CONTENT_OPTIONS.dynamicRange,
  };
}

export function createPanelState({
  getVideoData,
  host,
}: {
  getVideoData: () => VideoData;
  host: PanelHost;
}) {
  const store = createDownloadStoreState(getVideoData);

  const activeEntry = untrack(() => {
    const entry = statusProgressSignal.value[getVideoData().videoId];
    return entry?.isDownloading ? entry : undefined;
  });
  const initialOptions = untrack(() => ({
    options: CONTENT_OPTIONS,
    videoData: getVideoData(),
  }));

  let downloadId = $state<number | null>(null);
  let downloadType = $state<DownloadType>(
    activeEntry?.downloadType || resolveInitialDownloadType(initialOptions),
  );
  let extension = $state(
    untrack(() =>
      resolveInitialExtension({
        ...initialOptions,
        downloadType,
      }),
    ),
  );
  let selectedVideoFormat = $state<AdaptiveFormatItem | null>(
    untrack(() => {
      const qualityFormat = selectVideoFormatForQuality({
        ...initialOptions,
        targetExtension: extension,
      });
      const activeFormat = activeEntry?.videoItag
        ? initialOptions.videoData.videoFormats.find((format) => format.itag === activeEntry.videoItag,
          )
        : undefined;
      return activeFormat ?? qualityFormat;
    }),
  );
  const initialAudioFormat = untrack(() => {
    const activeFormat = activeEntry?.audioItag
      ? initialOptions.videoData.audioFormats.find((format) => format.itag === activeEntry.audioItag,
        )
      : undefined;
    return activeFormat ?? resolveInitialAudioFormat(initialOptions);
  });
  untrack(() => syncAudioFromFormat(initialAudioFormat));
  let selectedAudioFormat = $state<AdaptiveFormatItem | null>(initialAudioFormat);
  let filename = $state(untrack(() => resolveInitialFilename(getVideoData())));
  // A format picked by hand pins its codec for this download only, so the plan keeps it;
  // until then the settings rule
  let pinnedVideoFormat = $state<AdaptiveFormatItem | null>(null);
  let pinnedAudioFormat = $state<AdaptiveFormatItem | null>(null);
  const codecPreferences: CodecPreferences = $derived.by(() => {
    const settingsPreferences = snapshotCodecSettings();
    const videoPinned = pinnedVideoFormat
      ? pinVideoCodecPreferences({
          codecPreferences: settingsPreferences,
          videoFormat: pinnedVideoFormat,
        })
      : settingsPreferences;
    return pinnedAudioFormat
      ? pinAudioCodecPreferences({
          codecPreferences: videoPinned,
          audioFormat: pinnedAudioFormat,
        })
      : videoPinned;
  });
  let isFilenameValid = $state(true);

  const actualExtension = $derived(
    resolveActualExtension({
      downloadType,
      selectedVideoFormat,
      selectedAudioFormat,
      extension,
      getVideoData,
      hasDownloadExtras: PANEL_OPTIONS.downloadExtras,
      codecPreferences,
    }),
  );
  const isDownloadable = $derived(getVideoData().isDownloadable);
  const isInterrupted = $derived(!!interruptedDownloadStore.get(getVideoData().videoId));
  const statusEntry = $derived(statusProgressSignal.value[getVideoData().videoId]);
  const statusIsDownloading = $derived(statusEntry?.isDownloading ?? false);
  const statusIsDone = $derived(statusEntry?.isDone ?? false);
  const primaryState = $derived(
    resolvePrimaryState({
      isDownloading: statusIsDownloading,
      isFailed: store.isFailed,
      isInterrupted,
      isDone: statusIsDone,
    }),
  );
  const displayProgress = $derived(
    calculateWeightedProgress({
      isDownloading: statusIsDownloading,
      progress: statusEntry?.progress ?? 0,
      progressType: statusEntry?.progressType ?? "",
    }),
  );
  const fullFilename = $derived(getCompatibleFilename(`${filename}.${actualExtension}`));
  const qualityLabel = $derived(
    resolveQualityLabel({
      downloadType,
      selectedVideoFormat,
      selectedAudioFormat,
    }),
  );
  const { audio, caption } = createTrackStates({
    getVideoData,
    setSelectedAudioFormat(value) {
      selectedAudioFormat = value;
    },
    setSelectedVideoFormat(value) {
      selectedVideoFormat = value;
    },
    setDownloadId(value) {
      downloadId = value;
    },
    isDownloading: () => statusIsDownloading,
    getExtension: () => extension,
  });

  const planParams = $derived(
    buildDownloadPlanParams({
      downloadType,
      selectedVideoFormat,
      selectedAudioFormat,
      selectedCaptionTrack: caption.selectedCaptionTrack,
      codecPreferences,
    }),
  );
  let sizeInputs = $state<SizeInputs | null>(null);
  $effect(() => {
    const request = {
      videoId: getVideoData().videoId,
      params: $state.snapshot(planParams),
    };
    let isCurrentRequest = true;
    sizeInputs = null;

    if (!host.measureSizeInputs) {
      return;
    }

    host
      .measureSizeInputs(request)
      .then((inputs) => {
        if (isCurrentRequest) {
          sizeInputs = inputs;
        }
      })
      .catch(() => {});
    return () => {
      isCurrentRequest = false;
    };
  });

  const estimatedSizeLabel = $derived.by(() => {
    const plan = resolveDownloadPlan({
      videoData: getVideoData(),
      params: planParams,
      targetExtension: actualExtension,
    });
    return formatEstimatedSize(
      predictOutputSize({
        type: downloadType,
        extension: actualExtension,
        videoFormat: plan.videoFormat,
        audioFormat: plan.audioFormat,
        extraAudioFormats: plan.extraAudioFormats,
        inputs: sizeInputs,
      }),
    );
  });

  $effect(() => {
    host.announceSelection?.({
      filename: fullFilename,
      quality: qualityLabel,
      videoItag: selectedVideoFormat?.itag,
      audioItag: selectedAudioFormat?.itag,
      audioTrackId: selectedAudioFormat?.audioTrack?.id,
      codecPreferences: $state.snapshot(codecPreferences),
      downloadType,
    });
  });

  $effect(() => {
    const currentAudioFormat = selectedAudioFormat;
    const isAudioDownload = downloadType === DownloadType.Audio;
    if (!isAudioDownload || !currentAudioFormat) {
      return;
    }

    const isCurrentCompatible = isAudioMimeNativeForContainer({
      audioMimeType: currentAudioFormat.mimeType,
      targetExtension: untrack(() => extension),
    });
    if (isCurrentCompatible) {
      return;
    }

    extension = resolveAutoExtension({
      extension: CONTENT_OPTIONS.ext.audio,
      mimeType: currentAudioFormat.mimeType,
      isAudio: true,
    });
  });

  function applyExtension(value: string) {
    extension = value;
    const isAudioDownload = downloadType === DownloadType.Audio;
    if (!isAudioDownload) {
      return;
    }

    const aligned = alignAudioFormatToExtension({
      audioFormats: getVideoData().audioFormats,
      currentFormat: selectedAudioFormat,
      targetExtension: value,
      codecPreferences,
    });
    if (aligned && aligned !== selectedAudioFormat) {
      selectedAudioFormat = aligned;
      syncAudioFromFormat(aligned);
    }
  }

  watchSettingChange({
    read: () => CONTENT_OPTIONS.defaultDownloadType,
    onChange({ current, previous }) {
      const isUnchanged = current === previous;
      if (isUnchanged || statusIsDownloading) {
        return;
      }

      handleDownloadTypeChange(
        resolveInitialDownloadType({
          options: CONTENT_OPTIONS,
          videoData: getVideoData(),
        }),
      );
    },
  });

  watchSettingChange({
    read: () => ({
      video: CONTENT_OPTIONS.ext.video,
      audio: CONTENT_OPTIONS.ext.audio,
    }),
    onChange({ current, previous }) {
      const isAudioDownload = downloadType === DownloadType.Audio;
      const isRelevantChange = isAudioDownload
        ? current.audio !== previous.audio
        : current.video !== previous.video;
      if (!isRelevantChange || statusIsDownloading) {
        return;
      }

      const result = applyDownloadTypeChange({
        newType: downloadType,
        selectedVideoFormat,
        selectedAudioFormat,
        videoData: getVideoData(),
        codecPreferences,
      });
      applyExtension(result.extension);
    },
  });

  // Changing a codec setting in the popup reaches open panels too: it replaces the codec picked
  // here by hand, as the format setting above replaces the picked format
  watchSettingChange({
    read: snapshotCodecSettings,
    onChange({ current, previous }) {
      if (statusIsDownloading) {
        return;
      }

      const isVideoSettingChanged =
        current.videoCodec !== previous.videoCodec ||
        current.dynamicRange !== previous.dynamicRange;
      if (isVideoSettingChanged) {
        pinnedVideoFormat = null;
      }

      const isAudioSettingChanged = current.audioCodec !== previous.audioCodec;
      if (isAudioSettingChanged) {
        pinnedAudioFormat = null;
        // Audio-only picks follow the audio container, so re-match the pick to it under the new codec
        applyExtension(extension);
      }
    },
  });

  function handleDownloadTypeChange(newType: DownloadType) {
    const result = applyDownloadTypeChange({
      newType,
      selectedVideoFormat,
      selectedAudioFormat,
      videoData: getVideoData(),
      codecPreferences,
    });
    downloadType = result.downloadType;
    applyExtension(result.extension);
  }

  function startDownload() {
    lockPanelOptions();
    sendStartDownload({
      downloadType,
      selectedVideoFormat,
      selectedAudioFormat,
      selectedCaptionTrack: caption.selectedCaptionTrack,
      codecPreferences,
      isDownloading: store.isDownloading,
      isDownloadable,
      isFilenameValid,
      fullFilename,
      videoData: getVideoData(),
      host,
    });
  }

  $effect(() => {
    const isComplete = statusIsDone || store.isFailed;
    if (!isComplete) {
      return;
    }

    unlockPanelOptions();
  });

  return {
    get isDownloading() {
      return statusIsDownloading;
    },
    get isDone() {
      return statusIsDone;
    },
    get progress() {
      return statusEntry?.progress ?? 0;
    },
    get progressType() {
      return statusEntry?.progressType ?? "";
    },
    get downloadType() {
      return downloadType;
    },
    get selectedVideoFormat() {
      return selectedVideoFormat;
    },
    set selectedVideoFormat(value: AdaptiveFormatItem | null) {
      selectedVideoFormat = value;
      pinnedVideoFormat = value;
    },
    get selectedAudioFormat() {
      return selectedAudioFormat;
    },
    set selectedAudioFormat(value: AdaptiveFormatItem | null) {
      selectedAudioFormat = value;
      pinnedAudioFormat = value;
    },
    get filename() {
      return filename;
    },
    set filename(value: string) {
      filename = value;
    },
    get extension() {
      return extension;
    },
    set extension(value: string) {
      applyExtension(value);
    },
    get actualExtension() {
      return actualExtension;
    },
    get codecPreferences() {
      return codecPreferences;
    },
    get isDownloadable() {
      return isDownloadable;
    },
    get isInterrupted() {
      return isInterrupted;
    },
    get isFailed() {
      return store.isFailed;
    },
    get primaryState() {
      return primaryState;
    },
    get displayProgress() {
      return displayProgress;
    },
    get fullFilename() {
      return fullFilename;
    },
    get qualityLabel() {
      return qualityLabel;
    },
    get estimatedSizeLabel() {
      return estimatedSizeLabel;
    },
    get isFilenameValid() {
      return isFilenameValid;
    },
    set isFilenameValid(isValid: boolean) {
      isFilenameValid = isValid;
    },
    get downloadId() {
      return downloadId;
    },
    get isWatchPage() {
      return IS_WATCH_PAGE;
    },
    get downloadExtras() {
      return PANEL_OPTIONS.downloadExtras;
    },
    audio,
    caption,
    handleDownloadTypeChange,
    startDownload,
    cancelDownload: () => sendCancelDownload(getVideoData().videoId),
    resumeDownload: startDownload,
    discardInterrupted: () => sendDiscardInterrupted(getVideoData().videoId),
    revealDownload: () => sendRevealDownload(downloadId),
  };
}
