import { MessageType, onMessage, sendMessageToTab } from "@/lib/messaging/messaging";
import type { ProgressUpdate } from "@/lib/messaging/messaging";
import { mutateStorageItem, statusProgressItem } from "@/lib/storage/storage";
import { touchVideoActivity, VideoPhase } from "@/layers/background/queue/sequential-queue";
import { getTabIdsForVideo } from "@/layers/background/queue/tab-tracker";
import { isVideoCancelled } from "@/layers/background/handlers/pipeline-state";
import { ProgressType } from "@/types";
import type { Prettify, VideoTabParams } from "@/types";

type SendRemovedProgressParams = Prettify<
  VideoTabParams & {
    isCancelled?: boolean;
  }
>;
export async function sendRemovedProgress({
  videoId,
  tabId,
  isCancelled,
}: SendRemovedProgressParams) {
  await sendMessageToTab({
    type: MessageType.UpdateDownloadProgress,
    data: {
      videoId,
      progress: 0,
      progressType: ProgressType.Video,
      isRemoved: true,
      ...(isCancelled && {
         isCancelled 
      }),
    },
    tabId,
  });
}

function buildForwardedStatus(progressData: ProgressUpdate) {
  const isComplete =
    progressData.progress >= 1 && progressData.progressType === ProgressType.FFmpeg;
  const { downloadedBytes, totalBytes, bytesPerSecond } = progressData;
  return {
    isDownloading: !isComplete,
    isDone: isComplete,
    progress: progressData.progress,
    progressType: progressData.progressType,
    ...(downloadedBytes !== undefined && {
       downloadedBytes 
    }),
    ...(totalBytes !== undefined && {
       totalBytes 
    }),
    ...(bytesPerSecond !== undefined && {
       bytesPerSecond 
    }),
  };
}

export function registerProgressHandlers() {
  onMessage(MessageType.ForwardProgressUpdate, async ({ data }) => {
    touchVideoActivity({
      videoId: data.videoId,
      phase: data.progressType === ProgressType.FFmpeg ? VideoPhase.Processing : VideoPhase.Capture,
    });
    const { tabId, ...progressData } = data;
    if (isVideoCancelled(progressData.videoId)) {
      return;
    }

    await mutateStorageItem({
      item: statusProgressItem,
      mutator(current) {
        current[progressData.videoId] = buildForwardedStatus(progressData);
      },
    });
    await sendMessageToTab({
      type: MessageType.UpdateDownloadProgress,
      data: progressData,
      tabId,
    });
  });

  onMessage(MessageType.ReportPageProgress, async ({ data, sender }) => {
    const { videoId, progress, progressType } = data;
    touchVideoActivity({
      videoId,
      phase: VideoPhase.Capture,
    });

    if (isVideoCancelled(videoId)) {
      return;
    }

    const tabId = sender.tab?.id ?? getTabIdsForVideo(videoId)[0] ?? -1;
    await mutateStorageItem({
      item: statusProgressItem,
      mutator(current) {
        current[videoId] = {
          isDownloading: true,
          isDone: false,
          progress,
          progressType,
        };
      },
    });
    await sendMessageToTab({
      type: MessageType.UpdateDownloadProgress,
      data: {
        videoId,
        progress,
        progressType,
      },
      tabId,
    });
  });
}
