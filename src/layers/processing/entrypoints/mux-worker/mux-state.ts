import { required } from "@/lib/required";
import { WorkerMessageType } from "@/lib/download-pipeline/mux-worker-types";
import { createWorkerPortReceiver } from "@/lib/download-pipeline/worker-port-receiver";
import type { WorkerPortReceiver } from "@/lib/download-pipeline/worker-port-receiver";
import { ProgressType } from "@/types";
import type { Prettify } from "@/types";
import type { FFmpegCoreModule } from "@ffmpeg/types";
import { SECONDS_PER_HOUR, SECONDS_PER_MINUTE } from "@/lib/utils/time-units";

const MAX_PROGRESS_BEFORE_DONE = 0.99;

export type FFmpegFactory = (options: { wasmBinary: ArrayBuffer }) => Promise<FFmpegCoreModule>;

type MuxState = Prettify<{
  ffmpeg: FFmpegCoreModule | null;
  portReceiver: WorkerPortReceiver | null;
  progressOffset: number;
  progressScale: number;
  currentVideoId: string;
  currentTabId: number;
}>;

export const state: MuxState = {
  ffmpeg: null,
  portReceiver: null,
  progressOffset: 0,
  progressScale: 1,
  currentVideoId: "",
  currentTabId: 0
};

export function initFfmpeg(instance: FFmpegCoreModule) {
  state.ffmpeg = instance;
}

export function initPortReceiver(port: MessagePort) {
  state.portReceiver = createWorkerPortReceiver(port);
}

export function tryUnlink(filename: string) {
  try {
    required(state.ffmpeg).FS.unlink(filename);
  } catch { /* no-op */ }
}

export function tryUnmount(path: string) {
  try {
    required(state.ffmpeg).FS.unmount(path);
  } catch { /* no-op */ }
}

export function tryRmdir(path: string) {
  try {
    required(state.ffmpeg).FS.rmdir(path);
  } catch { /* no-op */ }
}

// Re-sent this often while FFmpeg logs, so the host can tell a long run from a hung one
const PROGRESS_HEARTBEAT_MS = 5_000;
let lastProgressSentAt = 0;

function reportFFmpegProgress(value: number) {
  lastProgressSentAt = Date.now();
  state.portReceiver?.send(WorkerMessageType.Progress, {
    videoId: state.currentVideoId,
    progress: Math.max(0, Math.min(value, MAX_PROGRESS_BEFORE_DONE)),
    progressType: ProgressType.FFmpeg,
    tabId: state.currentTabId
  });
}

// @ffmpeg/core's setProgress callback does not fire in this build, so mux
// progress is derived from the stderr the logger does emit: `Duration:` gives
// the pass length and `time=` the position within it.
const PROGRESS_REPORT_DELTA = 0.01;
let muxDurationSec = 0;
let lastReportedProgress = -1;

function parseTimecodeSeconds(timecode: string) {
  const [hours, minutes, seconds] = timecode.split(":");
  return Number(hours) * SECONDS_PER_HOUR + Number(minutes) * SECONDS_PER_MINUTE + Number(seconds);
}

function updateMuxDuration(message: string) {
  if (message.includes("Input #0")) {
    muxDurationSec = 0;
    lastReportedProgress = -1;
    return true;
  }

  const durationTimecode = message.match(/Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/)?.[1];
  if (durationTimecode) {
    muxDurationSec = Math.max(muxDurationSec, parseTimecodeSeconds(durationTimecode));
    return true;
  }

  return false;
}

function reportLogProgress(timeTimecode: string) {
  if (muxDurationSec <= 0) {
    return;
  }

  const passProgress = Math.min(parseTimecodeSeconds(timeTimecode) / muxDurationSec, 1);
  const value = state.progressOffset + passProgress * state.progressScale;
  if (value - lastReportedProgress < PROGRESS_REPORT_DELTA) {
    return;
  }

  lastReportedProgress = value;
  reportFFmpegProgress(value);
}

function trackProgressValue(message: string) {
  if (updateMuxDuration(message)) {
    return;
  }

  const timeTimecode = message.match(/\btime=\s*(\d+:\d+:\d+(?:\.\d+)?)/)?.[1];
  if (timeTimecode) {
    reportLogProgress(timeTimecode);
  }
}

export function trackFFmpegProgressFromLog(message: string) {
  trackProgressValue(message);

  const isHeartbeatDue = Date.now() - lastProgressSentAt >= PROGRESS_HEARTBEAT_MS;
  if (isHeartbeatDue) {
    reportFFmpegProgress(Math.max(lastReportedProgress, state.progressOffset));
  }
}

export function postResult(data: Uint8Array | null) {
  if (!data) {
    required(state.portReceiver).send(WorkerMessageType.Result, { data: null });
    return;
  }

  if (!(data.buffer instanceof ArrayBuffer)) {
    required(state.portReceiver).send(WorkerMessageType.Error, { message: "Unexpected SharedArrayBuffer in result" });
    return;
  }

  const buffer: ArrayBuffer = data.buffer;
  const isZeroOffset = data.byteOffset === 0;
  const isExactSize = data.byteLength === buffer.byteLength;
  const isExact = isZeroOffset && isExactSize;
  const exact: ArrayBuffer = isExact ? buffer : buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  required(state.portReceiver).send(WorkerMessageType.Result, { data: exact }, [exact]);
}

export function postFileResult(file: File) {
  required(state.portReceiver).send(WorkerMessageType.ResultFile, { data: file });
}

export function postError(message: string) {
  required(state.portReceiver).send(WorkerMessageType.Error, { message });
}
