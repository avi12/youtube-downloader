import { required } from "@/lib/required";
import { ensureProcessor } from "@/layers/background/handlers/processor";
import { enqueueToPopupList } from "@/layers/background/queue/popup-list";
import { getTabIdsForVideo } from "@/layers/background/queue/tab-tracker";
import { TRANSCODE_VIDEO_ID_PREFIX } from "@/lib/download-pipeline/transcode-recent";
import { MessageType, onMessage, sendMessage, sendMessageToTab } from "@/lib/messaging/messaging";
import type { PipelineDownloadMessage } from "@/lib/messaging/messaging";
import { OffscreenMessageType, sendToOffscreen } from "@/lib/messaging/offscreen-messaging";
import { pruneRecentDownloads, touchAllRecentDownloads } from "@/lib/storage/recent-downloads-db";
import { optionsItem } from "@/lib/storage/storage";
import { DownloadType } from "@/types";
import type { Prettify } from "@/types";
import { trackDownloadComplete } from "#background/lib/analytics/ga4";

type DownloadIdDataParams = Prettify<{
  downloadId: number;
  data: PipelineDownloadMessage;
}>;

async function isTabIdle(tabId: number) {
  try {
    const tab = await browser.tabs.get(tabId);
    if (!tab.active) {
      return true;
    }

    const win = await browser.windows.get(tab.windowId);
    const isWindowUnfocused = !win.focused;
    return isWindowUnfocused;
  } catch {
    return true;
  }
}

type NotifyOnIdleIfNeededParams = Prettify<{
  data: PipelineDownloadMessage;
  tabIds: number[];
}>;
async function notifyOnIdleIfNeeded({ data, tabIds }: NotifyOnIdleIfNeededParams) {
  const [tabId] = tabIds;
  const isTabMissing = tabId === undefined;
  const isIdle = isTabMissing || await isTabIdle(tabId);
  if (!isIdle) {
    return;
  }

  await browser.notifications.create({
    type: NOTIFICATION_TYPE,
    iconUrl: browser.runtime.getURL(NOTIFICATION_ICON_PATH),
    title: "Download complete",
    message: data.filename
  });
}

// Resolves once the browser has saved the file (true) or given up on it (false), so whoever
// reports a download as saved can check that it really landed on disk
function readDownloadEnd(state: string | undefined) {
  const isComplete = state === browser.downloads.State.COMPLETE;
  const isEnded = isComplete || state === browser.downloads.State.INTERRUPTED;
  return {
    isComplete,
    isEnded
  };
}

function awaitDownloadEnd(downloadId: number) {
  return new Promise<boolean>(resolve => {
    function settle(isComplete: boolean) {
      browser.downloads.onChanged.removeListener(handleChanged);
      resolve(isComplete);
    }

    function handleChanged(delta: Browser.downloads.DownloadDelta) {
      const { isComplete, isEnded } = readDownloadEnd(delta.state?.current);
      const isOtherOrOngoing = delta.id !== downloadId || !isEnded;
      if (isOtherOrOngoing) {
        return;
      }

      settle(isComplete);
    }

    browser.downloads.onChanged.addListener(handleChanged);
    // A small file can finish before the listener is attached, and then no change event comes
    browser.downloads.search({ id: downloadId }).then(([downloadItem]) => {
      const { isComplete, isEnded } = readDownloadEnd(downloadItem?.state);
      if (isEnded) {
        settle(isComplete);
      }
    }).catch(() => {});
  });
}

async function getSavedFilename({ downloadId, fallback }: {
  downloadId: number;
  fallback: string;
}) {
  const [downloadItem] = await browser.downloads.search({ id: downloadId });
  return downloadItem?.filename.split(/[/\\]/).pop() || fallback;
}

// Runs only once the file is saved; what it adds (tab updates, reveal, notification) must never
// turn a saved file into a failed download
async function notifyOnDownloadComplete({ downloadId, data }: DownloadIdDataParams) {
  const tabIds = data.recentContext?.videoId
    ? getTabIdsForVideo(data.recentContext.videoId)
    : [];
  const filename = await getSavedFilename({
    downloadId,
    fallback: data.filename
  });
  for (const tabId of tabIds) {
    await sendMessageToTab({
      type: MessageType.WatchDownloadCompleted,
      data: {
        videoId: required(data.recentContext).videoId,
        downloadId,
        filename
      },
      tabId
    }).catch(() => {});
  }

  const options = await optionsItem.getValue();
  if (options.isRevealOnComplete) {
    browser.downloads.show(downloadId);
  }

  if (options.isNotifyOnIdle) {
    await notifyOnIdleIfNeeded({
      data,
      tabIds
    });
  }

  await sendMessage(MessageType.RecentDownloadsChanged).catch(() => {});
}

type ScheduleRevokeBlobUrlParams = Prettify<{
  downloadId: number;
  blobUrl: string;
}>;
function scheduleRevokeBlobUrl({ downloadId, blobUrl }: ScheduleRevokeBlobUrlParams) {
  awaitDownloadEnd(downloadId).then(() => {
    sendToOffscreen({
      type: OffscreenMessageType.RevokeBlobUrl,
      data: {
        blobUrl
      }
    });
  }).catch(() => {});
}

export function trackDownloadCompleteOnce(downloadId: number) {
  awaitDownloadEnd(downloadId).then(async isSaved => {
    if (isSaved) {
      await trackDownloadComplete();
    }
  }).catch(() => {});
}

export type NotifyWatchTabsParams = Prettify<{
  downloadId: number;
  videoId: string;
  filename: string;
}>;

export async function notifyWatchTabsOnComplete({ downloadId, videoId, filename }: NotifyWatchTabsParams) {
  const isSaved = await awaitDownloadEnd(downloadId);
  if (!isSaved) {
    return false;
  }

  const savedFilename = await getSavedFilename({
    downloadId,
    fallback: filename
  });
  for (const tabId of getTabIdsForVideo(videoId)) {
    await sendMessage(MessageType.WatchDownloadCompleted, {
      videoId,
      downloadId,
      filename: savedFilename
    }, tabId);
  }

  const options = await optionsItem.getValue();
  if (options.isRevealOnComplete) {
    browser.downloads.show(downloadId);
  }

  return true;
}

export function registerRecentDownloadHandlers() {
  onMessage(MessageType.PipelineDownload, async ({ data }) => {
    const downloadId = await browser.downloads.download({
      url: data.blobUrl,
      filename: data.filename
    });
    scheduleRevokeBlobUrl({
      downloadId,
      blobUrl: data.blobUrl
    });
    trackDownloadCompleteOnce(downloadId);
    const isSaved = await awaitDownloadEnd(downloadId);
    const shouldNotify = isSaved && !!data.recentContext;
    if (shouldNotify) {
      await notifyOnDownloadComplete({
        downloadId,
        data
      }).catch(() => {});
    }

    return {
      downloadId,
      isSaved
    };
  });

  onMessage(MessageType.RevealDownloadFile, ({ data }) => {
    browser.downloads.show(data.downloadId);
  });
}

const RETENTION_ALARM_NAME = "ytdl-prune-recent-downloads";
const RETENTION_DURATION_MS = 10 * 60 * 1000;
const RETENTION_ALARM_PERIOD_MINUTES = 1;
const POPUP_PORT_NAME = "popup";
const NOTIFICATION_ICON_PATH = "/icons/128.png";
const NOTIFICATION_TYPE = "basic";

let openPopupCount = 0;

async function prune() {
  const threshold = Date.now() - RETENTION_DURATION_MS;
  await pruneRecentDownloads({
    olderThanTimestamp: threshold,
    protectedIds: new Set()
  });
}

export function registerRecentDownloadsRetention() {
  browser.runtime.onConnect.addListener(port => {
    if (port.name !== POPUP_PORT_NAME) {
      return;
    }

    openPopupCount++;
    port.onDisconnect.addListener(() => {
      openPopupCount = Math.max(0, openPopupCount - 1);

      if (openPopupCount === 0) {
        // Restart each download's 10-minute retention from when the popup closed;
        // the periodic alarm prunes them once that fresh window elapses.
        touchAllRecentDownloads().catch(() => {});
      }
    });
  });

  browser.alarms.create(RETENTION_ALARM_NAME, { periodInMinutes: RETENTION_ALARM_PERIOD_MINUTES }).catch(() => {});
  browser.alarms.onAlarm.addListener(alarm => {
    const isRetentionAlarm = alarm.name === RETENTION_ALARM_NAME;
    const isPopupOpen = openPopupCount > 0;
    const shouldSkipPrune = !isRetentionAlarm || isPopupOpen;
    if (shouldSkipPrune) {
      return;
    }

    prune().catch(() => {});
  });

  onMessage(MessageType.TranscodeRecentDownload, async ({ data }) => {
    await ensureProcessor();
    await enqueueToPopupList({
      videoId: `${TRANSCODE_VIDEO_ID_PREFIX}${data.entryId}`,
      type: DownloadType.VideoAndAudio,
      filenameOutput: data.filenameOutput
    });
    sendToOffscreen({
      type: OffscreenMessageType.TranscodeRecentDownload,
      data
    });
  });
}
