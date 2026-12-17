import {
  awaitVideoComplete,
  signalVideoComplete,
  signalVideoFailed,
  touchVideoActivity,
  VideoOutcome,
  VideoPhase
} from "./sequential-queue";
import { strict as assert } from "node:assert";
import { mock, test } from "node:test";

const CAPTURE_IDLE_MS = 90_000;
const PROCESSING_IDLE_MS = 600_000;

type Outcome = "pending" | "done" | "timedOut";

function trackOutcome(videoId: string) {
  let outcome: Outcome = "pending";
  awaitVideoComplete({ videoId }).then(
    () => {
      outcome = "done";
    },
    () => {
      outcome = "timedOut";
    }
  );
  return () => outcome;
}

// setImmediate stays real, so this lets a settled promise run its handlers
async function settlePromises() {
  await new Promise(resolve => setImmediate(resolve));
}

const IDLE_CASES = [
  {
    name: "a capture that goes quiet fails after its short window",
    phase: VideoPhase.Capture,
    silentMs: CAPTURE_IDLE_MS + 1,
    expected: "timedOut"
  },
  {
    name: "a video waiting for FFmpeg outlasts the capture window",
    phase: VideoPhase.Processing,
    silentMs: CAPTURE_IDLE_MS + 1,
    expected: "pending"
  },
  {
    name: "a silent processed video still fails eventually",
    phase: VideoPhase.Processing,
    silentMs: PROCESSING_IDLE_MS + 1,
    expected: "timedOut"
  }
] as const;

// The fake clock is shared, so the cases run one after another
await test("each phase gets its own idle window", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    for (const { name, phase, silentMs, expected } of IDLE_CASES) {
      const videoId = `video-${phase}-${silentMs}`;
      const readOutcome = trackOutcome(videoId);
      touchVideoActivity({
        videoId,
        phase
      });
      mock.timers.tick(silentMs);
      await settlePromises();
      assert.equal(readOutcome(), expected, name);
      signalVideoComplete(videoId);
    }
  } finally {
    mock.timers.reset();
  }
});

await test("a completed video resolves", async () => {
  const readOutcome = trackOutcome("finished-video");
  signalVideoComplete("finished-video");
  await settlePromises();
  assert.equal(readOutcome(), "done");
});

// A waiter that accounts for failures (such as a playlist ZIP) must tell a failed video from a saved one
const OUTCOME_CASES = [
  {
    signal: signalVideoComplete,
    expected: VideoOutcome.Finished
  },
  {
    signal: signalVideoFailed,
    expected: VideoOutcome.Failed
  }
] as const;

await test("a settled video resolves with how it ended", async () => {
  for (const { signal, expected } of OUTCOME_CASES) {
    const videoId = `settled-${expected}`;
    const outcome = awaitVideoComplete({ videoId });
    signal(videoId);
    assert.equal(await outcome, expected);
  }
});
