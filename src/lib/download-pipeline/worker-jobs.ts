import { required } from "@/lib/required";
import { enqueueMuxJob } from "./mux-queue";
import type { EmbedMetadataJob, MuxVideoAudioJob, TranscodeAudioJob, TranscodeFileJob } from "./mux-worker-types";
import { WorkerMessageType } from "./mux-worker-types";
import type { HostWorkerPort } from "./worker-port-host";
import type { ResponseHandlerMap } from "./worker-port-types";
import { MessageType, sendMessage } from "@/lib/messaging/messaging";
import { createStallChecker } from "@/lib/utils/stream-stall";
import type { Prettify } from "@/types";

// The worker reports progress every few seconds while FFmpeg runs, so this much silence means it hung
const WORKER_STALL_TIMEOUT_MS = 120_000;
const WORKER_STALLED_ERROR = "The FFmpeg worker stopped responding";

type WorkerConnection = Prettify<{
  port: Promise<HostWorkerPort>;
  onStall: () => void;
}>;

let connection: WorkerConnection | null = null;
let pendingJobReject: ((error: Error) => void) | null = null;

export function setWorkerConnection(nextConnection: WorkerConnection) {
  connection = nextConnection;
}

export function getPendingJobReject() {
  return pendingJobReject;
}

type JobOutcome<T> = Prettify<{
  finish: (value: T) => void;
  fail: (error: Error) => void;
}>;

type ResultHandlers = Pick<ResponseHandlerMap, typeof WorkerMessageType.Result | typeof WorkerMessageType.ResultFile>;

type RunWorkerJobParams<T> = Prettify<{
  send: (port: HostWorkerPort) => void;
  buildResultHandlers: (outcome: JobOutcome<T>) => ResultHandlers;
}>;
async function runWorkerJob<T>({ send, buildResultHandlers }: RunWorkerJobParams<T>) {
  const activeConnection = connection;
  if (!activeConnection) {
    throw new Error("Mux worker not initialized");
  }

  const port = await activeConnection.port;
  return new Promise<T>((resolve, reject) => {
    const stall = createStallChecker({
      timeoutMs: WORKER_STALL_TIMEOUT_MS,
      onStall() {
        fail(new Error(WORKER_STALLED_ERROR));
        activeConnection.onStall();
      }
    });

    function settle() {
      stall.clear();
      pendingJobReject = null;
    }

    function finish(value: T) {
      settle();
      resolve(value);
    }

    function fail(error: Error) {
      settle();
      reject(error);
    }

    pendingJobReject = fail;

    port.onMessage({
      ...buildResultHandlers({
        finish,
        fail
      }),
      [WorkerMessageType.Error]({ message }) {
        fail(new Error(message));
      },
      [WorkerMessageType.Progress]({ videoId, progress, progressType, tabId }) {
        stall.touch();
        sendMessage(MessageType.PipelineProgress, {
          videoId,
          progress,
          progressType,
          tabId
        }).catch(() => {});
      }
    });

    send(port);
  });
}

type RunMuxVideoAudioParams = Prettify<{
  videoId: string;
  job: MuxVideoAudioJob;
}>;
export function runMuxVideoAudio({ videoId, job }: RunMuxVideoAudioParams) {
  const transferables: Transferable[] = [];
  const hasVideoData = Boolean(job.videoData);
  if (hasVideoData) {
    transferables.push(required(job.videoData));
  }

  for (const track of job.audioTracks) {
    transferables.push(track.data);
  }

  return enqueueMuxJob({
    videoId,
    run: () =>
      runWorkerJob<File>({
        send: port => port.send(WorkerMessageType.MuxVideoAudio, { job }, transferables),
        buildResultHandlers: ({ finish }) => ({
          [WorkerMessageType.ResultFile]: ({ data }) => finish(data)
        })
      })
  });
}

type RunEmbedMetadataParams = Prettify<{
  videoId: string;
  job: EmbedMetadataJob;
}>;
export function runEmbedMetadata({ videoId, job }: RunEmbedMetadataParams) {
  return enqueueMuxJob({
    videoId,
    run: () =>
      runWorkerJob<Uint8Array>({
        send: port => port.send(WorkerMessageType.EmbedMetadata, { job }, [job.audioData]),
        buildResultHandlers: ({ finish }) => ({
          [WorkerMessageType.Result]: ({ data }) => finish(new Uint8Array(data ?? new ArrayBuffer(0)))
        })
      })
  });
}

type RunTranscodeAudioParams = Prettify<{
  videoId: string;
  job: TranscodeAudioJob;
}>;
export function runTranscodeAudio({ videoId, job }: RunTranscodeAudioParams) {
  return enqueueMuxJob({
    videoId,
    run: () =>
      runWorkerJob<Uint8Array>({
        send: port => port.send(WorkerMessageType.TranscodeAudio, { job }, [job.audioData]),
        buildResultHandlers: ({ finish, fail }) => ({
          [WorkerMessageType.Result]({ data }) {
            if (!data) {
              fail(new Error("Worker returned no data for transcodeAudio"));
              return;
            }

            finish(new Uint8Array(data));
          }
        })
      })
  });
}

type RunTranscodeFileParams = Prettify<{
  videoId: string;
  job: TranscodeFileJob;
}>;
export function runTranscodeFile({ videoId, job }: RunTranscodeFileParams) {
  return enqueueMuxJob({
    videoId,
    run: () =>
      runWorkerJob<Uint8Array | null>({
        send: port => port.send(WorkerMessageType.TranscodeFile, { job }, [job.data]),
        buildResultHandlers: ({ finish }) => ({
          [WorkerMessageType.Result]: ({ data }) => finish(data ? new Uint8Array(data) : null)
        })
      })
  });
}
