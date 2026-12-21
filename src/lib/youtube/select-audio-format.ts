import { findOriginalAudioFormat, normalizeLanguageCode } from "./audio-format-helpers";
import {
  isAudioCodecPreferredForContainer,
  isAudioMimeNativeForContainer,
} from "@/lib/utils/container-specs";
import { resolveAutoExtension } from "@/lib/utils/mime-types";
import { AudioTrackLanguageMode } from "@/types";
import type { AdaptiveFormatItem, CodecPreferences, Prettify } from "@/types";

const FALLBACK_LANGUAGE_CODE = "en";

type MatchAudioFormatToLanguageParams = Prettify<{
  audioFormats: AdaptiveFormatItem[];
  langCode: string;
}>;
function matchAudioFormatToLanguage({ audioFormats, langCode }: MatchAudioFormatToLanguageParams) {
  return audioFormats.find((format) => normalizeLanguageCode(format.audioTrack?.id ?? "") === langCode,
  );
}

type PrependMatchParams = Prettify<{
  audioFormats: AdaptiveFormatItem[];
  match: AdaptiveFormatItem | undefined | null;
}>;
function prependMatch({ audioFormats, match }: PrependMatchParams) {
  return match ? [match, ...audioFormats.filter((format) => format !== match)] : [];
}

type ResolveLanguageCandidatesParams = Prettify<{
  audioFormats: AdaptiveFormatItem[];
  originalTrack: AdaptiveFormatItem | undefined | null;
  languageMode: AudioTrackLanguageMode;
  customLanguage?: string;
}>;
function resolveModeCandidates({
  audioFormats,
  originalTrack,
  languageMode,
  customLanguage,
}: ResolveLanguageCandidatesParams) {
  const isCustomWithLanguage = languageMode === AudioTrackLanguageMode.Custom && customLanguage;
  if (isCustomWithLanguage) {
    const match =
      matchAudioFormatToLanguage({
        audioFormats,
        langCode: normalizeLanguageCode(customLanguage),
      }) ??
      matchAudioFormatToLanguage({
        audioFormats,
        langCode: FALLBACK_LANGUAGE_CODE,
      });
    return prependMatch({
      audioFormats,
      match,
    });
  }

  const isOriginalLanguageMode = languageMode === AudioTrackLanguageMode.OriginalLanguage;
  if (!isOriginalLanguageMode) {
    return [];
  }

  return prependMatch({
    audioFormats,
    match: originalTrack,
  });
}

type ResolveLocaleCandidatesParams = Prettify<{
  audioFormats: AdaptiveFormatItem[];
  locale: string;
  browserLanguage?: string;
}>;
function resolveLocaleCandidates({
  audioFormats,
  locale,
  browserLanguage,
}: ResolveLocaleCandidatesParams) {
  const langPriority = [locale, browserLanguage, FALLBACK_LANGUAGE_CODE].filter((lang): lang is string => !!lang,
  );
  for (const lang of langPriority) {
    const match = matchAudioFormatToLanguage({
      audioFormats,
      langCode: normalizeLanguageCode(lang),
    });
    if (match) {
      return prependMatch({
        audioFormats,
        match,
      });
    }
  }

  return [];
}

type SelectPreferredAudioFormatParams = Prettify<{
  audioFormats: AdaptiveFormatItem[];
  videoMimeType: string;
  languageMode: AudioTrackLanguageMode;
  locale: string;
  browserLanguage?: string;
  customLanguage?: string;
}>;
export function selectPreferredAudioFormat({
  audioFormats,
  videoMimeType,
  languageMode,
  locale,
  browserLanguage,
  customLanguage,
}: SelectPreferredAudioFormatParams) {
  const hasFormats = audioFormats.length > 0;
  if (!hasFormats) {
    return null;
  }

  const originalTrack = findOriginalAudioFormat(audioFormats);
  const modeCandidates = resolveModeCandidates({
    audioFormats,
    originalTrack,
    languageMode,
    customLanguage,
  });
  const languageCandidates = modeCandidates.length
    ? modeCandidates
    : resolveLocaleCandidates({
        audioFormats,
        locale,
        browserLanguage,
      });
  const fallbackCandidates = originalTrack
    ? prependMatch({
        audioFormats,
        match: originalTrack,
      })
    : audioFormats;
  const candidates = languageCandidates.length ? languageCandidates : fallbackCandidates;

  const isWebm = videoMimeType.includes("webm");
  if (isWebm) {
    return candidates.find((format) => format.mimeType.includes("webm")) ?? candidates[0] ?? null;
  }

  return candidates[0] ?? null;
}

export function pickBestByBitrate(formats: AdaptiveFormatItem[]) {
  let best: AdaptiveFormatItem | null = null;
  for (const format of formats) {
    if (!best || format.bitrate > best.bitrate) {
      best = format;
    }
  }

  return best;
}

type AlignAudioFormatToExtensionParams = Prettify<{
  audioFormats: AdaptiveFormatItem[];
  currentFormat: AdaptiveFormatItem | null;
  targetExtension: string;
  codecPreferences: CodecPreferences;
}>;
export function alignAudioFormatToExtension({
  audioFormats,
  currentFormat,
  targetExtension,
  codecPreferences,
}: AlignAudioFormatToExtensionParams) {
  const offeredMimeTypes = audioFormats.map((format) => format.mimeType);
  const isCurrentPreferred =
    currentFormat &&
    isAudioCodecPreferredForContainer({
      audioMimeType: currentFormat.mimeType,
      targetExtension,
      codecPreferences,
      offeredMimeTypes,
    });
  if (isCurrentPreferred) {
    return currentFormat;
  }

  const selectedTrackId = currentFormat?.audioTrack?.id;
  const sameTrackCandidates = selectedTrackId
    ? audioFormats.filter((format) => format.audioTrack?.id === selectedTrackId)
    : audioFormats;
  const candidates = sameTrackCandidates.length ? sameTrackCandidates : audioFormats;
  const preferredFormats = candidates.filter((format) =>
    isAudioCodecPreferredForContainer({
      audioMimeType: format.mimeType,
      targetExtension,
      codecPreferences,
      offeredMimeTypes,
    }),
  );
  const nativeFormats = candidates.filter((format) =>
    isAudioMimeNativeForContainer({
      audioMimeType: format.mimeType,
      targetExtension,
    }),
  );

  return (
    pickBestByBitrate(preferredFormats) ??
    pickBestByBitrate(nativeFormats) ??
    pickBestByBitrate(candidates) ??
    currentFormat
  );
}

type ResolveAudioExtensionForFormatParams = Prettify<{
  offeredMimeTypes: string[];
  audioMimeType: string;
  extension: string;
  defaultExtension: string;
}>;
// A container no offered format fits as-is (MP3, WAV, FLAC...) is a transcode target, so it holds
// whichever format is picked; only a container some format fits follows the picked format
export function resolveAudioExtensionForFormat({
  offeredMimeTypes,
  audioMimeType,
  extension,
  defaultExtension,
}: ResolveAudioExtensionForFormatParams) {
  function isNativeFor(mimeType: string) {
    return isAudioMimeNativeForContainer({
      audioMimeType: mimeType,
      targetExtension: extension,
    });
  }

  const isKept = isNativeFor(audioMimeType) || !offeredMimeTypes.some(isNativeFor);
  if (isKept) {
    return extension;
  }

  return resolveAutoExtension({
    extension: defaultExtension,
    mimeType: audioMimeType,
    isAudio: true,
  });
}
