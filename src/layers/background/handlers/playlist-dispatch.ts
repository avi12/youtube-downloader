import { handleTerminalFailure, reportDownloadFailed } from "@/layers/background/download/background-downloader";
import { awaitVideoComplete, VideoOutcome } from "@/layers/background/queue/sequential-queue";
import { MessageType, sendMessage, sendMessageToTab } from "@/lib/messaging/messaging";
import { createLogger, LogScope } from "@/lib/utils/logger";
import type { DownloadRequest, Prettify } from "@/types";

const log = createLogger(LogScope.Background);

type DispatchItemParams = Prettify<{
  item: DownloadRequest;
  tabId: number;
}>;

// Resolves to null when the video stops making progress
function awaitOutcomeOrStall(videoId: string) {
  return awaitVideoComplete({ videoId }).catch((error: unknown) => {
    log.warn("Playlist item stalled:", videoId, error);
    return null;
  });
}

// The dispatcher is the one place that holds every item, whichever route downloads it (the page,
// the background or a hidden frame), so it alone tells the ZIP that a video won't arrive.
// The processor zips what finished once every video is accounted for
function reportPlaylistBundleFailure({ item, tabId }: DispatchItemParams) {
  if (!item.playlistId) {
    return;
  }

  sendMessage(MessageType.PlaylistBundleFailure, {
    videoId: item.videoId,
    tabId,
    playlistId: item.playlistId,
    playlistTitle: item.playlistTitle,
    playlistTotalCount: item.playlistTotalCount,
    sourceUrl: item.sourceUrl
  }).catch(() => {});
}

// Listens before triggering, so an outcome reported straight away is never missed. A stalled video
// goes through the failure funnel, which either retries it or fails it, and is awaited again
async function dispatchItem({ item, tabId }: DispatchItemParams) {
  const { videoId } = item;
  const firstOutcome = awaitOutcomeOrStall(videoId);
  try {
    await sendMessageToTab({
      type: MessageType.ExecuteDownloadItem,
      data: item,
      tabId
    });
    await sendMessageToTab({
      type: MessageType.StartKeepalive,
      data: {
        videoId
      },
      tabId
    });
  } catch (error) {
    log.error("ExecuteDownloadItem failed:", videoId, error);
    await reportDownloadFailed({
      videoId,
      tabId
    });
  }

  let outcome = await firstOutcome;
  while (!outcome) {
    const nextOutcome = awaitOutcomeOrStall(videoId);
    await handleTerminalFailure({
      videoId,
      tabId
    });
    outcome = await nextOutcome;
  }

  if (outcome === VideoOutcome.Failed) {
    reportPlaylistBundleFailure({
      item,
      tabId
    });
  }
}

type DispatchParams = Prettify<{
  items: DownloadRequest[];
  tabId: number;
  signal: AbortSignal;
}>;
export async function dispatchSequentially({ items, tabId, signal }: DispatchParams) {
  for (const item of items) {
    if (signal.aborted) {
      break;
    }

    await dispatchItem({
      item,
      tabId
    });
  }
}

// Every video gets its download signal at once; each runs on its own and finishes on its own
export async function dispatchParallel({ items, tabId, signal }: DispatchParams) {
  await Promise.all(
    items.map(async item => {
      if (signal.aborted) {
        return;
      }

      await dispatchItem({
        item,
        tabId
      });
    })
  );
}
