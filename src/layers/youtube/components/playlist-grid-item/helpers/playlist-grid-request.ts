import { CAPTION_KIND_ASR } from "@/lib/download-options/helpers/audio-language-helpers";
import { CONTENT_OPTIONS, videoDataFailedStore, videoDataStore } from "@/lib/ui/synced-stores.svelte";
import { resolveVideoFilename } from "@/lib/utils/containers";
import { normalizeLanguageCode } from "@/lib/youtube/audio-format-helpers";
import { resolveDownloadType } from "@/lib/youtube/download-type";
import { selectVideoFormatForOptions } from "@/lib/youtube/select-video-quality";
import {
  type AdaptiveFormatItem,
  type CaptionTrack,
  DownloadType,
  type Options,
  type Prettify,
  type VideoData
} from "@/types";

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;
const SIZE_DECIMALS = 1;
const FALLBACK_AUDIO_LANGUAGE = "en";

export function collectDownloadableVideos(videoIds: readonly string[]) {
  const videos: VideoData[] = [];
  for (const videoId of videoIds) {
    const data = videoDataStore.get(videoId);
    if (data?.isDownloadable) {
      videos.push(data);
    }
  }
  return videos;
}

export function isEveryVideoSettled(videoIds: readonly string[]) {
  return videoIds.every(id => videoDataStore.get(id) || videoDataFailedStore.get(id));
}

function selectPlaylistAudioFormat(audioFormats: AdaptiveFormatItem[]) {
  if (audioFormats.length === 0) {
    return null;
  }

  const hasMultipleTracks = audioFormats.some(format => format.audioTrack);
  if (!hasMultipleTracks) {
    return audioFormats[0];
  }

  const preferredLanguages = [
    CONTENT_OPTIONS.customLanguage,
    document.documentElement.lang,
    navigator.language,
    FALLBACK_AUDIO_LANGUAGE
  ];

  for (const language of preferredLanguages) {
    if (!language) {
      continue;
    }

    const langCode = normalizeLanguageCode(language);
    const match = audioFormats.find(format => {
      const formatLang = format.audioTrack?.id;
      return formatLang ? normalizeLanguageCode(formatLang) === langCode : false;
    });
    if (match) {
      return match;
    }
  }

  return audioFormats[0];
}

function filterCaptionTracks(captionTracks: CaptionTrack[]) {
  if (CONTENT_OPTIONS.includeAiCaptions) {
    return captionTracks;
  }

  const isEveryTrackAsr = captionTracks.length > 0 && captionTracks.every(track => track.kind === CAPTION_KIND_ASR);
  if (isEveryTrackAsr) {
    return captionTracks;
  }

  return captionTracks.filter(track => track.kind !== CAPTION_KIND_ASR);
}

export function formatSize(bytes: number) {
  if (bytes <= 0) {
    return "";
  }

  if (bytes >= BYTES_PER_GB) {
    return `${(bytes / BYTES_PER_GB).toFixed(SIZE_DECIMALS)} GB`;
  }

  if (bytes >= BYTES_PER_MB) {
    return `${(bytes / BYTES_PER_MB).toFixed(SIZE_DECIMALS)} MB`;
  }

  if (bytes >= BYTES_PER_KB) {
    return `${Math.round(bytes / BYTES_PER_KB)} KB`;
  }

  return `${bytes} B`;
}

type PlaylistVideoParams = Prettify<{
  video: VideoData;
  options: Options;
  playlistDownloadType: DownloadType;
}>;

export function estimateVideoSize({ video, options, playlistDownloadType }: PlaylistVideoParams) {
  const audioBytes = Number(selectPlaylistAudioFormat(video.audioFormats)?.contentLength ?? 0);
  const resolvedType = resolveDownloadType({
    preference: playlistDownloadType,
    isMusic: video.isMusic
  });
  if (resolvedType === DownloadType.Audio) {
    return audioBytes;
  }

  const videoBytes = Number(
                       selectVideoFormatForOptions({
    videoData: video,
    options
  })?.contentLength ?? 0
                     );
  if (resolvedType === DownloadType.Video) {
    return videoBytes;
  }

  return videoBytes + audioBytes;
}

type BuildPlaylistGridRequestParams = Prettify<PlaylistVideoParams & {
  playlistId: string;
  playlistTitle: string;
  playlistTotalCount: number;
  isZipBundle: boolean;
}>;

export function buildPlaylistGridRequest({
  video,
  options,
  playlistId,
  playlistTitle,
  playlistTotalCount,
  isZipBundle,
  playlistDownloadType
}: BuildPlaylistGridRequestParams) {
  const downloadType = resolveDownloadType({
    preference: playlistDownloadType,
    isMusic: video.isMusic
  });
  const videoFormat = selectVideoFormatForOptions({
    videoData: video,
    options
  });
  const audioFormat = selectPlaylistAudioFormat(video.audioFormats);

  return {
    type: downloadType,
    videoId: video.videoId,
    videoItag: videoFormat?.itag ?? 0,
    audioItag: audioFormat?.itag ?? 0,
    audioTrackId: audioFormat?.audioTrack?.id,
    filenameOutput: resolveVideoFilename({
      videoData: video,
      options,
      downloadType
    }),
    downloadExtras: false,
    downloadExtraCaptions: true,
    includeAutoDubbing: false,
    captionTracks: filterCaptionTracks(video.captionTracks),
    ...(isZipBundle && {
      playlistId,
      playlistTitle,
      playlistTotalCount
    })
  };
}
