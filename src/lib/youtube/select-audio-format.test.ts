import { resolveAudioExtensionForFormat } from "./select-audio-format";
import { strict as assert } from "node:assert";
import { test } from "node:test";

const OPUS_MIME_TYPE = 'audio/webm; codecs="opus"';
const AAC_MIME_TYPE = 'audio/mp4; codecs="mp4a.40.2"';
const AUTO_EXTENSION = "auto";
const TRANSCODE_ONLY_EXTENSIONS = ["mp3", "wav", "flac", "aiff"];

function resolveFor({ audioMimeType, extension }: { audioMimeType: string; extension: string }) {
  return resolveAudioExtensionForFormat({
    offeredMimeTypes: [OPUS_MIME_TYPE, AAC_MIME_TYPE],
    audioMimeType,
    extension,
    defaultExtension: AUTO_EXTENSION,
  });
}

await test("a transcode-only audio container survives any picked format (issue #32)", () => {
  for (const extension of TRANSCODE_ONLY_EXTENSIONS) {
    for (const audioMimeType of [OPUS_MIME_TYPE, AAC_MIME_TYPE]) {
      const resolved = resolveFor({
        audioMimeType,
        extension,
      });
      assert.equal(resolved, extension);
    }
  }
});

await test("a container that holds the picked format as-is is kept", () => {
  const aacInM4a = resolveFor({
    audioMimeType: AAC_MIME_TYPE,
    extension: "m4a",
  });
  const opusInOgg = resolveFor({
    audioMimeType: OPUS_MIME_TYPE,
    extension: "ogg",
  });
  assert.equal(aacInM4a, "m4a");
  assert.equal(opusInOgg, "ogg");
});

await test("a container another offered format fits follows the picked format", () => {
  const opusInM4a = resolveFor({
    audioMimeType: OPUS_MIME_TYPE,
    extension: "m4a",
  });
  const aacInOpus = resolveFor({
    audioMimeType: AAC_MIME_TYPE,
    extension: "opus",
  });
  assert.equal(opusInM4a, "opus");
  assert.equal(aacInOpus, "m4a");
});
