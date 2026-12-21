import { cancelMuxJobs } from "./ffmpeg-instance";
import { MUX_JOB_CANCELLED_ERROR } from "./mux-queue";
import { processSingleMedia } from "./process-single-media";
import { processVideoAudio } from "./process-video-audio";
import { MessageType, sendMessage } from "@/lib/messaging/messaging";
import { createLogger, LogScope } from "@/lib/utils/logger";
import { DownloadType } from "@/types";
import type { Prettify, ProcessStreamData, VideoTabParams } from "@/types";

const log = createLogger(LogScope.Ffmpeg);

type ActiveJob = VideoTabParams;

const activeJobs = new Map<string, ActiveJob>();

async function reportRemoval({ videoId, tabId }: VideoTabParams) {
  await sendMessage(MessageType.PipelineRemoval, {
    videoId,
    tabId
  });
}

type RemoveFromStorageQueueParams = Prettify<{
  videoId: string;
  type: DownloadType;
}>;
async function removeFromStorageQueue({ videoId, type }: RemoveFromStorageQueueParams) {
  await sendMessage(MessageType.PipelineQueueRemove, {
    videoId,
    type
  });
}

async function processItem(item: ProcessStreamData) {
  const { videoId, tabId, type, filenameOutput, sourceUrl } = item;
  activeJobs.set(videoId, {
    videoId,
    tabId
  });

  await sendMessage(MessageType.PipelineStart, {
    videoId,
    type,
    filenameOutput,
    tabId,
    sourceUrl
  });

  function isCancelled() {
    return !activeJobs.has(videoId);
  }

  try {
    // Video-only goes through the muxer too: its stream sits in an OPFS file, and remuxing
    // puts it in the container the user picked
    const isMuxed = type === DownloadType.VideoAndAudio || type === DownloadType.Video;
    if (isMuxed) {
      await processVideoAudio({
        item,
        isCancelled
      });
    } else {
      await processSingleMedia({
        item,
        isCancelled
      });
    }
  } catch (error) {
    const isErrorInstance = error instanceof Error;
    const isMuxCancellation = isErrorInstance && error.message === MUX_JOB_CANCELLED_ERROR;
    if (isMuxCancellation) {
      return;
    }

    log.error("Processing failed:", videoId, error);
    await reportRemoval({
      videoId,
      tabId
    });
  } finally {
    activeJobs.delete(videoId);
    await removeFromStorageQueue({
      videoId,
      type
    });
  }
}

export function enqueueStreamData(data: ProcessStreamData) {
  const isAlreadyActive = activeJobs.has(data.videoId);
  if (isAlreadyActive) {
    return;
  }

  processItem(data).catch(() => {});
}

export async function cancelDownloadsByIds(videoIds: string[]) {
  cancelMuxJobs(videoIds);
  await Promise.all(
    videoIds.map(async videoId => {
      const activeJob = activeJobs.get(videoId);
      const isJobMissing = !activeJob;
      if (isJobMissing) {
        return;
      }

      activeJobs.delete(videoId);
      await reportRemoval({
        videoId,
        tabId: activeJob.tabId
      });
    })
  );
}
