/// <reference lib="dom" />
import type { DocumentContext } from "./host";

const PREVIEW = '[data-testid="image-file-preview"]';
const TOOLBAR = '[data-testid="zoomable-viewport-toolbar"]';
const BUTTON = '[data-testid="link-hub-image-open-menu"]';

/**
 * Paseo's built-in image file panel renders ZoomableImage without TextFileToolbar's
 * OpenFileMenuButton. Mount a matching trigger inside its viewport toolbar.
 */
export function installImageToolbar(options: {
  resolve(preview: HTMLElement): DocumentContext | null;
  label(): string;
  openMenu(button: HTMLButtonElement, preview: HTMLElement): void;
}) {
  const buttons = new Set<HTMLButtonElement>();

  function styleFromToolbar(toolbar: HTMLElement) {
    const sibling = toolbar.querySelector<HTMLElement>('[role="button"]');
    const bg = sibling ? getComputedStyle(sibling).backgroundColor : "";
    const iconStroke = sibling?.querySelector("svg")?.getAttribute("stroke") ?? "";
    const color =
      iconStroke && iconStroke !== "none" && iconStroke !== "currentColor"
        ? iconStroke
        : sibling
          ? getComputedStyle(sibling).color
          : "";
    return {
      background:
        bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)
          ? bg
          : "color-mix(in srgb, currentColor 14%, Canvas)",
      color: color || "currentColor",
    };
  }

  function removeButton(existing: HTMLButtonElement | null) {
    if (existing && buttons.has(existing)) {
      buttons.delete(existing);
      existing.remove();
    }
  }

  function update() {
    for (const preview of Array.from(document.querySelectorAll<HTMLElement>(PREVIEW))) {
      const toolbar = preview.querySelector<HTMLElement>(TOOLBAR);
      const existing = toolbar?.querySelector<HTMLButtonElement>(BUTTON) ?? null;
      const context = options.resolve(preview);
      if (!toolbar || !context) {
        removeButton(existing);
        continue;
      }
      if (existing) continue;

      const label = options.label();
      const palette = styleFromToolbar(toolbar);
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.testid = "link-hub-image-open-menu";
      button.title = label;
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-haspopup", "menu");

      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("width", "15");
      icon.setAttribute("height", "15");
      icon.setAttribute("fill", "none");
      icon.setAttribute("stroke", "currentColor");
      icon.setAttribute("stroke-width", "2");
      icon.setAttribute("stroke-linecap", "round");
      icon.setAttribute("stroke-linejoin", "round");
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML =
        '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>';
      button.append(icon);

      Object.assign(button.style, {
        flexShrink: "0",
        width: "28px",
        height: "28px",
        padding: "0",
        border: "0",
        borderRadius: "6px",
        background: palette.background,
        color: palette.color,
        opacity: "0.85",
        cursor: "pointer",
        pointerEvents: "auto",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      });
      button.addEventListener("mouseenter", () => {
        button.style.opacity = "1";
      });
      button.addEventListener("mouseleave", () => {
        button.style.opacity = "0.85";
      });
      button.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        options.openMenu(button, preview);
      });

      toolbar.append(button);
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
