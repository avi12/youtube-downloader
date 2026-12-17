import type { InnertubeClientContext } from "@/lib/youtube/innertube-client";
import { InnertubeClientName } from "@/lib/youtube/innertube-client";
import { z } from "@/lib/zod";
import { createGuard } from "@/lib/zod-guard";
import type { Prettify } from "@/types";

const INNERTUBE_PLAYER_URL = "https://www.youtube.com/youtubei/v1/player";
const CONTENT_TYPE_JSON = "application/json";

// The IOS app's client gets direct CDN URLs with no signature to decipher, and
// they serve the whole file. ANDROID_VR's URLs stopped serving past the first
// minute of media in late 2026, and it refuses made-for-kids videos.
const DIRECT_CLIENT: InnertubeClientContext = {
  clientName: InnertubeClientName.Ios,
  clientVersion: "20.10.4",
  deviceMake: "Apple",
  deviceModel: "iPhone16,2",
  osName: "iPhone",
  osVersion: "18.3.2.22D82",
  userAgent: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
  hl: "en",
  gl: "US"
};

// Placeholder substituted in MAIN-world by page-sabr-fetch.content.ts so the BG
// never needs to read ytcfg.VISITOR_DATA directly (extension contexts cannot
// reach the page's ytcfg).
const VISITOR_DATA_TOKEN = "__YTDL_VISITOR_DATA__";

const directFormatSchema = z.looseObject({
  itag: z.number(),
  url: z.string().optional(),
  contentLength: z.string().optional(),
  isDrc: z.boolean().optional(),
  audioTrack: z.looseObject({ id: z.string().optional() }).optional()
});

type DirectFormat = z.infer<typeof directFormatSchema>;

const isDirectPlayerResponse = createGuard(
  z.looseObject({
    playabilityStatus: z.looseObject({
      status: z.string().optional(),
      reason: z.string().optional()
    }).optional(),
    streamingData: z.looseObject({
      formats: z.array(directFormatSchema).optional(),
      adaptiveFormats: z.array(directFormatSchema).optional()
    }).optional()
  })
);

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type FetchDirectPlayerResponseParams = Prettify<{
  videoId: string;
  customFetch?: FetchFn;
}>;

// `credentials: "include"` with `visitorData` in the context passes YouTube's
// anti-bot gate. Without `visitorData` the response is
// `LOGIN_REQUIRED: "Sign in to confirm you're not a bot"`.
async function fetchDirectPlayerResponse({ videoId, customFetch }: FetchDirectPlayerResponseParams) {
  const body = {
    context: {
      client: {
        ...DIRECT_CLIENT,
        visitorData: VISITOR_DATA_TOKEN
      }
    },
    videoId,
    contentCheckOk: true,
    racyCheckOk: true
  };
  const performFetch = customFetch ?? fetch;
  const response = await performFetch(INNERTUBE_PLAYER_URL, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": CONTENT_TYPE_JSON
    },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    throw new Error(`${DIRECT_CLIENT.clientName} player API HTTP ${response.status}`);
  }

  const playerResponse: unknown = await response.json();
  if (!isDirectPlayerResponse(playerResponse)) {
    throw new Error(`${DIRECT_CLIENT.clientName} player API returned an unexpected response`);
  }

  return playerResponse;
}

function parseContentLength(value: string | undefined) {
  if (!value) {
    return 0;
  }

  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

type DirectFormatRequest = Prettify<{
  itag: number;
  audioTrackId?: string;
}>;

// One itag can come several times: once per audio language, and again as a
// loudness-normalized (DRC) copy. The requested language wins, then the original loudness.
function findFormat({ formats, wanted }: {
  formats: DirectFormat[];
  wanted: DirectFormatRequest;
}) {
  const sameItag = formats.filter(format => format.itag === wanted.itag);
  const sameTrack = sameItag.filter(format => !wanted.audioTrackId || format.audioTrack?.id === wanted.audioTrackId);
  const candidates = sameTrack.length > 0 ? sameTrack : sameItag;
  const match = candidates.find(format => !format.isDrc) ?? candidates[0];
  return {
    url: match?.url ?? null,
    contentLength: parseContentLength(match?.contentLength)
  };
}

type ResolveDirectUrlsParams = Prettify<{
  videoId: string;
  video?: DirectFormatRequest;
  audio?: DirectFormatRequest;
  extraAudio?: DirectFormatRequest[];
  customFetch?: FetchFn;
}>;

export async function resolveDirectUrls({ videoId, video, audio, extraAudio, customFetch }: ResolveDirectUrlsParams) {
  const response = await fetchDirectPlayerResponse({
    videoId,
    customFetch
  });
  const isPlayable = response.playabilityStatus?.status === "OK";
  if (!isPlayable) {
    throw new Error(`${DIRECT_CLIENT.clientName} player not playable: ${response.playabilityStatus?.status} ${response.playabilityStatus?.reason ?? ""}`);
  }

  const formats = [
    ...response.streamingData?.adaptiveFormats ?? [],
    ...response.streamingData?.formats ?? []
  ];
  const noFormat = {
    url: null,
    contentLength: 0
  };
  return {
    video: video ? findFormat({
      formats,
      wanted: video
    }) : noFormat,
    audio: audio ? findFormat({
      formats,
      wanted: audio
    }) : noFormat,
    extraAudio: (extraAudio ?? []).map(wanted => findFormat({
      formats,
      wanted
    }))
  };
}
