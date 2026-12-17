import { WorkerMessageKind } from "@/layers/processing/worker-frame-messages";
import { StreamType } from "@/types";
import type { Prettify } from "@/types";

type VideoTab = Prettify<{
  videoId: string;
  tabId: number;
}>;

type StreamTarget = Prettify<{
  videoId: string;
  streamType: string;
}>;

type ChunkTarget = Prettify<StreamTarget & { tabId: number }>;

type PostToParentParams = Prettify<{
  message: Record<string, unknown>;
  transferList?: Transferable[];
}>;
export function postToParent({ message, transferList = [] }: PostToParentParams) {
  parent.postMessage(message, location.origin, transferList);
}

export function copyToArrayBuffer(data: Uint8Array) {
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(buffer).set(data);
  return buffer;
}

function sendChunkToParent({ videoId, streamType, tabId }: ChunkTarget) {
  return (chunk: Uint8Array, iChunk: number) => {
    const buffer = copyToArrayBuffer(chunk);
    postToParent({
      message: {
        type: WorkerMessageKind.Chunk,
        videoId,
        streamType,
        iChunk,
        tabId,
        buffer,
      },
      transferList: [buffer],
    });
  };
}

function sendStreamEndToParent({ videoId, streamType }: StreamTarget) {
  return (totalChunks: number) => {
    postToParent({
      message: {
        type: WorkerMessageKind.StreamEnd,
        videoId,
        streamType,
        totalChunks,
      },
    });
  };
}

export function createStreamingCallbacks({ videoId, tabId }: VideoTab) {
  return {
    onVideoChunk: sendChunkToParent({
      videoId,
      streamType: StreamType.Video,
      tabId,
    }),
    onAudioChunk: sendChunkToParent({
      videoId,
      streamType: StreamType.Audio,
      tabId,
    }),
    onVideoStreamEnd: sendStreamEndToParent({
      videoId,
      streamType: StreamType.Video,
    }),
    onAudioStreamEnd: sendStreamEndToParent({
      videoId,
      streamType: StreamType.Audio,
    }),
  };
}
