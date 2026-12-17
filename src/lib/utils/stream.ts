import { createStallChecker, mergeChunks, readChunk, StreamStallError } from "./stream-stall";

export { StreamStallError } from "./stream-stall";

interface ChunkSink {
  write: (chunk: Uint8Array) => void;
  partial: () => Uint8Array;
  result: () => Uint8Array;
}

function createStreamingSink(onChunk: (chunk: Uint8Array) => void) {
  return {
    write: onChunk,
    partial: () => new Uint8Array(0),
    result: () => new Uint8Array(0)
  } satisfies ChunkSink;
}

function tryPreallocate(expectedBytes: number) {
  try {
    return new Uint8Array(expectedBytes);
  } catch {
    return null;
  }
}

function createPreallocatedSink(buffer: Uint8Array) {
  let writeOffset = 0;
  return {
    write(chunk) {
      buffer.set(chunk, writeOffset);
      writeOffset += chunk.byteLength;
    },
    partial: () => buffer.subarray(0, writeOffset),
    result: () => buffer
  } satisfies ChunkSink;
}

function createChunkListSink() {
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  function merge() {
    return mergeChunks({
      chunks,
      totalBytes
    });
  }

  return {
    write(chunk) {
      chunks.push(chunk);
      totalBytes += chunk.byteLength;
    },
    partial: merge,
    result: merge
  } satisfies ChunkSink;
}

function createSink({ expectedBytes, onChunk }: {
  expectedBytes: number;
  onChunk?: (chunk: Uint8Array) => void;
}) {
  if (onChunk) {
    return createStreamingSink(onChunk);
  }

  const preallocated = expectedBytes > 0 ? tryPreallocate(expectedBytes) : null;
  return preallocated ? createPreallocatedSink(preallocated) : createChunkListSink();
}

export async function readStreamToBuffer({ reader, expectedBytes, onBytesReceived, onChunk }: {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  expectedBytes: number;
  onBytesReceived?: (bytes: number) => void;
  onChunk?: (chunk: Uint8Array) => void;
}) {
  const stall = createStallChecker({
    onStall() {
      reader.cancel().catch(() => {});
    }
  });
  const sink = createSink({
    expectedBytes,
    onChunk
  });
  const hasExpectedBytes = expectedBytes > 0;
  let totalBytes = 0;
  function isEveryByteReceived() {
    return hasExpectedBytes && totalBytes >= expectedBytes;
  }

  try {
    while (true) {
      const chunk = await readChunk(reader);
      // SABR can error the stream after delivering every byte: its follow-up request gets no media
      const isUnexpectedEnd = !chunk && !stall.isStalled && !isEveryByteReceived();
      if (isUnexpectedEnd) {
        throw new StreamStallError(sink.partial());
      }

      if (!chunk || chunk.done) {
        break;
      }

      totalBytes += chunk.value.byteLength;
      sink.write(chunk.value);
      stall.touch();
      onBytesReceived?.(chunk.value.byteLength);
    }
  } finally {
    stall.clear();
  }

  const isShortRead = hasExpectedBytes && totalBytes < expectedBytes;
  if (stall.isStalled || isShortRead) {
    throw new StreamStallError(sink.partial());
  }

  return sink.result();
}
