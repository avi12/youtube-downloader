import { OPFSVideoWriter } from "./opfs-video-writer";
import type { ProcessStreamChunkData } from "@/lib/messaging/offscreen-messaging";
import { base64ToUint8Array } from "@/lib/utils/binary";
import { StreamType } from "@/types";
import type { Prettify } from "@/types";

type RawChunkData = Prettify<{
  videoId: string;
  streamType: string;
  iChunk: number;
  totalChunks: number;
  chunk: Uint8Array;
}>;

type AudioStream = Prettify<{
  chunks: Map<number, Uint8Array>;
  totalChunks: number;
}>;

export type StreamAccumulator = Prettify<{
  videoWriter: OPFSVideoWriter | null;
  totalVideoChunks: number;
  audioStreams: Map<string, AudioStream>;
}>;

export const STREAM_ACCUMULATORS = new Map<string, StreamAccumulator>();

const FINAL_MARKER_INDEX = -1;

function getOrCreateAccumulator(videoId: string) {
  const existing = STREAM_ACCUMULATORS.get(videoId);
  if (existing) {
    return existing;
  }

  const accumulator: StreamAccumulator = {
    videoWriter: null,
    totalVideoChunks: 0,
    audioStreams: new Map(),
  };
  STREAM_ACCUMULATORS.set(videoId, accumulator);
  return accumulator;
}

type AudioStreamTarget = Prettify<{
  accumulator: StreamAccumulator;
  streamType: string;
}>;
function getOrCreateAudioStream({ accumulator, streamType }: AudioStreamTarget) {
  const existing = accumulator.audioStreams.get(streamType);
  if (existing) {
    return existing;
  }

  const audioStream: AudioStream = {
    chunks: new Map(),
    totalChunks: 0,
  };
  accumulator.audioStreams.set(streamType, audioStream);
  return audioStream;
}

type AccumulatorChunk = Prettify<
  Omit<RawChunkData, "videoId"> & { accumulator: StreamAccumulator }
>;

function applyFinalMarker({ accumulator, streamType, totalChunks }: AccumulatorChunk) {
  if (streamType === StreamType.Video) {
    accumulator.totalVideoChunks = totalChunks;
    return;
  }

  const audioStream = accumulator.audioStreams.get(streamType);
  if (audioStream) {
    audioStream.totalChunks = totalChunks;
  }
}

type VideoChunk = Prettify<AccumulatorChunk & { videoId: string }>;
function applyVideoChunk({ accumulator, videoId, totalChunks, chunk }: VideoChunk) {
  accumulator.videoWriter ??= new OPFSVideoWriter(videoId);
  accumulator.videoWriter.enqueueChunk(chunk);

  if (totalChunks > 0) {
    accumulator.totalVideoChunks = totalChunks;
  }
}

function applyAudioChunk({
  accumulator,
  streamType,
  iChunk,
  totalChunks,
  chunk,
}: AccumulatorChunk) {
  const audioStream = getOrCreateAudioStream({
    accumulator,
    streamType,
  });
  audioStream.chunks.set(iChunk, chunk);

  if (totalChunks > 0) {
    audioStream.totalChunks = totalChunks;
  }
}

function applyChunkToAccumulator({ videoId, ...chunkData }: RawChunkData) {
  const accumulatorChunk = {
    ...chunkData,
    accumulator: getOrCreateAccumulator(videoId),
  };
  if (chunkData.iChunk === FINAL_MARKER_INDEX) {
    applyFinalMarker(accumulatorChunk);
    return;
  }

  if (chunkData.streamType === StreamType.Video) {
    applyVideoChunk({
      ...accumulatorChunk,
      videoId,
    });
    return;
  }

  applyAudioChunk(accumulatorChunk);
}

export function handleProcessStreamChunk(data: ProcessStreamChunkData) {
  const { videoId, streamType, iChunk, totalChunks, chunkBase64 } = data;
  const isFinalMarker = iChunk === FINAL_MARKER_INDEX;
  applyChunkToAccumulator({
    videoId,
    streamType,
    iChunk,
    totalChunks,
    chunk: isFinalMarker ? new Uint8Array(0) : base64ToUint8Array(chunkBase64),
  });
}

export function handleProcessStreamChunkRaw(data: RawChunkData) {
  applyChunkToAccumulator(data);
}

export async function discardStreamAccumulator(videoId: string) {
  const accumulator = STREAM_ACCUMULATORS.get(videoId);
  STREAM_ACCUMULATORS.delete(videoId);
  await accumulator?.videoWriter?.discard();
}
