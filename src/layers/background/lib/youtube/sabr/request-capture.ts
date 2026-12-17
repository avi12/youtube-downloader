import { required } from "@/lib/required";
import { clearPlayerSession, recordFrameSession, recordFrameVideo, recordPlayerSession } from "./player-session";
import { extractPoTokenFromBody } from "./po-token-extractor";
import { YOUTUBE_ORIGIN } from "@/lib/youtube/youtube-url";
import { z } from "@/lib/zod";
import { createGuard } from "@/lib/zod-guard";

export { extractPoTokenFromBody } from "./po-token-extractor";

export const OFFSCREEN_PLAYER_TAB_ID = -2;

const GOOGLEVIDEO_URL_PATTERN = "https://*.googlevideo.com/videoplayback*";
const WATCH_FRAME_URL_PATTERN = "https://www.youtube.com/watch*";

const capturedByTab = new Map<number, {
  body: number[];
  url: string;
  tabId: number;
  timestamp: number;
}>();

export function startSabrRequestCapture() {
  browser.webRequest.onBeforeRequest.addListener(
    handleSabrRequest,
    { urls: [GOOGLEVIDEO_URL_PATTERN] },
    ["requestBody"]
  );
  browser.webRequest.onBeforeRequest.addListener(
    details => {
      const isHiddenFrame = details.tabId < 0 && details.type === "sub_frame";
      if (isHiddenFrame) {
        recordFrameVideo(details);
      }

      return undefined;
    },
    {
      urls: [WATCH_FRAME_URL_PATTERN],
      types: ["sub_frame"]
    }
  );
  browser.tabs.onRemoved.addListener(tabId => capturedByTab.delete(tabId));
}

let onCaptureCallback: ((tabId: number) => void) | null = null;

export function onSabrBodyCaptured(callback: (tabId: number) => void) {
  onCaptureCallback = callback;
}

// Chrome names the requesting origin in `initiator`; Firefox names the requesting document in `originUrl`
const hasOriginUrl = createGuard(z.looseObject({ originUrl: z.string() }));

function getInitiatorOrigin(details: Browser.webRequest.OnBeforeRequestDetails) {
  if (details.initiator) {
    return details.initiator;
  }

  return hasOriginUrl(details) && URL.canParse(details.originUrl) ? new URL(details.originUrl).origin : null;
}

function handleSabrRequest(details: Browser.webRequest.OnBeforeRequestDetails) {
  const isBackgroundTab = details.tabId < 0;
  const isYouTubeInitiator = getInitiatorOrigin(details) === YOUTUBE_ORIGIN;
  const isOffscreenPlayer = isBackgroundTab && isYouTubeInitiator;
  const isExtensionRequest = isBackgroundTab && !isOffscreenPlayer;
  if (isExtensionRequest) {
    return undefined;
  }

  const captureTabId = isOffscreenPlayer ? OFFSCREEN_PLAYER_TAB_ID : details.tabId;

  const hasNoBody = !details.requestBody?.raw?.[0]?.bytes;
  if (hasNoBody) {
    return undefined;
  }

  const bodyBytes = new Uint8Array(required(required(required(required(details.requestBody).raw)[0]).bytes));
  if (isOffscreenPlayer) {
    recordFrameSession({
      frameId: details.frameId,
      url: details.url,
      body: bodyBytes
    });
  } else {
    recordPlayerSession({
      tabId: details.tabId,
      url: details.url,
      body: bodyBytes
    }).catch(() => {});
  }

  const previousData = capturedByTab.get(captureTabId);
  const isFirstCapture = !previousData;

  capturedByTab.set(captureTabId, {
    body: Array.from(bodyBytes),
    url: details.url,
    tabId: captureTabId,
    timestamp: Date.now()
  });

  const isPreviousPoToken = previousData
    ? Boolean(extractPoTokenFromBody(previousData.body))
    : false;

  const isPoTokenPresent = Boolean(extractPoTokenFromBody(Array.from(bodyBytes)));
  const isNewPoToken = isPoTokenPresent && !isPreviousPoToken;
  const shouldNotifyCapture = isFirstCapture || isNewPoToken;
  if (shouldNotifyCapture) {
    onCaptureCallback?.(captureTabId);
  }
}

export function getCapturedSabrData(tabId: number) {
  return capturedByTab.get(tabId) ?? getLatestCapturedSabrData();
}

function getLatestCapturedSabrData() {
  let latest: ReturnType<typeof capturedByTab.get>;

  for (const entry of capturedByTab.values()) {
    const isNewerEntry = !latest || entry.timestamp > latest.timestamp;
    if (isNewerEntry) {
      latest = entry;
    }
  }

  return latest ?? null;
}

export function clearCapturedSabrData(tabId: number) {
  capturedByTab.delete(tabId);
  clearPlayerSession(tabId);
}
