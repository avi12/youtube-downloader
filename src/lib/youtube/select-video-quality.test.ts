import { alignVideoFormatToExtension } from "./align-formats-to-container";
import { getUniqueVideoFormats } from "./format-filters";
import { INITIAL_OPTIONS } from "./options-defaults";
import { selectVideoFormatForOptions } from "./select-video-quality";
import { required } from "@/lib/required";
import { DynamicRangePreference, VideoQualityMode } from "@/types";
import { strict as assert } from "node:assert";
import { test } from "node:test";

const AV1_HDR_2160 = {
  itag: 701,
  mimeType: 'video/mp4; codecs="av01.0.13M.10.0.110.09.16.09.0"',
  bitrate: 30_000_000,
  height: 2160,
  fps: 60,
};
const VP9_HDR_2160 = {
  itag: 337,
  mimeType: 'video/webm; codecs="vp9.2"',
  bitrate: 31_000_000,
  height: 2160,
  fps: 60,
};
const VP9_SDR_2160 = {
  itag: 315,
  mimeType: 'video/webm; codecs="vp9"',
  bitrate: 27_000_000,
  height: 2160,
  fps: 60,
};
const VP9_HDR_1080 = {
  itag: 335,
  mimeType: 'video/webm; codecs="vp09.02.41.10.01.09.16.09.00"',
  bitrate: 7_000_000,
  height: 1080,
  fps: 60,
};
const H264_SDR_1080 = {
  itag: 299,
  mimeType: 'video/mp4; codecs="avc1.64002a"',
  bitrate: 5_000_000,
  height: 1080,
  fps: 60,
};

// In YouTube's order: by resolution, then bitrate
const HDR_UPLOAD = [VP9_HDR_2160, AV1_HDR_2160, VP9_SDR_2160, VP9_HDR_1080, H264_SDR_1080];

function selectItag({
  dynamicRange,
  videoQualityMode,
  videoQuality = 2160,
  formats = HDR_UPLOAD,
}: {
  dynamicRange: DynamicRangePreference;
  videoQualityMode: VideoQualityMode;
  videoQuality?: number;
  formats?: typeof HDR_UPLOAD;
}) {
  const selected = selectVideoFormatForOptions({
    videoData: {
      videoFormats: getUniqueVideoFormats(formats),
      videoFormatVariants: formats,
      audioFormats: [],
    },
    options: {
      ...INITIAL_OPTIONS,
      dynamicRange,
      videoQualityMode,
      videoQuality,
    },
  });
  return selected?.itag;
}

const SELECTION_CASES = [
  ...[VideoQualityMode.Best, VideoQualityMode.Custom].flatMap((videoQualityMode) => [
    {
      name: `SDR takes the SDR stream in ${videoQualityMode} mode`,
      dynamicRange: DynamicRangePreference.Sdr,
      videoQualityMode,
      expected: VP9_SDR_2160,
    },
    {
      name: `HDR keeps the HDR stream in ${videoQualityMode} mode`,
      dynamicRange: DynamicRangePreference.Hdr,
      videoQualityMode,
      expected: VP9_HDR_2160,
    },
  ]),
  {
    name: "SDR picks the SDR stream at a lower quality too",
    dynamicRange: DynamicRangePreference.Sdr,
    videoQualityMode: VideoQualityMode.Custom,
    videoQuality: 1080,
    expected: H264_SDR_1080,
  },
  {
    name: "a quality that only comes in HDR is still downloaded",
    dynamicRange: DynamicRangePreference.Sdr,
    videoQualityMode: VideoQualityMode.Custom,
    formats: [AV1_HDR_2160, H264_SDR_1080],
    expected: AV1_HDR_2160,
  },
];

await Promise.all(
  SELECTION_CASES.map(({ name, expected, ...selection }) =>
    test(name, () => assert.equal(selectItag(selection), expected.itag)),
  ),
);

await Promise.all(
  ["mkv", "mp4", "webm"].map((targetExtension) =>
    test(`SDR swaps an HDR pick for the SDR stream of another codec in ${targetExtension}`, () => {
      const aligned = alignVideoFormatToExtension({
        videoFormatVariants: HDR_UPLOAD,
        currentFormat: required(HDR_UPLOAD[0]),
        targetExtension,
        codecPreferences: INITIAL_OPTIONS,
      });
      assert.equal(aligned.itag, VP9_SDR_2160.itag);
    }),
  ),
);
