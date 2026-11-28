/// <reference lib="dom" />

export interface AttachmentGalleryLabels {
  prev: string;
  next: string;
  openPreview: string;
  openPreviewAria: string;
  imageNotLoaded: string;
  imageFetchFailed: string;
  imageTooLarge: string;
}

const DEFAULT_LABELS: AttachmentGalleryLabels = {
  prev: "上一张图片",
  next: "下一张图片",
  openPreview: "用预览打开",
  openPreviewAria: "用 macOS 预览打开当前图片",
  imageNotLoaded: "图片尚未加载",
  imageFetchFailed: "图片读取失败：",
  imageTooLarge: "图片大于 20 MB",
};

/** Extend the native attachment viewer; keep its original image, zoom, and close behavior. */
export function installAttachmentGallery(options: {
  owns(button: HTMLElement): boolean;
  open?(dataUrl: string): Promise<unknown>;
  showError(error: unknown): void;
  labels?: () => AttachmentGalleryLabels;
}) {
  const lifetime = new AbortController();
  let buttons: HTMLElement[] = [];
  let index = 0;
  let pending: HTMLElement | null = null;
  let controls: HTMLElement | null = null;
  let modal: HTMLElement | null = null;
  let sourceMessage: Element | null = null;
  let returnFocus: HTMLElement | null = null;
  const closeSelector = '[data-testid="attachment-lightbox-close"]';
  const getLabels = () => options.labels?.() ?? DEFAULT_LABELS;
  function go(step: number) {
    if (pending || buttons.length < 2 || !buttons.every((b) => b.isConnected)) return;
    const close = document.querySelector<HTMLElement>(closeSelector);
    if (!close) return;
    index = (index + step + buttons.length) % buttons.length;
    pending = buttons[index];
    close.click();
  }
  function button(label: string, text: string, action: () => void) {
    const element = document.createElement("button");
    element.type = "button";
    element.setAttribute("aria-label", label);
    element.title = label;
    element.textContent = text;
    Object.assign(element.style, {
      color: "white",
      background: "#27272a",
      border: "1px solid #ffffff30",
      borderRadius: "24px",
      padding: "10px 16px",
      font: "500 14px system-ui",
      cursor: "pointer",
      minHeight: "44px",
    });
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      action();
    });
    return element;
  }
  function update() {
    const viewer = document.querySelector<HTMLElement>('[data-testid="attachment-lightbox"]');
    if (!viewer) {
      controls?.remove();
      controls = null;
      modal = null;
      if (pending) {
        const next = pending;
        pending = null;
        if (next.isConnected && sourceMessage?.isConnected && options.owns(next)) next.click();
      } else if (returnFocus) {
        returnFocus.focus();
        returnFocus = null;
        buttons = [];
        sourceMessage = null;
      }
      return;
    }
    if (!sourceMessage?.isConnected || !buttons.length) return;
    if (buttons.length < 2 && !options.open) return;
    if (controls?.isConnected && modal === viewer) return;
    const labels = getLabels();
    controls?.remove();
    modal = viewer;
    controls = document.createElement("div");
    controls.dataset.testid = "link-hub-attachment-gallery";
    Object.assign(controls.style, {
      position: "fixed",
      bottom: "24px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      display: "flex",
      alignItems: "center",
      gap: "8px",
      maxWidth: "calc(100vw - 24px)",
      padding: "6px",
      borderRadius: "32px",
      background: "#111113ee",
      color: "white",
      boxShadow: "0 4px 24px #0006",
    });
    if (buttons.length > 1) {
      controls.append(button(labels.prev, "←", () => go(-1)));
      const count = document.createElement("span");
      count.textContent = `${index + 1} / ${buttons.length}`;
      count.style.cssText =
        "white-space:nowrap;font:13px system-ui;font-variant-numeric:tabular-nums;padding:0 6px";
      count.setAttribute("aria-live", "polite");
      controls.append(count, button(labels.next, "→", () => go(1)));
    }
    if (options.open) {
      const openInPreview = options.open;
      controls.append(
        button(labels.openPreviewAria, labels.openPreview, () => {
          if (!viewer.isConnected || !buttons[index]?.isConnected || !options.owns(buttons[index]))
            return;
          const image = viewer.querySelector<HTMLImageElement>("img");
          if (!image?.src) {
            options.showError(new Error(labels.imageNotLoaded));
            return;
          }
          const url = image.src;
          const openButton = controls?.lastElementChild as HTMLButtonElement;
          openButton.disabled = true;
          void (async () => {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`${labels.imageFetchFailed}${response.status}`);
            const blob = await response.blob();
            if (blob.size > 20 * 1024 * 1024) throw new Error(labels.imageTooLarge);
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            });
            await openInPreview(dataUrl);
          })()
            .catch(options.showError)
            .finally(() => {
              openButton.disabled = false;
            });
        }),
      );
    }
    // Mount inside the native modal so its focus trap includes our buttons.
    viewer.parentElement!.append(controls);
  }
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const frame = target?.closest<HTMLElement>('[role="button"]');
      const message = frame?.closest('[data-testid="user-message"]');
      if (!frame || !message || !frame.querySelector("img") || !options.owns(frame)) return;
      // Native attachment frames share a dedicated image row, separate from file attachments.
      buttons = Array.from(frame.parentElement!.children).filter(
        (el): el is HTMLElement =>
          el instanceof HTMLElement &&
          el.getAttribute("role") === "button" &&
          !!el.querySelector("img"),
      );
      index = buttons.indexOf(frame);
      sourceMessage = message;
      returnFocus = frame;
    },
    { capture: true, signal: lifetime.signal },
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        !controls?.isConnected ||
        !["ArrowLeft", "ArrowRight"].includes(event.key) ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      go(event.key === "ArrowLeft" ? -1 : 1);
    },
    { capture: true, signal: lifetime.signal },
  );
  const observer = new MutationObserver(update);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    lifetime.abort();
    observer.disconnect();
    controls?.remove();
  };
}
