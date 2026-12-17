import { type captionEventBusSchema, playerCaptionTrackDataSchema } from "./schemas";
import { z } from "@/lib/zod";
import type { Prettify } from "@/types";
import { playerResponseSchema } from "@/types/youtube-player-response";

const playerActionSchema = z.function({
  input: [],
  output: z.void()
});

/** `getOption("captions", "track")`: the active caption track, or an empty object when captions are off */
export const playerGetOptionSchema = z.function({
  input: [z.string(), z.string()],
  output: playerCaptionTrackDataSchema.partial().optional()
});

/** The `#movie_player` element's API, as far as the extension calls it. Every method is optional: an embed or a player still loading lacks some */
export const moviePlayerSchema = z.looseObject({
  playVideo: playerActionSchema.optional(),
  pauseVideo: playerActionSchema.optional(),
  stopVideo: playerActionSchema.optional(),
  mute: playerActionSchema.optional(),
  getPlayerResponse: z.function({
    input: [],
    output: playerResponseSchema.optional()
  }).optional(),
  getOption: playerGetOptionSchema.optional(),
  isSubtitlesOn: z.function({
    input: [],
    output: z.boolean()
  }).optional(),
  // Keys are minified; one value is the track descriptor, found by its shape
  getAudioTrack: z.function({
    input: [],
    output: z.looseObject({}).nullable()
  }).optional(),
  /** Set by the extension so the audio-track bus is subscribed once */
  __ytdlAudioWatched: z.boolean().optional(),
  /** Set by the extension so the captions bus is subscribed once */
  __ytdlCaptionWatched: z.boolean().optional()
});

export type MoviePlayerElement = HTMLElement & z.infer<typeof moviePlayerSchema>;

export type PlayerCaptionTrackData = Prettify<z.infer<typeof playerCaptionTrackDataSchema>>;

export type CaptionEventBus = z.infer<typeof captionEventBusSchema>;

export const ACTIVE_CAPTION_ATTR = "data-ytdl-caption";
export const ACTIVE_AUDIO_ATTR = "data-ytdl-audio";
