import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { installAttachmentGallery } from "../client/attachment-gallery";
import { decodeAttachmentImage } from "../server/attachment-image";

test("attachment gallery groups one message, wraps, supports keys, restores focus and cleans up", async () => {
  const dom = new JSDOM('<body><div data-testid="user-message"><div><div role="button" tabindex="0"><img src="a.png"></div><div role="button" tabindex="0"><img src="b.png"></div></div></div></body>', { url: "http://localhost" });
  const { window } = dom;
  for (const name of ["document", "Element", "HTMLElement", "MutationObserver", "AbortController"] as const) Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
  const frames = Array.from(window.document.querySelectorAll<HTMLElement>('[role="button"]'));
  let shown = -1;
  for (const [i, frame] of frames.entries()) frame.onclick = () => {
    shown = i;
    const root = window.document.createElement("div");
    root.innerHTML = '<div data-testid="attachment-lightbox"><img src="data:image/png;base64,iVBORw0KGgo="></div><button data-testid="attachment-lightbox-close">Close</button>';
    root.querySelector("button")!.onclick = () => root.remove();
    window.document.body.append(root);
  };
  const cleanup = installAttachmentGallery({ owns: () => true, open: async () => {}, showError: (e) => { throw e; } });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  frames[0].click(); await tick();
  assert.match(window.document.body.textContent!, /1 \/ 2/);
  (window.document.querySelector('[aria-label="下一张图片"]') as HTMLElement).click(); await tick();
  assert.equal(shown, 1);
  assert.match(window.document.body.textContent!, /2 \/ 2/);
  window.document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); await tick();
  assert.equal(shown, 0);
  (window.document.querySelector('[data-testid="attachment-lightbox-close"]') as HTMLElement).click(); await tick();
  assert.equal(window.document.activeElement, frames[0]);
  frames[1].click(); await tick(); cleanup();
  assert.equal(window.document.querySelector('[data-testid="link-hub-attachment-gallery"]'), null);
  dom.window.close();
});

test("image opening rejects non-images and mismatched MIME", () => {
  assert.throws(() => decodeAttachmentImage("data:text/html;base64,SGk="));
  assert.throws(() => decodeAttachmentImage("data:image/png;base64,SGk="));
  assert.equal(decodeAttachmentImage("data:image/png;base64,iVBORw0KGgo=").extension, "png");
});
