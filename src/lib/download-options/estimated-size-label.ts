import type { Prettify } from "@/types";

const PAGE_LOCALE = document.documentElement.lang || undefined;
const APPROXIMATE_PREFIX = "~";
const BYTES_PER_KILOBYTE = 1024;
const BYTES_PER_MEGABYTE = BYTES_PER_KILOBYTE * 1024;
const BYTES_PER_GIGABYTE = BYTES_PER_MEGABYTE * 1024;

function createSizeFormatter({
  unit,
  maximumFractionDigits,
}: Prettify<{
  unit: string;
  maximumFractionDigits: number;
}>) {
  return new Intl.NumberFormat(PAGE_LOCALE, {
    style: "unit",
    unit,
    unitDisplay: "narrow",
    maximumFractionDigits,
  });
}

const SIZE_FORMATTER_KB = createSizeFormatter({
  unit: "kilobyte",
  maximumFractionDigits: 0,
});
const SIZE_FORMATTER_MB = createSizeFormatter({
  unit: "megabyte",
  maximumFractionDigits: 2,
});
const SIZE_FORMATTER_GB = createSizeFormatter({
  unit: "gigabyte",
  maximumFractionDigits: 2,
});

function formatBytes(bytes: number) {
  if (bytes < BYTES_PER_MEGABYTE) {
    return SIZE_FORMATTER_KB.format(bytes / BYTES_PER_KILOBYTE);
  }

  if (bytes < BYTES_PER_GIGABYTE) {
    return SIZE_FORMATTER_MB.format(bytes / BYTES_PER_MEGABYTE);
  }

  return SIZE_FORMATTER_GB.format(bytes / BYTES_PER_GIGABYTE);
}

export function formatEstimatedSize(
  size: {
    bytes: number;
    isApproximate: boolean;
  } | null,
) {
  if (!size?.bytes) {
    return "";
  }

  const prefix = size.isApproximate ? APPROXIMATE_PREFIX : "";
  return `${prefix}${formatBytes(size.bytes)}`;
}
