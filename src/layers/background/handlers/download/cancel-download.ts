import {
  cancelBackgroundDownload,
  clearInFlightDownload,
  dropPendingRetry,
} from "@/layers/background/download/background-downloader";
import { removeFromPopupList } from "@/layers/background/queue/popup-list";
import { signalVideoComplete } from "@/layers/background/queue/sequential-queue";
import { cancelDownloads, getTabIdsForVideo } from "@/layers/background/queue/tab-tracker";
import { addMuxCancelledVideoIds, markVideosCancelled } from "@/layers/background/handlers/pipeline-handlers";
import {
  abortCurrentSequence,
  clearCurrentSequenceTabId,
  getCurrentSequenceTabId,
} from "@/layers/background/handlers/playlist-download-handler";
import { sendRemovedProgress } from "./progress-messages";
import { OffscreenMessageType, sendToOffscreen } from "@/lib/messaging/offscreen-messaging";
import { mutateStorageItem, statusProgressItem } from "@/lib/storage/storage";
import type { Prettify } from "@/types";

type CancelVideoParams = Prettify<{
  videoId: string;
  sequenceTabId: ReturnType<typeof getCurrentSequenceTabId>;
}>;
async function cancelVideo({ videoId, sequenceTabId }: CancelVideoParams) {
  cancelBackgroundDownload(videoId);
  clearInFlightDownload(videoId);
  await dropPendingRetry(videoId);
  signalVideoComplete(videoId);
  const trackedTabIds = getTabIdsForVideo(videoId);
  const isSequenceTabUntouched = sequenceTabId && !trackedTabIds.includes(sequenceTabId);
  const tabIds = isSequenceTabUntouched ? [...trackedTabIds, sequenceTabId] : trackedTabIds;
  for (const tabId of tabIds) {
    await sendRemovedProgress({
      videoId,
      tabId,
      isCancelled: true,
    });
  }
}

export async function cancelVideoDownloads(videoIds: string[]) {
  abortCurrentSequence();
  markVideosCancelled(videoIds);
  addMuxCancelledVideoIds(videoIds);
  sendToOffscreen({
    type: OffscreenMessageType.CancelProcessing,
    data: {
       videoIds 
    },
  });
  await mutateStorageItem({
    item: statusProgressItem,
    mutator(current) {
      for (const videoId of videoIds) {
        delete current[videoId];
      }
    },
  });

  const sequenceTabId = getCurrentSequenceTabId();
  for (const videoId of videoIds) {
    await cancelVideo({
      videoId,
      sequenceTabId,
    });
  }

  clearCurrentSequenceTabId();
  await removeFromPopupList(videoIds);
  await cancelDownloads(videoIds);
}
