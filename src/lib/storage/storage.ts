import { INITIAL_OPTIONS } from "@/lib/youtube/video-helpers";
import type { DownloadProgressEntry, InterruptedDownload, Options, Prettify } from "@/types";

interface StorageItem<T> {
  getValue(): Promise<T>;
  setValue(value: T): Promise<void>;
}

const mutationLocks = new WeakMap<object, Promise<void>>();

export async function mutateStorageItem<T>({ item, mutator }: {
  item: StorageItem<T>;
  mutator: (current: T) => void;
}) {
  const previousLock = mutationLocks.get(item) ?? Promise.resolve();
  async function run() {
    await previousLock;
    const current = await item.getValue();
    mutator(current);
    await item.setValue(current);
  }
  const currentLock = run().catch(() => {});
  mutationLocks.set(item, currentLock);
  await currentLock;
}

export const videoQueueItem = storage.defineItem<{
  videoId: string;
  filenameOutput: string;
}[]>("local:videoQueue", { fallback: [] });

export type VideoQueueItem = Parameters<typeof videoQueueItem.setValue>[0][number];

export const musicListItem = storage.defineItem<string[]>("local:musicList", { fallback: [] });

export const videoOnlyListItem = storage.defineItem<string[]>("local:videoOnlyList", { fallback: [] });

export type VideoDetail = Prettify<{
  filenameOutput: string;
  quality?: string;
  tabId?: number;
  playlistId?: string;
  playlistTitle?: string;
  sourceUrl?: string;
  title?: string;
  channel?: string;
  lengthSeconds?: number;
  thumbnailUrl?: string;
}>;

export const videoDetailsItem = storage.defineItem<Record<string, VideoDetail>>("local:videoDetails", {
  fallback: {}
});

// A playlist ZIP's build state sits beside the videos, under this key prefix
export const ZIP_PROGRESS_KEY_PREFIX = "zip:";

export const statusProgressItem = storage.defineItem<Record<string, DownloadProgressEntry>>(
  "local:statusProgress",
  {
    fallback: {}
  }
);

export const isFFmpegReadyItem = storage.defineItem<boolean>("local:isFFmpegReady", { fallback: false });

export const interruptedDownloadsItem = storage.defineItem<Record<string, InterruptedDownload>>("local:interruptedDownloads", {
  fallback: {}
});

export const optionsItem = storage.defineItem<Options>("local:options", { fallback: INITIAL_OPTIONS });

export const checkedPlaylistVideosItem = storage.defineItem<string[]>(
  "local:ytdl-checked-playlist-videos",
  { fallback: [] }
);

export const updateAvailableVersionItem = storage.defineItem<string | null>("local:ytdlUpdateAvailableVersion", { fallback: null });

const analyticsClientIdItem = storage.defineItem<string | null>("local:ytdlAnalyticsClientId", { fallback: null });

let clientIdPromise: Promise<string> | undefined;

async function resolveClientId() {
  const existing = await analyticsClientIdItem.getValue();
  if (existing) {
    return existing;
  }

  const clientId = crypto.randomUUID();
  await analyticsClientIdItem.setValue(clientId);
  return clientId;
}

export function getOrCreateClientId() {
  clientIdPromise ??= resolveClientId();
  return clientIdPromise;
}

export async function setOption<Key extends keyof Options>({ key, value }: {
  key: Key;
  value: Options[Key];
}) {
  await mutateStorageItem({
    item: optionsItem,
    mutator(current) {
      current[key] = value;
    }
  });
}

export async function clearLocalStorage() {
  const clientId = await getOrCreateClientId();
  await storage.clear("local");
  await analyticsClientIdItem.setValue(clientId);
}
