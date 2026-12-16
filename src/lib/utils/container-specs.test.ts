import { FFMPEG_CODEC_COPY, resolveAudioCodec } from "./container-specs";
import { strict as assert } from "node:assert";
import { test } from "node:test";

const YOUTUBE_OPUS_MIME_TYPE = 'audio/webm; codecs="opus"';
const YOUTUBE_AAC_MIME_TYPE = 'audio/mp4; codecs="mp4a.40.2"';

const AUDIO_CODEC_CASES = [
  {
    name: "YouTube's Opus audio is copied into an .opus file",
    audioMimeType: YOUTUBE_OPUS_MIME_TYPE,
    targetExtension: "opus",
    isCopied: true
  },
  {
    name: "YouTube's Opus audio is copied into a .webm file",
    audioMimeType: YOUTUBE_OPUS_MIME_TYPE,
    targetExtension: "webm",
    isCopied: true
  },
  {
    name: "YouTube's AAC audio is copied into an .m4a file",
    audioMimeType: YOUTUBE_AAC_MIME_TYPE,
    targetExtension: "m4a",
    isCopied: true
  },
  {
    name: "Opus is re-encoded for a container that can't hold it",
    audioMimeType: YOUTUBE_OPUS_MIME_TYPE,
    targetExtension: "mp3",
    isCopied: false
  }
];

await Promise.all(
  AUDIO_CODEC_CASES.map(({ name, isCopied, ...codecInput }) =>
    test(name, () => assert.equal(resolveAudioCodec(codecInput) === FFMPEG_CODEC_COPY, isCopied))
  )
);
