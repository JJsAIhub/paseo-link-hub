/// <reference lib="dom" />
import type { BrowserHost, HtmlIntent } from "./host";

const BUTTON = '[data-testid="link-hub-html-open-browser"]';

/** The native HTML file pane has no public toolbar contribution API in Paseo 0.15. */
export function installHtmlToolbar(options: {
  host: BrowserHost;
  owns?(intent: HtmlIntent): boolean;
  open(intent: HtmlIntent): Promise<unknown>;
  showError(error: unknown): void;
  label?: () => string;
}) {
  const buttons = new Set<HTMLButtonElement>();
  function update() {
    for (const bar of Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="file-panel-bar"]'),
    )) {
      const pane = bar.closest('[data-testid^="workspace-pane-"]');
      const paneId = pane?.getAttribute("data-testid")?.slice("workspace-pane-".length);
      const resolved = paneId ? options.host.prepareHtmlFile?.(paneId, location.pathname) : null;
      const intent = resolved && (options.owns?.(resolved) ?? true) ? resolved : null;
      const existing = bar.querySelector<HTMLButtonElement>(BUTTON);
      if (!intent || bar.closest('[hidden], [inert], [aria-hidden="true"]')) {
        if (existing && buttons.has(existing)) {
          buttons.delete(existing);
          existing.remove();
        }
        continue;
      }
      const modes = bar.querySelector('[data-testid="file-preview-mode"]');
      if (!modes || existing) continue;
      const title = options.label?.() ?? "Open saved HTML in system browser";
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.testid = "link-hub-html-open-browser";
      button.title = title;
      button.setAttribute("aria-label", title);
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("width", "16");
      icon.setAttribute("height", "16");
      icon.setAttribute("fill", "none");
      icon.setAttribute("stroke", "currentColor");
      icon.setAttribute("stroke-width", "1.8");
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML =
        '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" stroke-linecap="round" stroke-linejoin="round"/>';
      button.append(icon);
      const label = Array.from(modes.querySelectorAll<HTMLElement>("*")).find(
        (element) => element.childElementCount === 0 && element.textContent,
      );
      Object.assign(button.style, {
        flexShrink: "0",
        width: "28px",
        height: "28px",
        padding: "0",
        border: "0",
        borderRadius: "6px",
        background: "transparent",
        color: label ? getComputedStyle(label).color : "inherit",
        opacity: "0.7",
        cursor: "pointer",
        fontSize: "21px",
        lineHeight: "1",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      });
      button.addEventListener("mouseenter", () => {
        button.style.background = "#8882";
      });
      button.addEventListener("mouseleave", () => {
        button.style.background = "transparent";
      });
      button.addEventListener("click", () => {
        const current = options.host.prepareHtmlFile?.(paneId!, location.pathname);
        if (current && (options.owns?.(current) ?? true))
          void options.open(current).catch(options.showError);
      });
      modes.after(button);
      buttons.add(button);
    }
    for (const button of buttons) if (!button.isConnected) buttons.delete(button);
  }
  const observer = new MutationObserver(update);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-selected", "aria-hidden", "hidden", "inert"],
  });
  update();
  return () => {
    observer.disconnect();
    for (const button of buttons) button.remove();
    buttons.clear();
  };
}
