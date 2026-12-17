import { removeFromPopupList } from "@/layers/background/queue/popup-list";
import { signalVideoComplete } from "@/layers/background/queue/sequential-queue";
import { signalFFmpegFailed, signalFFmpegReady } from "./processor";
import { MessageType, onMessage } from "@/lib/messaging/messaging";
import { isFFmpegReadyItem, mutateStorageItem, statusProgressItem, ZIP_PROGRESS_KEY_PREFIX } from "@/lib/storage/storage";
import { updateStatusProgress } from "./pipeline-state";
import { ProgressType } from "@/types";

export function registerPipelineQueueHandlers() {
  onMessage(MessageType.PipelineQueueRemove, async ({ data }) => {
    const { videoId } = data;
    await Promise.all([
      mutateStorageItem({
        item: statusProgressItem,
        mutator(current) {
          const isCompletedEntry = current[videoId]?.isDone;
          if (isCompletedEntry) {
            return;
          }

          delete current[videoId];
        }
      }),
      removeFromPopupList(videoId)
    ]);
    signalVideoComplete(videoId);
  });

  onMessage(MessageType.PipelineFFmpegReady, () => {
    isFFmpegReadyItem.setValue(true).catch(() => {});
    signalFFmpegReady();
  });

  onMessage(MessageType.PipelineFFmpegFailed, ({ data }) => {
    signalFFmpegFailed(data.message);
  });

  onMessage(MessageType.PipelineZipProgress, async ({ data }) => {
    const { playlistId, isDone, isFailed, tabId } = data;
    const zipKey = `${ZIP_PROGRESS_KEY_PREFIX}${playlistId}`;
    const progress = isDone ? 1 : 0;
    await updateStatusProgress({
      mutate(current) {
        current[zipKey] = {
          isDownloading: !isDone && !isFailed,
          isDone,
          isFailed,
          progress,
          progressType: ProgressType.Zip
        };
      },
      progressUpdate: {
        videoId: zipKey,
        progress,
        progressType: ProgressType.Zip
      },
      tabId
    });
  });
}
