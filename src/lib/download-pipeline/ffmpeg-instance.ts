import type { FFmpegCoreBuild } from "./mux-worker-types";
import { WorkerMessageType } from "./mux-worker-types";
import { getPendingJobReject, setWorkerConnection } from "./worker-jobs";
import { createHostWorkerPort } from "./worker-port-host";
import type { HostWorkerPort } from "./worker-port-host";
import { MessageType, sendMessage } from "@/lib/messaging/messaging";
import { createLogger, LogScope } from "@/lib/utils/logger";
import type { Prettify } from "@/types";

export { cancelMuxJobs } from "./mux-queue";
export {
  runEmbedMetadata,
  runMuxVideoAudio,
  runTranscodeAudio,
  runTranscodeFile
} from "./worker-jobs";

const log = createLogger(LogScope.Ffmpeg);

// The binary is transferred to the worker it starts, so a restart loads it again
type MuxWorkerSource = Prettify<{
  coreBuild: FFmpegCoreBuild;
  loadWasmBinary: () => Promise<ArrayBuffer>;
}>;

let activeWorker: Worker | null = null;

async function startMuxWorker({ coreBuild, loadWasmBinary }: MuxWorkerSource) {
  const wasmBinary = await loadWasmBinary();
  const hostPort = createHostWorkerPort();

  return new Promise<HostWorkerPort>((resolve, reject) => {
    const worker = new Worker(browser.runtime.getURL("/mux-worker.js"), { type: "module" });
    activeWorker = worker;
    let isReady = false;
    hostPort.onMessage({
      [WorkerMessageType.Ready]() {
        isReady = true;
        resolve(hostPort);
      },
      [WorkerMessageType.Error]({ message }) {
        if (!isReady) {
          worker.terminate();
        }

        reject(new Error(message));
      }
    });

    worker.onerror = event => {
      const error = new Error(`Worker crashed: ${event.message}`);
      const rejectJob = getPendingJobReject();
      if (rejectJob) {
        rejectJob(error);
        return;
      }

      reject(error);
    };
    worker.postMessage({
      type: WorkerMessageType.Init,
      coreBuild,
      wasmBinary,
      port: hostPort.port
    }, [wasmBinary, hostPort.port]);
  });
}

// A hung FFmpeg run can't be interrupted, so its worker is replaced and the queued jobs carry on
function connectMuxWorker(source: MuxWorkerSource) {
  const port = startMuxWorker(source);
  setWorkerConnection({
    port,
    onStall() {
      log.warn("FFmpeg worker stopped responding, starting a fresh one");
      activeWorker?.terminate();
      connectMuxWorker(source).catch((error: unknown) => {
        log.error("FFmpeg worker failed to restart:", error);
      });
    }
  });
  return port;
}

export async function initMuxWorker(source: MuxWorkerSource) {
  await connectMuxWorker(source);
  await sendMessage(MessageType.PipelineFFmpegReady);
}
