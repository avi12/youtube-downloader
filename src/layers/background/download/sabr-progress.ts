import { sumOf } from "@/lib/utils/sum";
import { required } from "@/lib/required";
import { sendProgressUpdate } from "./progress-fetch";
import { computeWeightedProgress } from "./progress-stages";
import { estimateBytesFromBitrate, estimateFormatBytes, parseContentLength } from "./sabr-utils";
import { ProgressType } from "@/types";
import type { AdaptiveFormatItem, Prettify } from "@/types";

type EstimateAgainstAudioParams = Prettify<{
  format: AdaptiveFormatItem;
  audioFormat: AdaptiveFormatItem | null;
}>;
function estimateAgainstAudio({ format, audioFormat }: EstimateAgainstAudioParams) {
  if (!audioFormat) {
    return estimateBytesFromBitrate(format);
  }

  return estimateFormatBytes({
    format,
    referenceFormat: audioFormat
  }) || estimateBytesFromBitrate(format);
}

type CreateProgressAccumulatorParams = Prettify<{
  videoId: string;
  tabId: number;
  captionCount: number;
  videoFormat: AdaptiveFormatItem | null;
  audioFormat: AdaptiveFormatItem | null;
  additionalFormats: AdaptiveFormatItem[];
  onProgress?: () => void;
}>;
export function createProgressAccumulator({
  videoId, tabId, captionCount, videoFormat, audioFormat, additionalFormats, onProgress
}: CreateProgressAccumulatorParams) {
  const hasVideoStage = !!videoFormat;
  const hasAudioStage = !!audioFormat;
  const audioExpectedBytes = audioFormat
    ? (parseContentLength(audioFormat) || estimateBytesFromBitrate(audioFormat))
    : 0;
  const videoExpectedBytes = videoFormat
    ? (parseContentLength(videoFormat) || estimateAgainstAudio({
      format: videoFormat,
      audioFormat
    }))
    : 0;
  const extraExpectedBytesArray = additionalFormats.map(format => parseContentLength(format) || estimateAgainstAudio({
    format,
    audioFormat
  }));
  let videoReceivedBytes = 0;
  let audioReceivedBytes = 0;
  const extraReceivedBytesArray = additionalFormats.map(() => 0);

  function emit() {
    const progress = computeWeightedProgress({
      hasVideoStage,
      videoReceivedBytes,
      videoExpectedBytes,
      hasAudioStage,
      audioReceivedBytes,
      audioExpectedBytes,
      extraReceivedBytesArray,
      extraExpectedBytesArray,
      captionCount
    });
    onProgress?.();
    const extraReceived = sumOf(extraReceivedBytesArray);
    const extraExpected = sumOf(extraExpectedBytesArray);
    const downloadedBytes = videoReceivedBytes + audioReceivedBytes + extraReceived;
    const expectedBytes = videoExpectedBytes + audioExpectedBytes + extraExpected;
    sendProgressUpdate({
      videoId,
      progress,
      progressType: ProgressType.Video,
      tabId,
      downloadedBytes,
      ...(expectedBytes > 0 && {
        totalBytes: expectedBytes
      })
    });
  }

  return {
    onVideoBytes(bytes: number) {
      videoReceivedBytes += bytes;
      emit();
    },
    onAudioBytes(bytes: number) {
      audioReceivedBytes += bytes;
      emit();
    },
    onExtraTrackBytes({ trackIndex, bytes }: {
      trackIndex: number;
      bytes: number;
    }) {
      extraReceivedBytesArray[trackIndex] = required(extraReceivedBytesArray[trackIndex]) + bytes;
      emit();
    }
  };
}
