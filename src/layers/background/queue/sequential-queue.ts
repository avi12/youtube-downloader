export enum VideoPhase {
  Capture = "capture",
  Processing = "processing"
}

// Counted from the last sign of progress. A capture reports bytes steadily, while a processed video
// may wait silently behind other FFmpeg jobs, so it gets a much longer window
const MAX_IDLE_MS_BY_PHASE: Record<VideoPhase, number> = {
  [VideoPhase.Capture]: 90 * 1_000,
  [VideoPhase.Processing]: 10 * 60 * 1_000
};

// How a video's download ended, so whoever waits on it can account for a failure
export enum VideoOutcome {
  Finished = "finished",
  Failed = "failed"
}

const completionCallbacks = new Map<string, Set<(outcome: VideoOutcome) => void>>();

const activityCallbacks = new Map<string, Set<(phase: VideoPhase) => void>>();

function addCallback<T extends unknown[]>({ callbacks, videoId, callback }: {
  callbacks: Map<string, Set<(...args: T) => void>>;
  videoId: string;
  callback: (...args: T) => void;
}) {
  const videoCallbacks = callbacks.get(videoId) ?? new Set();
  videoCallbacks.add(callback);
  callbacks.set(videoId, videoCallbacks);

  return () => {
    videoCallbacks.delete(callback);

    if (!videoCallbacks.size && callbacks.get(videoId) === videoCallbacks) {
      callbacks.delete(videoId);
    }
  };
}

export async function awaitVideoComplete({ videoId, signal }: {
  videoId: string;
  signal?: AbortSignal;
}) {
  return new Promise<VideoOutcome>((resolve, reject) => {
    let timeoutId: ReturnType<typeof setTimeout>;
    function settle() {
      clearTimeout(timeoutId);
      removeCompletion();
      removeActivity();
    }

    function restartTimeout(phase: VideoPhase) {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        settle();
        reject(new Error(`Download timed out: ${videoId}`));
      }, MAX_IDLE_MS_BY_PHASE[phase]);
    }

    const removeCompletion = addCallback({
      callbacks: completionCallbacks,
      videoId,
      callback(outcome: VideoOutcome) {
        settle();
        resolve(outcome);
      }
    });
    const removeActivity = addCallback({
      callbacks: activityCallbacks,
      videoId,
      callback: restartTimeout
    });
    restartTimeout(VideoPhase.Capture);
    signal?.addEventListener("abort", () => {
      settle();
      reject(signal.reason);
    }, { once: true });
  });
}

export function touchVideoActivity({ videoId, phase }: {
  videoId: string;
  phase: VideoPhase;
}) {
  for (const callback of activityCallbacks.get(videoId) ?? []) {
    callback(phase);
  }
}

function settleVideo({ videoId, outcome }: {
  videoId: string;
  outcome: VideoOutcome;
}) {
  for (const callback of completionCallbacks.get(videoId) ?? []) {
    callback(outcome);
  }
}

export function signalVideoComplete(videoId: string) {
  settleVideo({
    videoId,
    outcome: VideoOutcome.Finished
  });
}

export function signalVideoFailed(videoId: string) {
  settleVideo({
    videoId,
    outcome: VideoOutcome.Failed
  });
}


