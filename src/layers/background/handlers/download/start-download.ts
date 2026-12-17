import { startBackgroundDownload } from "@/layers/background/download/background-downloader";
import { downloadViaWatchPage } from "@/layers/background/download/iframe-downloader";
import { enqueueToPopupList } from "@/layers/background/queue/popup-list";
import { getTabIdsForVideo, trackVideoForTab } from "@/layers/background/queue/tab-tracker";
import { clearCancelledVideo } from "@/layers/background/handlers/pipeline-state";
import { MessageType, onMessage, sendMessageToTab } from "@/lib/messaging/messaging";
import { resolveQualityLabel } from "@/lib/youtube/audio-format-helpers";
import type { Prettify } from "@/types";

const YOUTUBE_TAB_URL_PATTERN = "*://*.youtube.com/*";

type WithSourceUrlParams<TData> = Prettify<{
  data: TData;
  sourceUrl: string | undefined;
}>;
function withSourceUrl<TData extends { sourceUrl?: string }>({ data, sourceUrl }: WithSourceUrlParams<TData>) {
  return sourceUrl ? {
    ...data,
    sourceUrl
  } : data;
}

type ResolveDownloadTabIdParams = Prettify<{
  videoId: string;
  originTabId: number | undefined;
  senderTabId: number | undefined;
}>;
async function resolveDownloadTabId({ videoId, originTabId, senderTabId }: ResolveDownloadTabIdParams) {
  const tabId = originTabId ?? senderTabId ?? getTabIdsForVideo(videoId)[0];
  if (tabId) {
    return tabId;
  }

  const [ytTab] = await browser.tabs.query({
    url: YOUTUBE_TAB_URL_PATTERN,
    active: true
  });
  return ytTab?.id ?? -1;
}

export function registerStartHandlers() {
  onMessage(MessageType.DownloadViaWatchPage, ({ data, sender }) => {
    const originTabId = sender.tab?.id;
    if (!originTabId) {
      return;
    }

    downloadViaWatchPage({
      data: withSourceUrl({
        data,
        sourceUrl: data.sourceUrl ?? sender.tab?.url
      }),
      tabId: originTabId
    }).catch(() => {});
  });

  onMessage(MessageType.AnnounceDownload, async ({ data, sender }) => {
    const tabId = sender.tab?.id;
    if (tabId === undefined) {
      return;
    }

    clearCancelledVideo(data.videoId);
    trackVideoForTab({
      videoId: data.videoId,
      tabId
    });
    await enqueueToPopupList({
      ...data,
      tabId,
      sourceUrl: sender.tab?.url
    });
  });

  onMessage(MessageType.StartBackgroundDownload, async ({ data, sender }) => {
    const { videoId, metadata } = data;
    const tabId = await resolveDownloadTabId({
      videoId,
      originTabId: data.originTabId,
      senderTabId: sender.tab?.id
    });
    clearCancelledVideo(videoId);
    const sourceUrl = data.sourceUrl ?? sender.tab?.url;
    trackVideoForTab({
      videoId,
      tabId
    });
    await enqueueToPopupList({
      videoId,
      type: data.type,
      filenameOutput: data.filenameOutput,
      quality: resolveQualityLabel(data),
      tabId,
      sourceUrl,
      title: metadata?.title,
      channel: metadata?.artist,
      thumbnailUrl: metadata?.thumbnailUrl,
      lengthSeconds: metadata?.lengthSeconds
    });
    startBackgroundDownload({
      request: withSourceUrl({
        data,
        sourceUrl
      }),
      tabId
    }).catch(() => {});
    await sendMessageToTab({
      type: MessageType.StartKeepalive,
      data: {
         videoId 
      },
      tabId
    });
  });
}
