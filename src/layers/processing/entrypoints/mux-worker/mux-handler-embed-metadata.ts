import { required } from "@/lib/required";
import { COVERLESS, prepareCoverArt } from "./mux-cover-art";
import { buildInputArgs } from "./mux-ffmpeg-args";
import { postResult, state, tryUnlink } from "./mux-state";
import { sanitizeForFFmpeg } from "./mux-thumbnail";
import type { EmbedMetadataJob } from "@/lib/download-pipeline/mux-worker-types";
import { getCompatibleFilename, getFileExtension, resolveAudioCodec } from "@/lib/utils/containers";
import type { Prettify } from "@/types";

const INPUT_FILENAME_PREFIX = "input";

type CoverArt = Awaited<ReturnType<typeof prepareCoverArt>>;

type EncodeParams = Prettify<{
  job: EmbedMetadataJob;
  inputFilename: string;
  outputFilename: string;
  outputExtension: string;
  cover: CoverArt;
}>;
function encodeWithMetadata({ job, inputFilename, outputFilename, outputExtension, cover }: EncodeParams) {
  const { audioMimeType, metadata } = job;
  const ffmpegArgs = [...buildInputArgs(inputFilename), ...cover.inputArgs, "-map", "0:a", ...cover.outputArgs];

  const audioCodec = resolveAudioCodec({
    audioMimeType: audioMimeType ?? "",
    targetExtension: outputExtension
  });
  ffmpegArgs.push("-c:a", audioCodec);
  ffmpegArgs.push("-metadata", `title=${sanitizeForFFmpeg(metadata.title)}`);
  ffmpegArgs.push("-metadata", `artist=${sanitizeForFFmpeg(metadata.artist)}`);

  if (metadata.albumArtist) {
    ffmpegArgs.push("-metadata", `album_artist=${sanitizeForFFmpeg(metadata.albumArtist)}`);
  }

  if (metadata.album) {
    ffmpegArgs.push("-metadata", `album=${sanitizeForFFmpeg(metadata.album)}`);
  }

  if (metadata.genres?.length) {
    ffmpegArgs.push("-metadata", `genre=${sanitizeForFFmpeg(metadata.genres.join(", "))}`);
  }

  if (metadata.date) {
    ffmpegArgs.push("-metadata", `date=${metadata.date}`);
  }

  ffmpegArgs.push(outputFilename);

  const exitCode = required(state.ffmpeg).exec(...ffmpegArgs);
  const isExecFailed = exitCode !== 0;
  if (isExecFailed) {
    return null;
  }

  const output = required(state.ffmpeg).FS.readFile(outputFilename, { encoding: "binary" });
  const isEmptyOutput = typeof output === "string" || output.byteLength === 0;
  return isEmptyOutput ? null : output;
}

export async function handleEmbedMetadata(job: EmbedMetadataJob) {
  const { audioData, filenameOutput, sourceExtension, thumbnailUrl, videoId, tabId } = job;
  state.currentVideoId = videoId;
  state.currentTabId = tabId;
  const outputExtension = getFileExtension(filenameOutput) || sourceExtension;
  const inputFilename = `${INPUT_FILENAME_PREFIX}.${sourceExtension}`;
  const outputFilename = getCompatibleFilename(filenameOutput);

  state.progressOffset = 0;
  state.progressScale = 1;

  required(state.ffmpeg).FS.writeFile(inputFilename, new Uint8Array(audioData));

  const cover = await prepareCoverArt({
    thumbnailUrl,
    outputExtension
  });
  function encode(coverArt: CoverArt) {
    return encodeWithMetadata({
      job,
      inputFilename,
      outputFilename,
      outputExtension,
      cover: coverArt
    });
  }

  try {
    // FFmpeg rejects some thumbnails YouTube serves (malformed JPEG headers); the audio
    // still goes out in the picked format, without the cover
    const output = encode(cover) ?? (cover.filename ? encode(COVERLESS) : null);
    postResult(output ?? new Uint8Array(audioData));
  } finally {
    tryUnlink(inputFilename);
    tryUnlink(outputFilename);

    if (cover.filename) {
      tryUnlink(cover.filename);
    }
  }
}
