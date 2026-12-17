import { triggerDownload } from "./blob-download";
import { required } from "@/lib/required";
import { MessageType, sendMessage } from "@/lib/messaging/messaging";
import { getCompatibleFilename } from "@/lib/utils/containers";
import { createLogger, LogScope } from "@/lib/utils/logger";
import type { Prettify, ProcessStreamData } from "@/types";
import { zip } from "fflate";
import type { AsyncZippable } from "fflate";

const log = createLogger(LogScope.Ffmpeg);

const DEFAULT_PLAYLIST_TITLE = "Playlist";
const DEFAULT_PLAYLIST_TOTAL_COUNT = 1;

export type PlaylistBundleItem = Prettify<Pick<ProcessStreamData,
  "videoId" | "tabId" | "playlistId" | "playlistTitle" | "playlistTotalCount" | "sourceUrl"
>>;

type BundleFile = Prettify<{
  filename: string;
  data: Uint8Array;
}>;

type PlaylistBundle = Prettify<{
  playlistTitle: string;
  totalCount: number;
  // Keyed by video ID; null marks a video that failed, so a retry that succeeds replaces it
  entries: Map<string, BundleFile | null>;
  tabId: number;
  sourceUrl?: string;
}>;

const playlistBundles = new Map<string, PlaylistBundle>();

function zipToBuffer(entries: AsyncZippable) {
  return new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, (error, data) => {
      if (error) {
        reject(error);
      } else {
        resolve(data);
      }
    });
  });
}

// A bundle of another size is left over from an earlier run of the same playlist
function resolveBundle({ playlistId, item }: {
  playlistId: string;
  item: PlaylistBundleItem;
}) {
  const totalCount = item.playlistTotalCount ?? DEFAULT_PLAYLIST_TOTAL_COUNT;
  const existingBundle = playlistBundles.get(playlistId);
  if (existingBundle?.totalCount === totalCount) {
    return existingBundle;
  }

  const bundle: PlaylistBundle = {
    playlistTitle: item.playlistTitle ?? DEFAULT_PLAYLIST_TITLE,
    totalCount,
    entries: new Map(),
    tabId: item.tabId,
    sourceUrl: item.sourceUrl
  };
  playlistBundles.set(playlistId, bundle);
  return bundle;
}

async function downloadBundle({ playlistId, bundle }: {
  playlistId: string;
  bundle: PlaylistBundle;
}) {
  const files = [...bundle.entries.values()].filter(file => file !== null);
  if (files.length === 0) {
    return;
  }

  const zipEntries: AsyncZippable = {};
  for (const { filename, data } of files) {
    zipEntries[filename] = [data, { level: 0 }];
  }

  await triggerDownload({
    data: await zipToBuffer(zipEntries),
    filenameOutput: getCompatibleFilename(`${bundle.playlistTitle}.zip`),
    recentContext: {
      videoId: playlistId,
      title: bundle.playlistTitle,
      channel: `${files.length} files`,
      tabId: bundle.tabId,
      sourceUrl: bundle.sourceUrl
    }
  });
}

// Zips what arrived once every video has either arrived or failed, so one failure doesn't lose the rest
async function finalizeIfSettled({ playlistId, bundle }: {
  playlistId: string;
  bundle: PlaylistBundle;
}) {
  if (bundle.entries.size < bundle.totalCount) {
    return;
  }

  playlistBundles.delete(playlistId);
  await sendMessage(MessageType.PipelineZipProgress, {
    playlistId,
    isDone: false,
    isFailed: false,
    tabId: bundle.tabId
  });

  const isFailed = await downloadBundle({
    playlistId,
    bundle
  }).then(() => false, (error: unknown) => {
    log.error("Saving the ZIP failed:", playlistId, error);
    return true;
  });
  await sendMessage(MessageType.PipelineZipProgress, {
    playlistId,
    isDone: !isFailed,
    isFailed,
    tabId: bundle.tabId
  });
}

export async function addToPlaylistBundle({ item, filename, data }: {
  item: PlaylistBundleItem;
  filename: string;
  data: Uint8Array;
}) {
  const playlistId = required(item.playlistId);
  const bundle = resolveBundle({
    playlistId,
    item
  });
  bundle.entries.set(item.videoId, {
    filename,
    data
  });
  await finalizeIfSettled({
    playlistId,
    bundle
  });
}

export async function recordPlaylistBundleFailure(item: PlaylistBundleItem) {
  const playlistId = required(item.playlistId);
  const bundle = resolveBundle({
    playlistId,
    item
  });
  const isAlreadyBundled = Boolean(bundle.entries.get(item.videoId));
  if (isAlreadyBundled) {
    return;
  }

  bundle.entries.set(item.videoId, null);
  await finalizeIfSettled({
    playlistId,
    bundle
  });
}
