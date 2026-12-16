import { handleTerminalFailure, reportDownloadFailed } from "@/layers/background/download/background-downloader";
import { awaitVideoComplete } from "@/layers/background/queue/sequential-queue";
import { MessageType, sendMessageToTab } from "@/lib/messaging/messaging";
import { createLogger, LogScope } from "@/lib/utils/logger";
import type { DownloadRequest, Prettify } from "@/types";

const log = createLogger(LogScope.Background);

// A video that stops making progress fails on its own, so the rest of the playlist carries on
async function awaitItemOutcome({ item, tabId }: {
  item: DownloadRequest;
  tabId: number;
}) {
  try {
    await awaitVideoComplete({ videoId: item.videoId });
  } catch (error) {
    log.warn("Playlist item stalled:", item.videoId, error);
    await handleTerminalFailure({
      videoId: item.videoId,
      tabId,
      request: item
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

    let isTriggered = false;
    try {
      await sendMessageToTab({
         type: MessageType.ExecuteDownloadItem,
         data: item,
         tabId 
      });
      await sendMessageToTab({
         type: MessageType.StartKeepalive,
         data: {
         videoId: item.videoId 
      },
         tabId 
      });
      isTriggered = true;
    } catch (error) {
      log.error("ExecuteDownloadItem failed:", item.videoId, error);
      await reportDownloadFailed({
        videoId: item.videoId,
        tabId
      });
    }

    if (isTriggered) {
      await awaitItemOutcome({
        item,
        tabId
      });
    }
  }
}

// Every video gets its download signal at once; each runs on its own and finishes on its own
export async function dispatchParallel({ items, tabId, signal }: DispatchParams) {
  await Promise.all(
    items.map(async item => {
      if (signal.aborted) {
        return;
      }

      try {
        await sendMessageToTab({
          type: MessageType.ExecuteDownloadItem,
          data: item,
          tabId
        });
        await sendMessageToTab({
          type: MessageType.StartKeepalive,
          data: {
            videoId: item.videoId
          },
          tabId
        });
      } catch (error) {
        log.error("ExecuteDownloadItem failed:", item.videoId, error);
        await reportDownloadFailed({
          videoId: item.videoId,
          tabId
        });
        return;
      }

      await awaitItemOutcome({
        item,
        tabId
      });
    })
  );
}
