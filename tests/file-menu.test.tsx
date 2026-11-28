import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { fileMenuEvent, install } from "../client/web";
import type { BrowserHost } from "../client/host";
import type { App } from "../shared/open-with";

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
  url: "https://paseo.test/",
});
for (const key of [
  "window",
  "document",
  "location",
  "Node",
  "Element",
  "HTMLElement",
  "MouseEvent",
  "CustomEvent",
  "MutationObserver",
  "getComputedStyle",
  "AbortController",
  "navigator",
  "innerWidth",
  "innerHeight",
] as const)
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });

const ownServerId = "local host";
Object.defineProperty(dom.window.Element.prototype, "getClientRects", {
  value(this: Element) {
    if (!this.isConnected || this.closest('[hidden], [inert], [aria-hidden="true"]')) return [];
    let node: Element | null = this;
    while (node) {
      if ((node as HTMLElement).style?.display === "none") return [];
      node = node.parentElement;
    }
    return [{ left: 0, top: 0, width: 100, height: 100 }];
  },
  configurable: true,
});
const clipboard: string[] = [];
Object.defineProperty(navigator, "clipboard", {
  value: {
    writeText: async (text: string) => {
      clipboard.push(text);
    },
  },
  configurable: true,
});

let documentByPane: Record<
  string,
  { serverId: string; workspaceId: string; documentPath: string } | null
> = {};
let fileWindowDoc: { serverId: string; workspaceId: string; documentPath: string } | null = null;

const host: BrowserHost = {
  source: () => null,
  classify: () => ({ kind: "passive" }),
  modifierKey: "meta",
  prepare: () => null,
  open: () => {},
  prepareDocument: (paneId) => {
    const entry = documentByPane[paneId];
    if (!entry) return null;
    const slash = entry.documentPath.lastIndexOf("/");
    return {
      serverId: entry.serverId,
      workspaceId: entry.workspaceId,
      workspaceKey: entry.workspaceId,
      workspaceRoot: "/project",
      paneId,
      documentPath: entry.documentPath,
      documentDirectory: slash > 0 ? entry.documentPath.slice(0, slash) : "/",
    };
  },
  prepareFileWindow: () => {
    if (!fileWindowDoc) return null;
    const slash = fileWindowDoc.documentPath.lastIndexOf("/");
    return {
      serverId: fileWindowDoc.serverId,
      workspaceId: fileWindowDoc.workspaceId,
      workspaceKey: fileWindowDoc.workspaceId,
      workspaceRoot: "/project",
      paneId: "file-window",
      documentPath: fileWindowDoc.documentPath,
      documentDirectory: slash > 0 ? fileWindowDoc.documentPath.slice(0, slash) : "/",
    };
  },
};

const calls: { path: string; action: string; appId?: string }[] = [];
const errors: unknown[] = [];
const opened: string[] = [];
let compatible: string[] = [];
let current = true;
let dispose = () => {};

function controller(options: { fileAction?: boolean; compatibleApps?: boolean } = {}) {
  return install({
    isWeb: true,
    ownServerId: async () => ownServerId,
    discover: async () => host,
    readPreferences: async () => ({}) as never,
    ...(options.fileAction === false
      ? {}
      : {
          fileAction: async (input) => {
            calls.push(input as { path: string; action: string; appId?: string });
            if (input.action === "resolve") return { ok: true, path: input.path, isDirectory: false };
            return { ok: true, path: input.path, isDirectory: false };
          },
        }),
    ...(options.compatibleApps
      ? {
          compatibleApps: async () => {
            if (!compatible.length) throw new Error("no apps");
            return compatible.map(
              (name): App => ({
                id: name.toLowerCase(),
                preset: "editor",
                name,
                enabled: true,
                icon: "AppWindow",
                command: `/Applications/${name}.app`,
                args: "",
                defaults: { name, icon: "AppWindow", command: "", args: "" },
              }),
            );
          },
        }
      : {}),
    openExternal: async () => {},
    errorText: () => ({ failure: "Link action failed", dismiss: "Dismiss" }),
  });
}

function fixture(path = "/project/资料/中文 report.md", serverId = ownServerId) {
  const pane = document.createElement("div");
  pane.dataset.testid = "workspace-pane-right";
  const bar = document.createElement("div");
  bar.dataset.testid = "file-panel-bar";
  const button = document.createElement("button");
  button.dataset.testid = "file-open-new-window";
  button.textContent = "打开方式";
  bar.append(button);
  pane.append(bar);
  document.body.append(pane);
  return { pane, bar, button, path, serverId };
}

function dispatch(
  button: HTMLElement,
  detail: Record<string, unknown> = {},
  serverId = ownServerId,
  path = "/project/资料/中文 report.md",
) {
  const event = new CustomEvent(fileMenuEvent, {
    bubbles: true,
    cancelable: true,
    detail: {
      serverId,
      workspaceId: "/project",
      path,
      canOpenNewWindow: true,
      openWindow: () => {
        opened.push(path);
      },
      isCurrent: () => current,
      ...detail,
    },
  });
  button.dispatchEvent(event);
  return event;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function items() {
  await tick();
  return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
}
const labels = (list: HTMLButtonElement[]) =>
  list.map((item) => item.querySelector("span")!.textContent);

beforeEach(async () => {
  dispose();
  document.body.replaceChildren();
  calls.length = 0;
  errors.length = 0;
  opened.length = 0;
  compatible = [];
  current = true;
  documentByPane = {};
  fileWindowDoc = null;
  delete (window as { paseoDesktop?: unknown }).paseoDesktop;
  dispose = controller({ compatibleApps: true });
  await tick();
});
after(() => {
  dispose();
  dom.window.close();
});

test("toolbar menu keeps the planned order and ends with the new-window action", async () => {
  const { button } = fixture();
  const event = dispatch(button);
  assert.equal(event.defaultPrevented, true);
  const menu = document.querySelector('[data-testid="link-hub-menu"]')!;
  assert.equal(menu.getAttribute("role"), "menu");
  assert.deepEqual(labels(await items()), [
    "默认应用程序",
    "其他打开方式",
    "复制文件",
    "复制文件路径",
    "在 Finder 中显示",
    "隔空投送 (AirDrop)",
    "共享…",
    "在新窗口中打开",
  ]);
  assert.equal(menu.querySelectorAll('[role="separator"]').length, 3);
  assert.equal(document.activeElement!.querySelector("span")!.textContent, "默认应用程序");
  const last = (await items()).at(-1)!;
  last.click();
  assert.deepEqual(opened, ["/project/资料/中文 report.md"]);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});

test("file actions submit the resolved path to the shared file RPC", async () => {
  const { button } = fixture();
  dispatch(button);
  let rows = await items();
  rows[0].click();
  await tick();
  assert.deepEqual(calls.at(-1), {
    path: "/project/资料/中文 report.md",
    action: "open",
  });
  dispatch(button);
  rows = await items();
  rows[2].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path: "/project/资料/中文 report.md", action: "copy-file" });
  dispatch(button);
  rows = await items();
  rows[3].click();
  await tick();
  assert.deepEqual(clipboard.at(-1), "/project/资料/中文 report.md");
  dispatch(button);
  rows = await items();
  rows[4].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path: "/project/资料/中文 report.md", action: "reveal" });
  dispatch(button);
  rows = await items();
  rows[5].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path: "/project/资料/中文 report.md", action: "airdrop" });
  dispatch(button);
  rows = await items();
  rows[6].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path: "/project/资料/中文 report.md", action: "share" });
  assert.deepEqual(errors, []);
});

test("other applications come from the existing compatibility query", async () => {
  compatible = ["Preview", "TextEdit"];
  const { button } = fixture();
  dispatch(button);
  const rows = await items();
  rows[1].click();
  await tick();
  const submenu = document.querySelector('[data-testid="link-hub-apps-menu"]')!;
  assert.deepEqual(
    [...submenu.querySelectorAll('[role="menuitem"]')].map(
      (item) => item.querySelector("span")!.textContent,
    ),
    ["Preview", "TextEdit"],
  );
  (submenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[1] as HTMLButtonElement).click();
  await tick();
  assert.deepEqual(calls.at(-1), {
    path: "/project/资料/中文 report.md",
    action: "app",
    appId: "textedit",
  });
});

test("two preview panes never share their target file", async () => {
  const left = fixture("/project/left.md");
  const right = fixture("/project/right.md");
  dispatch(left.button, {}, ownServerId, "/project/left.md");
  let rows = await items();
  rows[0].click();
  await tick();
  assert.equal(calls.at(-1)!.path, "/project/left.md");
  dispatch(right.button, {}, ownServerId, "/project/right.md");
  rows = await items();
  rows[0].click();
  await tick();
  assert.equal(calls.at(-1)!.path, "/project/right.md");
});

test("a stale pane target blocks the action and reports the change", async () => {
  const { button } = fixture();
  dispatch(button);
  const rows = await items();
  current = false;
  rows[0].click();
  await tick();
  assert.equal(calls.filter((call) => call.action !== "resolve").length, 0);
  assert.match(document.querySelector('[role="alert"]')!.textContent!, /源聊天或链接已改变/);
});

test("another host's pane is left to the host fallback", async () => {
  const { button } = fixture();
  const event = dispatch(button, {}, "remote host");
  assert.equal(event.defaultPrevented, false);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});

test("without a file RPC the event is not claimed", async () => {
  dispose();
  dispose = controller({ fileAction: false });
  await tick();
  const { button } = fixture();
  const event = dispatch(button);
  assert.equal(event.defaultPrevented, false);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});

test("Escape closes the menu and returns focus to the toolbar button", async () => {
  const { button } = fixture();
  document.body.append(button);
  button.focus();
  dispatch(button);
  await items();
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
  assert.equal(document.activeElement, button);
  dispatch(button);
  await items();
  document.body.dispatchEvent(
    new dom.window.MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
  );
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});

function imageFixture(
  options: { paneId?: string; inFileWindow?: boolean; path?: string; serverId?: string } = {},
) {
  const path = options.path ?? "/project/素材/封面.png";
  const serverId = options.serverId ?? ownServerId;
  const container = document.createElement("div");
  if (options.inFileWindow) {
    container.dataset.testid = "file-window";
    fileWindowDoc = { serverId, workspaceId: "/project", documentPath: path };
  } else {
    const paneId = options.paneId ?? "right";
    container.dataset.testid = `workspace-pane-${paneId}`;
    documentByPane[paneId] = { serverId, workspaceId: "/project", documentPath: path };
  }
  const preview = document.createElement("div");
  preview.dataset.testid = "image-file-preview";
  const canvas = document.createElement("div");
  canvas.dataset.testid = "image-file-preview-canvas";
  const img = document.createElement("img");
  img.src = "blob:https://paseo.test/cover";
  canvas.append(img);
  const toolbar = document.createElement("div");
  toolbar.dataset.testid = "zoomable-viewport-toolbar";
  const zoomButton = document.createElement("div");
  zoomButton.setAttribute("role", "button");
  toolbar.append(zoomButton);
  preview.append(canvas, toolbar);
  container.append(preview);
  document.body.append(container);
  return { container, preview, canvas, img, toolbar, path };
}

test("image file preview gets an open-with toolbar button with Finder and new-window actions", async () => {
  const newWindows: unknown[] = [];
  (window as { paseoDesktop?: unknown }).paseoDesktop = {
    window: {
      openNew: async (input: unknown) => {
        newWindows.push(input);
      },
    },
  };
  const { toolbar, path } = imageFixture();
  await tick();
  const trigger = toolbar.querySelector<HTMLButtonElement>(
    '[data-testid="link-hub-image-open-menu"]',
  );
  assert.ok(trigger);
  assert.equal(trigger.getAttribute("aria-haspopup"), "menu");
  trigger.click();
  let rows = await items();
  assert.deepEqual(labels(rows), [
    "默认应用程序",
    "其他打开方式",
    "复制图片文件",
    "复制图片路径",
    "在 Finder 中显示",
    "隔空投送 (AirDrop)",
    "共享…",
    "在新窗口中打开",
  ]);
  rows[4].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path, action: "reveal" });

  trigger.click();
  rows = await items();
  rows[5].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path, action: "airdrop" });

  trigger.click();
  rows = await items();
  rows[6].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path, action: "share" });

  trigger.click();
  rows = await items();
  rows[7].click();
  await tick();
  assert.deepEqual(newWindows, [
    { fileTarget: { serverId: ownServerId, workspaceId: "/project", path } },
  ]);

  dispose();
  assert.equal(toolbar.querySelector('[data-testid="link-hub-image-open-menu"]'), null);
});

test("right-clicking an image preview opens the Link Hub menu for both img and canvas", async () => {
  const { img, canvas, path } = imageFixture();
  await tick();

  const imgEvent = new dom.window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 120,
    clientY: 160,
  });
  img.dispatchEvent(imgEvent);
  assert.equal(imgEvent.defaultPrevented, true);
  let rows = await items();
  assert.deepEqual(labels(rows), [
    "默认应用程序",
    "其他打开方式",
    "复制图片文件",
    "复制图片路径",
    "在 Finder 中显示",
    "隔空投送 (AirDrop)",
    "共享…",
  ]);
  rows[4].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path, action: "reveal" });

  const canvasEvent = new dom.window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 40,
    clientY: 50,
  });
  canvas.dispatchEvent(canvasEvent);
  assert.equal(canvasEvent.defaultPrevented, true);
  rows = await items();
  rows[5].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path, action: "airdrop" });

  canvas.dispatchEvent(
    new dom.window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 50,
    }),
  );
  rows = await items();
  rows[3].click();
  await tick();
  assert.equal(clipboard.at(-1), path);
});

test("image preview on another host does not inject toolbar button or claim contextmenu", async () => {
  const { toolbar, img } = imageFixture({ serverId: "remote host" });
  await tick();
  assert.equal(toolbar.querySelector('[data-testid="link-hub-image-open-menu"]'), null);
  const event = new dom.window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 100,
  });
  img.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});

test("image preview menu rejects stale target when the active tab switches", async () => {
  const { toolbar } = imageFixture({ paneId: "right", path: "/project/a.png" });
  await tick();
  const trigger = toolbar.querySelector<HTMLButtonElement>(
    '[data-testid="link-hub-image-open-menu"]',
  )!;
  trigger.click();
  const rows = await items();
  documentByPane.right = {
    serverId: ownServerId,
    workspaceId: "/project",
    documentPath: "/project/b.png",
  };
  rows[4].click();
  await tick();
  assert.equal(calls.filter((call) => call.action !== "resolve").length, 0);
  assert.match(document.querySelector('[role="alert"]')!.textContent!, /源聊天或链接已改变/);
});

test("standalone file-window image preview provides Finder menu without new-window item", async () => {
  (window as { paseoDesktop?: unknown }).paseoDesktop = {
    window: { openNew: async () => {} },
  };
  const { toolbar, path } = imageFixture({ inFileWindow: true, path: "/project/封面.png" });
  await tick();
  const trigger = toolbar.querySelector<HTMLButtonElement>(
    '[data-testid="link-hub-image-open-menu"]',
  );
  assert.ok(trigger);
  trigger.click();
  const rows = await items();
  assert.deepEqual(labels(rows), [
    "默认应用程序",
    "其他打开方式",
    "复制图片文件",
    "复制图片路径",
    "在 Finder 中显示",
    "隔空投送 (AirDrop)",
    "共享…",
  ]);
  rows[4].click();
  await tick();
  assert.deepEqual(calls.at(-1), { path, action: "reveal" });
});
