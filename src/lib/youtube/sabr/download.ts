import { adaptiveFormatToSabrFormat, collectReadableStream, createSabrStream } from "./sabr-helpers";
import type { AdaptiveFormatItem, Prettify, SabrConfig } from "@/types";
import { EnabledTrackTypes } from "googlevideo/utils";

export type { SabrStreamResult } from "./sabr-helpers";

type FetchVideoViaSabrStreamParams = Prettify<{
  sabrConfig: SabrConfig;
  videoFormat: AdaptiveFormatItem;
  fetchFunction: typeof globalThis.fetch;
  poToken: string;
  signal?: AbortSignal;
  onChunk?: (chunk: Uint8Array) => void;
  onBytesReceived?: (bytes: number) => void;
}>;
export async function fetchVideoViaSabrStream({
  sabrConfig, videoFormat, fetchFunction, poToken, signal, onChunk, onBytesReceived
}: FetchVideoViaSabrStreamParams) {
  const sabrStream = createSabrStream({
    sabrConfig,
    fetchFunction,
    poToken
  });
  const { videoStream } = await sabrStream.start({
    videoFormat: adaptiveFormatToSabrFormat(videoFormat),
    enabledTrackTypes: EnabledTrackTypes.VIDEO_ONLY,
    maxRetries: 2
  });
  return collectReadableStream({
    stream: videoStream,
    expectedBytes: parseInt(videoFormat.contentLength ?? "", 10),
    signal,
    onChunk,
    onBytesReceived
  });
}

type FetchAudioViaSabrStreamParams = Prettify<{
  sabrConfig: SabrConfig;
  audioFormat: AdaptiveFormatItem;
  fetchFunction: typeof globalThis.fetch;
  poToken: string;
  signal?: AbortSignal;
  onChunk?: (chunk: Uint8Array) => void;
  onBytesReceived?: (bytes: number) => void;
}>;
export async function fetchAudioViaSabrStream({
  sabrConfig, audioFormat, fetchFunction, poToken, signal, onChunk, onBytesReceived
}: FetchAudioViaSabrStreamParams) {
  const sabrStream = createSabrStream({
    sabrConfig,
    fetchFunction,
    poToken
  });
  const { audioStream } = await sabrStream.start({
    audioFormat: adaptiveFormatToSabrFormat(audioFormat),
    enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
    maxRetries: 2
  });
  return collectReadableStream({
    stream: audioStream,
    expectedBytes: parseInt(audioFormat.contentLength ?? "", 10),
    signal,
    onChunk,
    onBytesReceived
  });
}
