import { musicSearchResponseSchema } from "./music-search-types";
import { z } from "@/lib/zod";
import { createElementGuard } from "@/lib/dom-guards";
import { bytesSchema, createGuard, tolerated } from "@/lib/zod-guard";
import { DownloadType } from "@/types";
import { buttonViewModelDataSchema } from "@/types/youtube-button-enums";
import { downloadRequestSchema, videoDataSchema } from "@/types/domain-types";
import { playerResponseSchema } from "@/types/youtube-player-response";

export const isDownloadType = createGuard(z.enum(DownloadType));

export const playerCaptionTrackDataSchema = z.looseObject({
  languageCode: z.string(),
  vss_id: z.string(),
  displayName: z.string().optional()
});

// The player's internal context: a bag of module objects, each checked on its own as it's read
export const isCaptionBusContext = createGuard(
  z.looseObject({
    state: z.looseObject({}).optional()
  })
);

export const captionEventBusSchema = z.looseObject({
  subscribe: z.function({
    input: [
      z.string(),
      z.function({
        input: [z.json().optional()],
        output: z.void()
      })
    ],
    output: z.void()
  })
});

const signalFunctionSchema = z.function({
  input: [bytesSchema],
  output: z.promise(
    z.function({
      input: [bytesSchema],
      output: z.promise(bytesSchema)
    })
  )
});

export type SignalFunction = z.infer<typeof signalFunctionSchema>;

const botGuardCallbackSchema = z.function({
  input: [],
  output: z.void()
});

const botGuardSnapshotSchema = z.function({
  input: [z.tuple([z.undefined(), z.undefined(), z.array(signalFunctionSchema), z.undefined()])],
  output: z.string().nullable()
});

/** @see https://github.com/LuanRT/BgUtils/blob/main/src/core/botGuardClient.ts */
export const botGuardVmEntrySchema = z.looseObject({
  a: z.function({
    input: [
      z.string(),
      botGuardCallbackSchema,
      z.boolean(),
      z.undefined(),
      botGuardCallbackSchema,
      z.tuple([z.array(z.never()), z.array(z.never())])
    ],
    output: z.tuple([botGuardSnapshotSchema.optional()]).nullish()
  })
});

export const botGuardInterpreterUrlSchema = z.union([
  z.string(),
  z.looseObject({
    privateDoNotAccessOrElseTrustedResourceUrlWrappedValue: z.string()
  })
]);

export type BotGuardInterpreterUrl = z.infer<typeof botGuardInterpreterUrlSchema>;

export const isTrackDescriptor = createGuard(
  z.looseObject({
    id: z.string()
  })
);

// A playlist row is either a video or the token for the next page
const playlistEntrySchema = z.looseObject({
  playlistVideoRenderer: z.looseObject({
    videoId: z.string().optional()
  }).optional(),
  continuationItemRenderer: z.looseObject({
    continuationEndpoint: z.looseObject({
      continuationCommand: z.looseObject({
        token: z.string().optional()
      }).optional()
    }).optional()
  }).optional()
});

export type PlaylistEntry = z.infer<typeof playlistEntrySchema>;

const lockupRendererSchema = z.looseObject({
  contentId: z.string().optional()
});

const videoRendererSchema = z.looseObject({
  videoId: z.string().optional()
});

const lockupCardDataSchema = z.looseObject({
  contentId: z.string().optional(),
  lockupRenderer: lockupRendererSchema.optional(),
  videoRenderer: videoRendererSchema.optional()
});

const continuationItemListSchema = z.looseObject({
  continuationItems: z.array(playlistEntrySchema).optional()
});

const appendContinuationActionSchema = z.looseObject({
  appendContinuationItemsAction: continuationItemListSchema.optional()
});

export const browseContinuationResponseSchema = z.looseObject({
  onResponseReceivedActions: z.array(appendContinuationActionSchema).optional()
});

const playlistVideoListRendererSchema = z.looseObject({
  contents: z.array(playlistEntrySchema).optional()
});

const itemSectionContentSchema = z.looseObject({
  playlistVideoListRenderer: playlistVideoListRendererSchema.optional()
});

const itemSectionRendererSchema = z.looseObject({
  contents: z.array(itemSectionContentSchema).optional()
});

const sectionContentSchema = z.looseObject({
  itemSectionRenderer: itemSectionRendererSchema.optional()
});

const sectionListRendererSchema = z.looseObject({
  contents: z.array(sectionContentSchema).optional()
});

const tabContentSchema = z.looseObject({
  sectionListRenderer: sectionListRendererSchema.optional()
});

const tabRendererSchema = z.looseObject({
  content: tabContentSchema.optional()
});

const tabEntrySchema = z.looseObject({
  tabRenderer: tabRendererSchema.optional()
});

const playlistTwoColumnSchema = z.looseObject({
  twoColumnBrowseResultsRenderer: z.looseObject({
    tabs: z.array(tabEntrySchema).optional()
  }).optional()
});

const playlistHeaderRendererSchema = z.looseObject({
  title: z.looseObject({
    simpleText: z.string().optional()
  }).optional(),
  ownerText: z.looseObject({
    runs: z.array(
      z.looseObject({
        text: z.string().optional()
      })
    ).optional()
  }).optional()
});

const playlistMetadataRendererSchema = z.looseObject({
  title: z.string().optional()
});

export const ytInitialDataPlaylistSchema = z.looseObject({
  contents: playlistTwoColumnSchema.optional(),
  header: z.looseObject({
    playlistHeaderRenderer: playlistHeaderRendererSchema.optional()
  }).optional(),
  metadata: z.looseObject({
    playlistMetadataRenderer: playlistMetadataRendererSchema.optional()
  }).optional()
});

export const isPlayerResponse = createGuard(playerResponseSchema);

export const isVideoData = createGuard(videoDataSchema);

export const isDownloadRequest = createGuard(downloadRequestSchema);

export const isMusicSearchResponse = createGuard(musicSearchResponseSchema);

export const tpYtPaperInputSchema = z.looseObject({
  updateStyles: z.function({
    input: [z.record(z.string(), z.string())],
    output: z.void()
  }),
  label: z.string(),
  value: z.string()
});

export const isTpYtPaperInputElement = createGuard(tpYtPaperInputSchema);

const YT_BUTTON_VIEW_MODEL_TAG = "YT-BUTTON-VIEW-MODEL";

// The extension writes `data`; a value YouTube shaped differently is let through rather than rejecting the element
export const ytButtonViewModelSchema = z.looseObject({
  tagName: z.literal(YT_BUTTON_VIEW_MODEL_TAG),
  data: tolerated(buttonViewModelDataSchema)
});

export const isYtButtonViewModelElement = createElementGuard(ytButtonViewModelSchema);

const iconNamedElementSchema = z.looseObject({
  data: z.looseObject({ iconName: z.string() })
});

const isIconNamedElement = createGuard(iconNamedElementSchema);

export function readElementIconName(value: unknown) {
  return isIconNamedElement(value) ? value.data.iconName : undefined;
}

const ytLockupViewModelElementSchema = z.looseObject({
  data: lockupCardDataSchema
});

export const isYtLockupViewModelElement = createElementGuard(ytLockupViewModelElementSchema);

export type YtInitialDataPlaylist = z.infer<typeof ytInitialDataPlaylistSchema>;
export type BrowseContinuationResponse = z.infer<typeof browseContinuationResponseSchema>;
