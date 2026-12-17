import type { DownloadResult } from "#background/download/background-downloader";
import { buildSubtitleTracks } from "#background/download/subtitle-track-builder";
import { DEFAULT_AUDIO_MIME_TYPE, DEFAULT_VIDEO_MIME_TYPE } from "@/lib/utils/containers";
import { resolveQualityLabel } from "@/lib/youtube/audio-format-helpers";
import type { DownloadRequest, Prettify, VideoMetadata } from "@/types";

type AdditionalAudioTracks = NonNullable<DownloadResult["additionalAudioTracks"]>;

type BuildStreamEndParams = Prettify<{
  request: DownloadRequest;
  tabId: number;
  enrichedMetadata: VideoMetadata | null;
  additionalAudioTracks: AdditionalAudioTracks;
}>;
export function buildStreamEnd({
  request,
  tabId,
  enrichedMetadata,
  additionalAudioTracks,
}: BuildStreamEndParams) {
  const {
    videoId,
    type,
    filenameOutput,
    videoFormat,
    audioFormat,
    primaryAudioLabel,
    primaryAudioLanguageCode,
    captionTracks,
    captionVttData,
    playlistId,
    playlistTitle,
    playlistTotalCount,
    sourceUrl,
  } = request;

  return {
    type,
    videoId,
    filenameOutput,
    videoMimeType: videoFormat?.mimeType ?? DEFAULT_VIDEO_MIME_TYPE,
    audioMimeType: audioFormat?.mimeType ?? DEFAULT_AUDIO_MIME_TYPE,
    audioTrackLabels: [
      primaryAudioLabel ?? "",
      ...additionalAudioTracks.map((track) => track.label),
    ],
    audioTrackLanguages: [
      primaryAudioLanguageCode ?? "",
      ...additionalAudioTracks.map((track) => track.languageCode),
    ],
    defaultAudioTrackIndex: 0,
    subtitleTracks: buildSubtitleTracks({
      captionTracks,
      captionVttData: captionVttData ?? [],
    }),
    tabId,
    playlistId,
    playlistTitle,
    playlistTotalCount,
    metadata: enrichedMetadata,
    quality: resolveQualityLabel({
      type,
      videoFormat,
      audioFormat,
    }),
    sourceUrl,
  };
}
