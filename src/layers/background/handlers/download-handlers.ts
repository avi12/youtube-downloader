import { initIframeReadyListener, registerPopupDownloadHandler } from "@/layers/background/download/iframe-downloader";
import { cancelVideoDownloads } from "./download/cancel-download";
import { registerFinishHandlers } from "./download/finish-download";
import { registerProgressHandlers } from "./download/progress-messages";
import { registerStartHandlers } from "./download/start-download";
import { registerPlaylistDownloadHandler } from "./playlist-download-handler";
import { registerProxyFetchHandler } from "./proxy-fetch-handler";
import { MessageType, onMessage } from "@/lib/messaging/messaging";

export function registerDownloadHandlers() {
  initIframeReadyListener();
  registerPopupDownloadHandler();
  registerProxyFetchHandler();
  registerPlaylistDownloadHandler();
  registerStartHandlers();
  registerFinishHandlers();
  registerProgressHandlers();
  onMessage(MessageType.Keepalive, () => {});
  onMessage(MessageType.CancelDownload, async ({ data }) => {
    await cancelVideoDownloads(data.videoIds);
  });
}
