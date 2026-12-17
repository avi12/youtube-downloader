import {
  capturedPoToken,
  capturedPoTokenVideoId,
  setPoTokenCredentials
} from "./captured-credentials";
import {
  extractGenresFromKeywords,
  fetchYouTubeMusicGenres,
  parseDescriptionMetadata,
  parseMusicTitle
} from "./music-metadata";
import { sabrCredentials } from "@/lib/ui/synced-stores.svelte";
import { createLogger, LogScope } from "@/lib/utils/logger";
import { fetchMusicThumbnailUrl } from "@/lib/youtube/youtube-music-metadata";
import { getYtcfg, YtcfgKey } from "@/lib/youtube/ytcfg";
import { type VideoData } from "@/types";
import { generatePoToken } from "#youtube/lib/youtube/po-token-generator";

const log = createLogger(LogScope.Main);

export const videoDataCache = new Map<string, VideoData>();

export function readYtcfg() {
  return {
    clientVersion: getYtcfg(YtcfgKey.ClientVersion) ?? "",
    clientName: getYtcfg(YtcfgKey.ClientName) ?? 1
  };
}

function resolveTrackTags(video: VideoData) {
  const videoDetails = video.playerResponse?.videoDetails;
  const titleMeta = video.isMusic ? parseMusicTitle(video.title) : null;
  const descriptionMeta = video.isMusic
    ? parseDescriptionMetadata(videoDetails?.shortDescription ?? "")
    : null;
  const title = descriptionMeta?.songTitle || titleMeta?.songTitle || video.title;
  const artist = descriptionMeta?.artist || titleMeta?.fullArtist || videoDetails?.author || "";
  const albumArtist = descriptionMeta?.mainArtist || titleMeta?.mainArtist || undefined;

  return {
    title,
    artist,
    albumArtist: albumArtist !== artist ? albumArtist : undefined,
    album: descriptionMeta?.album
  };
}

async function resolveGenres(video: VideoData) {
  const genres = extractGenresFromKeywords({
    keywords: video.playerResponse?.videoDetails?.keywords ?? [],
    genreSet: video.isMusic ? await fetchYouTubeMusicGenres() : new Set<string>()
  });
  return genres.length > 0 ? genres : undefined;
}

export async function buildVideoMetadata(videoId: string) {
  const cached = videoDataCache.get(videoId);
  if (!cached) {
    return null;
  }

  const videoDetails = cached.playerResponse?.videoDetails;
  const tags = resolveTrackTags(cached);
  const genres = await resolveGenres(cached);
  const musicThumbnailUrl = cached.isMusic
    ? await fetchMusicThumbnailUrl(`${tags.artist} ${tags.title}`.trim())
    : undefined;

  return {
    ...tags,
    genres,
    date: cached.playerResponse?.microformat?.playerMicroformatRenderer?.publishDate,
    thumbnailUrl: musicThumbnailUrl ?? videoDetails?.thumbnail?.thumbnails?.at(-1)?.url,
    lengthSeconds: Number(videoDetails?.lengthSeconds) || undefined,
    isMusic: cached.isMusic
  };
}

const PO_TOKEN_GENERATION_ATTEMPTS = 3;

async function generateAndStorePoToken(videoData: VideoData) {
  const poToken = await generatePoToken(videoData.videoId);
  const { serverAbrStreamingUrl: sabrUrl = "" } = videoData.sabrConfig ?? {};
  setPoTokenCredentials({
    poToken,
    sabrUrl,
    videoId: videoData.videoId
  });
  sabrCredentials.value = {
    url: sabrCredentials.value?.url || sabrUrl,
    poToken
  };
}

// GenerateIT intermittently returns no integrity token; each attempt fetches a fresh
// BotGuard challenge, so retrying recovers the transient that would otherwise dispatch
// SABR unauthenticated and 403.
async function generatePoTokenWithRetries(videoData: VideoData) {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= PO_TOKEN_GENERATION_ATTEMPTS; attempt++) {
    try {
      await generateAndStorePoToken(videoData);
      return null;
    } catch (error) {
      lastError = error;
    }
  }

  return lastError;
}

export async function generatePoTokenIfNeeded(videoData: VideoData) {
  const isCurrentPoTokenPresent = capturedPoToken && capturedPoTokenVideoId === videoData.videoId;
  if (isCurrentPoTokenPresent) {
    return;
  }

  const lastError = await generatePoTokenWithRetries(videoData);
  if (lastError) {
    log.warn("PO token generation failed:", lastError);
  }
}
