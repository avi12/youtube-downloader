import { isHtmlElement } from "@/lib/dom-guards";
import { CrossWorldMessage, crossWorldMessenger } from "@/lib/messaging/cross-world-messenger";
import type { ButtonA11y, ButtonViewModelData, YtIconName } from "@/types";

export { attachSettingsOptions, DATA_SETTINGS_OPTIONS_ID_ATTR, isYtdSettingsOptionsRenderer } from "./polymer-settings-options";

export function attachIcon(icon: YtIconName) {
  return (elTarget: Element) => {
    if (!isHtmlElement(elTarget)) {
      return;
    }

    requestAnimationFrame(() => {
      const isConnected = elTarget.isConnected;
      if (isConnected) {
        elTarget.setAttribute("icon", icon);
      }
    });
  };
}

export const DATA_BUTTON_ID_ATTR = "data-ytdl-button-id";

export const PAPER_PROGRESS_THEME = {
  "--paper-progress-active-color": "var(--yt-sys-color-baseline--call-to-action, rgb(62 166 255))",
  "--paper-progress-container-color": "transparent"
};

export function applyPolymerCustomStyles({ element, styles }: {
  element: Element;
  styles: Record<string, string>;
}) {
  if (!isHtmlElement(element)) {
    return;
  }

  for (const [property, value] of Object.entries(styles)) {
    element.style.setProperty(property, value);
  }
}

export function sendButtonData({ elButton, data, a11y }: {
  elButton: Element;
  a11y?: ButtonA11y;
  data: ButtonViewModelData;
}) {
  crossWorldMessenger.sendMessage(CrossWorldMessage.SetButtonData, {
    selector: `[${DATA_BUTTON_ID_ATTR}="${elButton.getAttribute(DATA_BUTTON_ID_ATTR)}"]`,
    data,
    a11y
  }).catch(() => {});
}

