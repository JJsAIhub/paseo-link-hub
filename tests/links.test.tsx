import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  createFallbackHost,
  createHost,
  resolveContextModuleIds,
  resolveModuleIds,
  type BrowserHost,
} from "../client/host";
import { install } from "../client/web";
import { installHtmlToolbar } from "../client/html-toolbar";
import { valuesSchema, type LinkPreferences } from "../shared/preferences";
import { ids, nativeLinkRenderer, nativePureModules, source } from "../scripts/native";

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
  "HTMLAnchorElement",
  "MouseEvent",
  "MutationObserver",
  "getComputedStyle",
  "AbortController",
  "navigator",
  "innerWidth",
  "innerHeight",
] as const)
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Object.defineProperty(dom.window.Element.prototype, "getClientRects", {
  value() {
    return this.closest("[data-invisible]") ? [] : [{ width: 100, height: 20 }];
  },
});
const root = createRoot(document.getElementById("root")!);
const pure = nativePureModules();
const NativeLink = nativeLinkRenderer();
const serverId = "remote host";
const workspaceId = "/project/编码 workspace";
const workspaceKey = "directory-key";
const route = `/h/${encodeURIComponent(serverId)}/workspace/b64_${Buffer.from(workspaceId).toString("base64url")}`;
let externalCalls = 0;
let settings = valuesSchema.parse({});
let settingsReader: () => Promise<LinkPreferences> = async () => settings;
const openedExternal: string[] = [];
const openedHtml: { workspaceId: string; path: string }[] = [];
Object.defineProperty(navigator, "clipboard", {
  value: { writeText: async () => {} },
  configurable: true,
});
function controller(discover: (signal: AbortSignal) => Promise<BrowserHost>) {
  return install({
    isWeb: true,
    ownServerId: async () => serverId,
    discover,
    readPreferences: () => settingsReader(),
    fileAction: async ({ path }) => ({ ok: true, path, isDirectory: false }),
    openExternal: async (url) => {
      openedExternal.push(url);
    },
    openHtml: async (intent) => {
      openedHtml.push(intent);
    },
    errorText: () => ({ failure: "Link opening failed", dismiss: "Dismiss" }),
  });
}
let dispose = () => {};
let cleanup: (() => void)[] = [];
const oldError = console.error;
const oldWarn = console.warn;
const diagnostics: unknown[][] = [];
console.error = (...args: unknown[]) => {
  diagnostics.push(args);
};
console.warn = (...args: unknown[]) => {
  diagnostics.push(args);
};

function fixture(
  options: {
    href?: string;
    text?: string;
    unwrap?: boolean;
    download?: boolean;
    assistant?: boolean;
    invisible?: boolean;
    selectedAgent?: string;
    legacy?: boolean;
    inlineCode?: boolean;
  } = {},
) {
  const text = options.text ?? "Open docs";
  const onLinkPress = () => {
    externalCalls++;
  };
  const link = options.legacy ? (
    <a
      href={options.href ?? "https://example.com/docs"}
      style={{ display: "contents" }}
      data-paseo-markdown-unwrap={options.unwrap ? "true" : undefined}
      download={options.download ? "" : undefined}
      onClickCapture={(event) => event.preventDefault()}
    >
      <span
        role="link"
        tabIndex={0}
        onClick={(event) => {
          event.stopPropagation();
          if (!event.altKey) onLinkPress();
        }}
      >
        {text}
      </span>
    </a>
  ) : (
    <span>
      <NativeLink
        node={{
          attributes: {
            url: options.href ?? "https://example.com/docs",
            ...(options.unwrap ? { recognizedLink: "true" } : {}),
          },
          children: [{ type: options.inlineCode ? "Code" : "Text" }],
        }}
        style={{}}
        callbacks={{ onLinkPress }}
        capabilities={{
          renderers: {
            link: ({
              anchorProps,
              children,
            }: {
              anchorProps: React.ComponentProps<"a">;
              children: React.ReactNode;
            }) => (
              <a {...anchorProps} download={options.download ? "" : undefined}>
                {children}
              </a>
            ),
          },
        }}
        renderChildren={() => (options.inlineCode ? <code>{text}</code> : text)}
      />
    </span>
  );
  function pane(id: string, agentId: string, content: React.ReactNode) {
    return (
      <div data-testid={`workspace-pane-${id}`}>
        <button data-testid={`workspace-tab-agent_${agentId}`} aria-selected="true">
          Chat
        </button>
        <div
          data-testid="agent-chat-scroll"
          data-invisible={options.invisible ? "true" : undefined}
        >
          <div data-history-row-id="row" data-message-id="message">
            <div>
              <div data-testid={options.assistant === false ? "user-message" : "assistant-message"}>
                {content}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
  act(() =>
    root.render(
      <>
        {pane("left", options.selectedAgent ?? "agent-left", link)}
        {pane("right", "agent-right", <span>Another chat</span>)}
      </>,
    ),
  );
}
function runtime(mac = true) {
  const panes = new Map(
    ["left", "right"].map((id) => [
      id,
      {
        id,
        focusedTabId: `tab-${id}`,
        tabs: [{ tabId: `tab-${id}`, target: { kind: "agent", agentId: `agent-${id}` } }],
      },
    ]),
  );
  const workspaces = new Map([
    [workspaceKey, { id: workspaceId, workspaceDirectory: "/project/root" }],
  ]);
  const agents = new Map(
    ["left", "right"].map((id) => [`agent-${id}`, { id: `agent-${id}`, workspaceId }]),
  );
  const directory = {
    workspaces,
    agents,
    hasHydratedWorkspaces: true,
    hasWorkspaceDirectorySnapshot: true,
  };
  const state = {
    ensureSidePane: () => "right",
    splitPaneEmpty: () => "right",
    layoutByWorkspace: { [`${serverId}:${workspaceKey}`]: { root: panes, focusedPaneId: "right" } },
  };
  const records = new Map<string, unknown>();
  const calls: unknown[] = [];
  let hydrated = true;
  let failure: "none" | "create" | "navigate" | "placement" = "none";
  const modules = new Map(pure);
  modules.set(ids.platform, { getIsElectron: () => true, getIsElectronMac: () => mac });
  modules.set(ids.sessions, {
    useSessionStore: { getState: () => ({ sessions: { [serverId]: directory } }) },
  });
  modules.set(ids.layout, {
    useWorkspaceLayoutStore: { getState: () => state, persist: { hasHydrated: () => hydrated } },
    findPaneById: (root: Map<string, unknown>, id: string) => root.get(id),
  });
  modules.set(ids.browser, {
    createWorkspaceBrowser: ({ initialUrl }: { initialUrl: string }) => {
      calls.push({ create: initialUrl });
      if (failure === "create") throw new Error("create failed");
      const record = { browserId: `created-${records.size}`, url: initialUrl };
      records.set(record.browserId, record);
      return record;
    },
    getBrowserRecord: (id: string) => records.get(id),
  });
  modules.set(ids.navigation, {
    navigateToWorkspace: (request: {
      serverId: string;
      workspaceId: string;
      target: { kind: "browser"; browserId: string } | { kind: "file"; path: string };
      placement: { mode: string; paneId: string };
    }) => {
      calls.push(request);
      if (failure === "navigate") throw new Error("navigation failed");
      if (failure !== "placement") {
        assert.equal(request.serverId, serverId);
        assert.equal(request.workspaceId, workspaceKey);
        assert.deepEqual(request.placement, { mode: "pane", paneId: "right" });
        assert.equal(panes.get("left")!.focusedTabId, "tab-left");
        const selected = panes.get(request.placement.paneId)!;
        const tabId = request.target.kind === "file" ? request.target.path : request.target.browserId;
        Object.assign(selected, {
          focusedTabId: tabId,
          tabs: [{ tabId, target: request.target }],
        });
      }
    },
  });
  return {
    host: createHost((id) => modules.get(id), ids),
    calls,
    directory,
    state,
    panes,
    records,
    setFailure: (value: typeof failure) => {
      failure = value;
    },
    unhydrate: () => {
      hydrated = false;
    },
  };
}
async function start(host: BrowserHost) {
  dispose = controller(async () => host);
  await new Promise((resolve) => setImmediate(resolve));
}
async function click(options: MouseEventInit = {}) {
  const target = document.querySelector('a code, a [role="link"], a')!;
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...options });
  act(() => {
    target.dispatchEvent(event);
  });
  await new Promise((resolve) => setImmediate(resolve));
  return event;
}
beforeEach(() => {
  dispose();
  cleanup.forEach((fn) => fn());
  cleanup = [];
  externalCalls = 0;
  settings = valuesSchema.parse({});
  settingsReader = async () => settings;
  openedExternal.length = 0;
  openedHtml.length = 0;
  diagnostics.length = 0;
  dom.window.history.replaceState({}, "", route);
  fixture();
});
after(() => {
  dispose();
  act(() => root.unmount());
  dom.window.close();
  console.error = oldError;
  console.warn = oldWarn;
});

test("HTML toolbar opens the active file, tracks switches and removes its button on cleanup", async () => {
  const rt = runtime();
  Object.assign(rt.panes.get("right")!, {
    tabs: [{ tabId: "tab-right", target: { kind: "file", path: "/private/tmp/中文 demo.html" } }],
  });
  assert.equal(rt.host.prepareHtmlFile!("right", route)?.path, "/private/tmp/中文 demo.html");
  await act(async () =>
    root.render(
      <div data-testid="workspace-pane-right">
        <div data-testid="file-panel-bar">
          <div>
            <div data-testid="file-preview-mode" />
          </div>
        </div>
      </div>,
    ),
  );
  const calls: string[] = [];
  const errors: unknown[] = [];
  const stop = installHtmlToolbar({
    host: { ...rt.host, prepareHtmlFile: (id) => rt.host.prepareHtmlFile!(id, route) },
    open: async (intent) => {
      calls.push(intent.path);
    },
    showError: (error) => errors.push(error),
  });
  const selector = '[data-testid="link-hub-html-open-browser"]';
  assert.equal(document.querySelectorAll(selector).length, 1);
  (document.querySelector(selector) as HTMLButtonElement).click();
  assert.deepEqual(calls, ["/private/tmp/中文 demo.html"]);
  Object.assign(rt.panes.get("right")!.tabs[0], { target: { kind: "file", path: "next.htm" } });
  (document.querySelector(selector) as HTMLButtonElement).click();
  assert.deepEqual(calls, ["/private/tmp/中文 demo.html", "/project/root/next.htm"]);
  Object.assign(rt.panes.get("right")!.tabs[0], { target: { kind: "file", path: "readme.md" } });
  (document.querySelector(selector) as HTMLButtonElement).click();
  assert.equal(calls.length, 2);
  document
    .querySelector('[data-testid="file-preview-mode"]')!
    .setAttribute("aria-selected", "true");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(document.querySelector(selector), null);
  assert.deepEqual(errors, []);
  Object.assign(rt.panes.get("right")!.tabs[0], { target: { kind: "file", path: "again.html" } });
  document
    .querySelector('[data-testid="file-preview-mode"]')!
    .setAttribute("aria-selected", "false");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(document.querySelectorAll(selector).length, 1);
  stop();
  assert.equal(document.querySelector(selector), null);
});

test("local HTML plain click retains native preview; Command click opens the system browser directly", async () => {
  const current = runtime();
  fixture({ href: "file:///project/root/demo%20page.html" });
  await start(current.host);
  await click();
  assert.equal(externalCalls, 1);
  assert.equal(openedHtml.length, 0);
  const modified = await click({ metaKey: true });
  assert.equal(modified.defaultPrevented, true);
  assert.equal(externalCalls, 1);
  assert.equal(openedHtml.length, 1);
  assert.equal(openedHtml[0].workspaceId, workspaceId);
  assert.equal(openedHtml[0].path, "/project/root/demo page.html");
  assert.equal(current.calls.length, 0);
});

test("HTML context menu opens either destination and supports keyboard dismissal", async () => {
  const current = runtime();
  fixture({ href: "file:///project/root/demo.html" });
  await start(current.host);
  const context = async () => {
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 30,
      clientY: 40,
    });
    document.querySelector("a")!.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    await new Promise((resolve) => setImmediate(resolve));
    return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  };
  let items = await context();
  assert.equal(items.length, 7);
  assert.equal(items[1].textContent!, "系统默认浏览器");
  items[1].click();
  assert.equal(openedHtml.length, 1);
  assert.equal(document.querySelector('[role="menu"]'), null);
  items = await context();
  act(() => items[0].click());
  assert.equal(externalCalls, 1);
  assert.equal(openedHtml.length, 1);
  await context();
  document.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
  );
  assert.equal(document.activeElement!.textContent!, "系统默认浏览器");
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(document.querySelector('[role="menu"]'), null);
  await context();
  dispose();
  assert.equal(document.querySelector('[role="menu"]'), null);
});

test("HTML shortcuts leave Ctrl-click, other files and stale chats untouched", async () => {
  const current = runtime();
  fixture({ href: "file:///project/root/demo.html" });
  await start(current.host);
  await click({ ctrlKey: true });
  assert.equal(openedHtml.length, 0);
  fixture({ href: "file:///project/root/file.ts" });
  await click({ metaKey: true });
  assert.equal(openedHtml.length, 0);
  fixture({ href: "file:///project/root/demo.html", selectedAgent: "other-agent" });
  await click({ metaKey: true });
  assert.equal(openedHtml.length, 0);
});

test("native export discovery is unique and rejects missing/ambiguous contracts", () => {
  assert.deepEqual(resolveModuleIds(source), ids);
  assert.throws(() => resolveModuleIds(""));
  assert.throws(() => resolveModuleIds(source + source));
  assert.throws(() => createHost(() => ({}), ids));
});
for (const detail of [1, 0])
  test(`normal/keyboard click detail=${detail} consumes before React capture and PressResponder`, async () => {
    const app = runtime();
    await start(app.host);
    assert.equal((await click({ detail })).defaultPrevented, true);
    assert.equal(app.calls.length, 2);
    assert.equal(externalCalls, 0);
    assert.equal(app.records.size, 1);
    assert.equal(document.querySelector('[role="alert"]'), null);
    assert.equal(app.panes.get("left")?.focusedTabId, "tab-left");
    assert.equal(app.panes.get("right")?.focusedTabId, "created-0");
  });
for (const options of [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])
  test(`native modifier/middle behavior ${JSON.stringify(options)}`, async () => {
    const app = runtime();
    await start(app.host);
    await click(options);
    assert.equal(app.calls.length, 0);
    assert.equal(externalCalls, 1);
  });
for (const options of [
  { href: "/workspace/path" },
  { href: "../docs" },
  { href: "#heading" },
  { href: "file:///tmp/test.ts" },
  { href: "mailto:hello@example.com" },
  { href: "paseo://open/test" },
  { href: "https://example.com", download: true },
  { href: "https://src/config.ts", text: "src/config.ts", unwrap: true, inlineCode: true },
  { assistant: false },
  { invisible: true },
])
  test(`unsupported link retains native handling ${JSON.stringify(options)}`, async () => {
    fixture(options);
    const app = runtime();
    await start(app.host);
    await click();
    assert.equal(app.calls.length, 0);
    assert.equal(externalCalls, 1);
  });
test("bare HTTPS auto-link remains external under the real native file classifier", async () => {
  fixture({ text: "https://example.com/docs", unwrap: true });
  const app = runtime();
  await start(app.host);
  await click();
  assert.equal(app.calls.length, 2);
  assert.equal(externalCalls, 0);
});
for (const missing of ["workspace", "pane", "hydration", "route", "selected tab"])
  test(`missing context (${missing}) leaves native handling`, async () => {
    const app = runtime();
    if (missing === "workspace") app.directory.workspaces.clear();
    if (missing === "pane") app.panes.delete("left");
    if (missing === "hydration") app.unhydrate();
    if (missing === "route") dom.window.history.replaceState({}, "", "/settings");
    if (missing === "selected tab") fixture({ selectedAgent: "other" });
    await start(app.host);
    await click();
    assert.equal(app.calls.length, 0);
    assert.equal(externalCalls, 1);
  });
for (const failure of ["create", "navigate", "placement"] as const)
  test(`${failure} failure is visible without external fallback`, async () => {
    const app = runtime();
    app.setFailure(failure);
    await start(app.host);
    await click();
    assert.equal(externalCalls, 0);
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(app.records.size, failure === "create" ? 0 : 1);
    assert.equal(
      document.querySelector('[role="alert"]')?.textContent?.includes("created-0"),
      false,
    );
    assert.ok(diagnostics.length > 0);
    act(() => {
      document.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    });
    assert.equal(document.querySelector('[role="alert"]'), null);
  });
test("duplicate install, old disposal and pending reload own exactly one listener", async () => {
  const app = runtime();
  let signal: AbortSignal | undefined;
  const oldDispose = controller(async (value) => {
    signal = value;
    return app.host;
  });
  await start(app.host);
  oldDispose();
  assert.equal(signal?.aborted, true);
  await click();
  assert.equal(app.calls.length, 2);
  assert.equal(externalCalls, 0);
  dispose();
  fixture();
  await click();
  assert.equal(externalCalls, 1);
});
test("disposal before discovery resolves and discovery failure leave native handling", async () => {
  const app = runtime();
  let resolve: ((host: BrowserHost) => void) | undefined;
  dispose = controller(
    () =>
      new Promise((ready) => {
        resolve = ready;
      }),
  );
  dispose();
  resolve?.(app.host);
  await new Promise((ready) => setImmediate(ready));
  await click();
  assert.equal(app.calls.length, 0);
  assert.equal(externalCalls, 1);
  dispose = controller(async () => {
    throw new Error("unknown exports");
  });
  await Promise.resolve();
  await new Promise((ready) => setImmediate(ready));
  await click();
  assert.equal(externalCalls, 2);
});

test("cached workspace and displayed agent tab work without live directory hydration", async () => {
  const app = runtime();
  app.directory.agents.clear();
  app.directory.hasHydratedWorkspaces = false;
  app.directory.hasWorkspaceDirectorySnapshot = false;
  await start(app.host);
  await click();
  assert.equal(app.calls.length, 2);
  assert.equal(externalCalls, 0);
});

test("legacy Pressable-wrapped anchors open beside their source pane", async () => {
  fixture({ legacy: true });
  const app = runtime();
  await start(app.host);
  await click();
  assert.equal(app.calls.length, 2);
  assert.equal(externalCalls, 0);
});

for (const mac of [true, false])
  for (const destination of ["in-app", "external"] as const)
    for (const modified of [true, false])
      test(`configured destination=${destination} modified=${modified} mac=${mac}`, async () => {
        settings = { click: destination, modifiedClick: destination };
        const app = runtime(mac);
        await start(app.host);
        const event = await click(modified ? (mac ? { metaKey: true } : { ctrlKey: true }) : {});
        assert.equal(event.defaultPrevented, true);
        assert.equal(app.records.size, destination === "in-app" ? 1 : 0);
        assert.deepEqual(
          openedExternal,
          destination === "external" ? ["https://example.com/docs"] : [],
        );
        assert.equal(externalCalls, 0);
      });
test("Command-click defaults to the system browser", async () => {
  const app = runtime();
  await start(app.host);
  await click({ metaKey: true });
  assert.deepEqual(openedExternal, ["https://example.com/docs"]);
  assert.equal(app.records.size, 0);
  assert.equal(externalCalls, 0);
});
test("a settings change takes effect on the next click without reloading", async () => {
  const app = runtime();
  await start(app.host);
  settings = { click: "external", modifiedClick: "in-app" };
  await click();
  assert.equal(openedExternal.length, 1);
  await click({ metaKey: true });
  assert.equal(app.records.size, 1);
});
test("settings failure shows an error and never opens another destination", async () => {
  settingsReader = async () => {
    throw new Error("offline");
  };
  const app = runtime();
  await start(app.host);
  await click();
  assert.ok(document.querySelector('[role="alert"]'));
  assert.equal(app.records.size, 0);
  assert.equal(openedExternal.length, 0);
  assert.equal(externalCalls, 0);
});
for (const change of ["dispose", "route", "pane"])
  test(`pending settings read cannot open after ${change}`, async () => {
    let resolve: ((values: LinkPreferences) => void) | undefined;
    settingsReader = () =>
      new Promise((ready) => {
        resolve = ready;
      });
    const app = runtime();
    await start(app.host);
    await click();
    if (change === "dispose") dispose();
    if (change === "route") dom.window.history.replaceState({}, "", "/settings");
    if (change === "pane") app.panes.delete("left");
    resolve?.(settings);
    await new Promise((ready) => setImmediate(ready));
    assert.equal(app.records.size, 0);
    assert.equal(openedExternal.length, 0);
    assert.equal(Boolean(document.querySelector('[role="alert"]')), change !== "dispose");
  });
test("external opener rejection is visible without an in-app fallback", async () => {
  const app = runtime();
  dispose = install({
    isWeb: true,
    ownServerId: async () => serverId,
    discover: async () => app.host,
    readPreferences: async () => settings,
    openExternal: async () => {
      throw new Error("open denied");
    },
    errorText: () => ({ failure: "Open failed", dismiss: "Dismiss" }),
  });
  await new Promise((ready) => setImmediate(ready));
  await click({ metaKey: true });
  assert.ok(document.querySelector('[role="alert"]'));
  assert.equal(app.records.size, 0);
});
test("native platform is a no-op without reading DOM or discovering host", () => {
  const stop = install({
    isWeb: false,
    ownServerId: async () => serverId,
    discover: async () => {
      throw new Error("must not discover");
    },
    readPreferences: async () => settings,
    openExternal: async () => {},
    errorText: () => ({ failure: "", dismiss: "" }),
  });
  stop();
});

test("chat already in the side pane opens a separate right pane", async () => {
  const app = runtime();
  app.state.ensureSidePane = () => "left";
  let splits = 0;
  app.state.splitPaneEmpty = () => {
    splits++;
    return "right";
  };
  await start(app.host);
  await click();
  assert.equal(splits, 1);
  assert.equal(app.panes.get("left")?.focusedTabId, "tab-left");
  assert.equal(app.panes.get("right")?.focusedTabId, "created-0");
  assert.equal(document.querySelector('[role="alert"]'), null);
});

// Unified-menu regressions use the installed 0.15.2 classifier and renderer above.
for (const [href, openingLabels] of [
  ["./demo.html", ["Paseo内打开", "系统默认浏览器"]],
  ["./notes.md", ["Paseo内打开", "默认应用程序"]],
] as const) {
  test(`local menu uses the requested groups and native Paseo action: ${href}`, async () => {
    fixture({ href });
    const rt = runtime();
    const actions: string[] = [];
    await startUnified(
      rt.host,
      async ({ path, action }) => {
        actions.push(action);
        return { ok: true, path, isDirectory: false };
      },
      { openSettings() {} },
    );
    await contextMenuAt();
    const menu = document.querySelector('[data-testid="link-hub-menu"]')!;
    const layout = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((item) =>
      item.getAttribute("role") === "separator" ? "|" : item.textContent,
    );
    assert.deepEqual(layout, [
      ...openingLabels,
      "其他打开方式›",
      "|",
      "复制文件",
      "复制文件路径",
      "|",
      "在 Finder 中显示",
      "隔空投送 (AirDrop)",
      "共享…",
    ]);
    menuItems()[0].click();
    await settle();
    assert.equal(externalCalls, 1);
    assert.deepEqual(actions, ["resolve"]);
  });
}

for (const [href, directory, expected] of [
  ["./notes.md", false, ["复制文件", "复制文件路径"]],
  ["./folder.html", true, ["复制文件夹", "复制文件夹路径"]],
  ["https://example.com/report.pdf", false, ["复制网页链接"]],
] as const) {
  test(`copy menu names the resolved target once: ${href}`, async () => {
    fixture({ href });
    const rt = runtime();
    await startUnified(rt.host, async ({ path }) => ({ ok: true, path, isDirectory: directory }));
    await contextMenuAt();
    assert.deepEqual(
      menuItems()
        .map((item) => item.textContent!)
        .filter((text) => text.startsWith("复制")),
      expected,
    );
  });
}
test("local image copy menu names image content and path without a duplicate link address", async () => {
  fixture({ href: "./photo.png" });
  const anchor = document.querySelector("a")!;
  anchor.innerHTML =
    '<span data-paseo-markdown-image-sources=\'{"https://paseo.test/preview":"./photo.png"}\'><img src="https://paseo.test/preview" /></span>';
  const rt = runtime();
  await startUnified(rt.host);
  await contextMenuAt(anchor.querySelector("img")!);
  const copies = menuItems()
    .map((item) => item.textContent!)
    .filter((text) => text.startsWith("复制"));
  assert.deepEqual(copies, ["复制图片文件", "复制图片路径"]);
});

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const menuItems = () => [
  ...document.querySelectorAll<HTMLButtonElement>(
    '[data-testid="link-hub-menu"] [role="menuitem"]',
  ),
];
async function contextMenuAt(
  element: Element = document.querySelector("a")!,
  init: MouseEventInit = {},
) {
  const event = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: 20,
    clientY: 30,
    ...init,
  });
  element.dispatchEvent(event);
  await settle();
  return event;
}
function startUnified(
  host: BrowserHost,
  fileAction: NonNullable<import("../client/web").LinkControllerOptions["fileAction"]> = async ({
    path,
  }) => ({ ok: true, path, isDirectory: false }),
  extra: Partial<import("../client/web").LinkControllerOptions> = {},
) {
  dispose = install({
    isWeb: true,
    ownServerId: async () => serverId,
    discover: async () => host,
    readPreferences: () => settingsReader(),
    openExternal: async (url) => {
      openedExternal.push(url);
    },
    openHtml: async (intent) => {
      openedHtml.push(intent);
    },
    fileAction,
    errorText: () => ({ failure: "Link action failed", dismiss: "Dismiss" }),
    ...extra,
  });
  return settle();
}
for (const href of [
  "http://localhost:8787/demo.html",
  "https://example.com/demo.HTM?q=a",
  "https://example.com/file.pdf",
  "https://example.com/image.png",
]) {
  test(`web menu never invokes a file RPC: ${href}`, async () => {
    fixture({ href });
    const rt = runtime();
    let files = 0;
    await startUnified(rt.host, async () => {
      files++;
      throw new Error("must not call file RPC");
    });
    assert.equal((await contextMenuAt()).defaultPrevented, true);
    assert.equal(document.querySelectorAll('[data-testid="link-hub-menu"]').length, 1);
    assert.equal(menuItems().length, 3);
    assert.equal(files, 0);
    menuItems()[1].click();
    await settle();
    assert.deepEqual(openedExternal, [href]);
    assert.equal(files, 0);
    assert.equal(externalCalls, 0);
    await contextMenuAt();
    menuItems()[0].click();
    await settle();
    assert.equal(rt.records.size, 1);
    assert.equal(externalCalls, 0);
    assert.equal(files, 0);
  });
}
for (const href of [
  "#heading",
  "mailto:a@example.com",
  "tel:+123",
  "sms:123",
  "paseo://open/foo",
  "custom-app://foo",
  "blob:https://example.com/id",
  "data:text/html,test",
  "javascript:alert(1)",
  "unknown:thing",
  "//fileserver/share.html",
  "file://other-host/tmp/demo.html",
  "/h/another/workspace/foo",
  "https://paseo.test/h/another/agent/foo",
]) {
  test(`host-owned protocol has copy only and no execution: ${href}`, async () => {
    fixture({ href });
    const rt = runtime();
    let files = 0;
    await startUnified(rt.host, async () => {
      files++;
      throw new Error("file RPC forbidden");
    });
    await contextMenuAt();
    assert.deepEqual(
      menuItems().map((item) => item.textContent),
      ["复制链接地址"],
    );
    await click({ metaKey: true });
    assert.equal(openedExternal.length, 0);
    assert.equal(openedHtml.length, 0);
    assert.equal(files, 0);
    assert.equal(rt.records.size, 0);
  });
}
for (const [href, expected] of [
  ["./demo%20%E4%B8%AD%E6%96%87.html", "/project/root/demo 中文.html"],
  ["./report.txt%3A12", "/project/root/report.txt:12"],
  ["./report.txt%23L12", "/project/root/report.txt#L12"],
  ["/private/tmp/report.txt%3A12", "/private/tmp/report.txt:12"],
  ["/private/tmp/report.txt%23L12", "/private/tmp/report.txt#L12"],
  ["/private/tmp/report.txt:12", "/private/tmp/report.txt"],
  ["file:///private/tmp/report.txt%3A12", "/private/tmp/report.txt:12"],
  ["file:///private/tmp/report.txt%23L12", "/private/tmp/report.txt#L12"],
]) {
  test(`native file classification keeps encoded filename punctuation: ${href}`, async () => {
    fixture({ href });
    const rt = runtime();
    const calls: { action: string; path: string }[] = [];
    await startUnified(rt.host, async (input) => {
      calls.push(input);
      return { ok: true, path: input.path, isDirectory: false };
    });
    await contextMenuAt();
    assert.deepEqual(calls, [{ action: "resolve", path: expected }]);
    const copy = menuItems().find((item) => item.textContent === "复制文件");
    assert.ok(copy);
    copy.click();
    copy.click();
    await settle();
    assert.deepEqual(calls, [
      { action: "resolve", path: expected },
      { action: "copy-file", path: expected },
    ]);
  });
}
for (const kind of ["tab", "workspace", "route", "href", "unmount", "dispose"]) {
  test(`file menu action rejects changed ${kind}`, async () => {
    fixture({ href: "./demo.html" });
    const rt = runtime();
    const calls: string[] = [];
    await startUnified(rt.host, async ({ path, action }) => {
      calls.push(action);
      return { ok: true, path, isDirectory: false };
    });
    await contextMenuAt();
    const copy = menuItems().find((item) => item.textContent === "复制文件")!;
    if (kind === "tab") rt.panes.get("left")!.focusedTabId = "another-tab";
    if (kind === "workspace")
      rt.directory.workspaces.get(workspaceKey)!.workspaceDirectory = "/another-root";
    if (kind === "route") dom.window.history.replaceState({}, "", "/settings");
    if (kind === "href") document.querySelector("a")!.setAttribute("href", "./other.html");
    if (kind === "unmount") fixture({ href: "./other.html" });
    if (kind === "dispose") dispose();
    copy.click();
    await settle();
    assert.deepEqual(calls, ["resolve"]);
    assert.equal(Boolean(document.querySelector('[role="alert"]')), kind !== "dispose");
  });
}
test("a directory named .html is a directory by stat, with no browser action", async () => {
  fixture({ href: "./folder.html" });
  const rt = runtime();
  await startUnified(rt.host, async ({ path }) => ({ ok: true, path, isDirectory: true }));
  await contextMenuAt();
  assert.equal(
    menuItems().some((item) => /浏览器|Paseo/.test(item.textContent!)),
    false,
  );
  assert.ok(menuItems().some((item) => item.textContent === "复制文件夹"));
});
test("a visible image wrapped in a web link keeps an image path and a separate webpage link", async () => {
  fixture({ href: "https://destination.test/page" });
  const rt = runtime();
  const anchor = document.querySelector("a")!;
  anchor.innerHTML =
    '<span data-paseo-markdown-image-sources=\'{"https://paseo.test/preview":"./photo.png"}\'><img src="https://paseo.test/preview" /></span>';
  const image = anchor.querySelector("img")!;
  Object.defineProperty(image, "naturalWidth", { value: 0 });
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
  });
  const files: string[] = [];
  await startUnified(rt.host, async ({ path, action }) => {
    files.push(action);
    return { ok: true, path, isDirectory: false };
  });
  await contextMenuAt(image);
  assert.equal(document.querySelectorAll('[data-testid="link-hub-menu"]').length, 1);
  let items = menuItems();
  assert.ok(items.some((item) => item.textContent === "复制图片文件"));
  assert.equal(
    items.some((item) => item.textContent === "复制图片"),
    false,
  );
  items.find((item) => item.textContent === "复制图片路径")!.click();
  await settle();
  assert.deepEqual(copied, ["/project/root/photo.png"]);
  assert.deepEqual(files, ["resolve"]);
  await contextMenuAt(image);
  items = menuItems();
  items.find((item) => item.textContent === "复制网页链接")!.click();
  await settle();
  assert.deepEqual(copied, ["/project/root/photo.png", "https://destination.test/page"]);
});
test("Ctrl-right-click opens one menu; keyboard handles Arrow/Enter/Escape/Tab and restores focus", async () => {
  fixture({ href: "https://example.com" });
  const rt = runtime();
  await startUnified(rt.host);
  const anchor = document.querySelector("a")!;
  anchor.tabIndex = 0;
  anchor.focus();
  await contextMenuAt(anchor, { ctrlKey: true });
  document.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
  );
  assert.equal(document.activeElement!.textContent, "系统默认浏览器");
  document.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
  );
  assert.equal(document.activeElement!.textContent, "Paseo内打开");
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await settle();
  assert.equal(rt.records.size, 1);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
  // Restore a source agent tab after browser placement in the other pane.
  for (const key of ["Escape", "Tab"]) {
    anchor.focus();
    anchor.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", {
        key: "F10",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle();
    assert.ok(document.querySelector('[data-testid="link-hub-menu"]'));
    document.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
    assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
    assert.equal(document.activeElement, anchor);
  }
});
test("multiple hosts coexist; late host discovery and old disposal never displace another host", async () => {
  const rt = runtime();
  const calls: string[] = [];
  const otherHost = "another host";
  const stops: (() => void)[] = [];
  const base = {
    isWeb: true,
    discover: async () => rt.host,
    readPreferences: async () => ({ click: "external", modifiedClick: "external" }) as const,
    errorText: () => ({ failure: "Failed", dismiss: "Dismiss" }),
  };
  let readyOther!: (value: string) => void;
  stops.push(
    install({
      ...base,
      ownServerId: () =>
        new Promise((resolve) => {
          readyOther = resolve;
        }),
      openExternal: async () => {
        calls.push("other");
      },
    }),
  );
  stops.push(
    install({
      ...base,
      ownServerId: async () => serverId,
      openExternal: async () => {
        calls.push("source");
      },
    }),
  );
  await settle();
  readyOther(otherHost);
  await settle();
  await click();
  assert.deepEqual(calls, ["source"]);
  stops[0]();
  await click();
  assert.deepEqual(calls, ["source", "source"]);
  stops[1]();
  await click();
  assert.deepEqual(calls, ["source", "source"]);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});
test("unknown installation host never steals native events", async () => {
  const rt = runtime();
  dispose = install({
    isWeb: true,
    ownServerId: async () => {
      throw new Error("unknown host");
    },
    discover: async () => rt.host,
    readPreferences: async () => settings,
    openExternal: async () => {
      throw new Error("must not open");
    },
    errorText: () => ({ failure: "Failed", dismiss: "Dismiss" }),
  });
  await settle();
  const event = await contextMenuAt();
  assert.equal(event.defaultPrevented, false);
  await click();
  assert.equal(externalCalls, 1);
  assert.ok(document.querySelector('[role="alert"]'));
});
test("source pane identity wins over focused pane; tab generation and workspace root are bound", () => {
  const rt = runtime();
  const link = {
    url: "./file.txt",
    text: "file",
    unwrap: false,
    paneId: "left",
    agentId: "agent-left",
  };
  const sourceContext = rt.host.source(link, route)!;
  assert.equal(sourceContext.paneId, "left");
  assert.equal(sourceContext.agentId, "agent-left");
  assert.equal(sourceContext.workspaceRoot, "/project/root");
  assert.deepEqual(rt.host.classify(link, sourceContext), {
    kind: "file",
    path: "/project/root/file.txt",
  });
  assert.equal(rt.host.source({ ...link, agentId: "agent-right" }, route), null);
});

test("relative traversal denied by the installed host keeps native behavior and never becomes another daemon path", async () => {
  fixture({ href: "../outside.html" });
  const rt = runtime();
  let calls = 0;
  await startUnified(rt.host, async () => {
    calls++;
    throw new Error("must not call");
  });
  await contextMenuAt();
  assert.deepEqual(
    menuItems().map((item) => item.textContent),
    ["复制链接地址"],
  );
  assert.equal(calls, 0);
});
for (const image of [false, true])
  for (const lowContrast of [false, true]) {
    test(`menu uses body foreground outside active links and fixes contrast image=${image} lowContrast=${lowContrast}`, async () => {
      fixture({ href: "https://example.com" });
      const rt = runtime();
      const anchor = document.querySelector<HTMLAnchorElement>("a")!;
      anchor.style.color = "rgb(255, 0, 0)";
      anchor.parentElement!.style.color = lowContrast ? "rgb(250, 250, 250)" : "rgb(28, 28, 28)";
      anchor.closest<HTMLElement>('[data-testid="assistant-message"]')!.style.backgroundColor =
        "rgb(255, 255, 255)";
      if (image)
        anchor.innerHTML = '<img src="https://example.com/photo.png" style="color:rgb(255,0,0)" />';
      await startUnified(rt.host);
      await contextMenuAt(anchor.querySelector("img") ?? anchor);
      const menu = document.querySelector<HTMLElement>('[data-testid="link-hub-menu"]')!;
      assert.equal(menu.style.color, "rgb(28, 28, 28)");
      assert.equal(menu.style.background, "rgb(255, 255, 255)");
    });
  }
test("Open with submenu supports keyboard navigation, one action and hot-unload cleanup", async () => {
  fixture({ href: "./file.txt" });
  const rt = runtime();
  const actions: string[] = [];
  const app = {
    id: "editor",
    name: "My editor",
    enabled: true,
    command: "/bin/editor",
    preset: "",
    icon: "Code",
    args: '"{path}"',
    defaults: { name: "", icon: "Code", command: "/bin/editor", args: '"{path}"' },
  };
  await startUnified(
    rt.host,
    async ({ path, action, appId }) => {
      actions.push(action + (appId ? `:${appId}` : ""));
      return { ok: true, path, isDirectory: false };
    },
    { apps: () => [app], openSettings() {} },
  );
  await contextMenuAt();
  const opener = menuItems().find((item) => item.hasAttribute("aria-haspopup"))!;
  assert.ok(opener);
  opener.focus();
  document.activeElement!.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
  );
  assert.equal(document.activeElement!.textContent, app.name);
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await settle();
  assert.deepEqual(actions, ["resolve", "app:editor"]);
  assert.equal(document.querySelector('[data-testid="link-hub-apps-menu"]'), null);
  await contextMenuAt();
  menuItems()
    .find((item) => item.hasAttribute("aria-haspopup"))!
    .click();
  assert.ok(document.querySelector('[data-testid="link-hub-apps-menu"]'));
  dispose();
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
  assert.equal(document.querySelector('[data-testid="link-hub-apps-menu"]'), null);
});
test("failed resolution is visible; keyboard remains usable while the file information is pending", async () => {
  fixture({ href: "./file.txt" });
  const rt = runtime();
  let resolve!: (result: { ok: false; reason: "not-found"; message: string }) => void;
  await startUnified(
    rt.host,
    () =>
      new Promise((ready) => {
        resolve = ready;
      }),
  );
  await contextMenuAt();
  assert.match(document.querySelector('[data-testid="link-hub-menu"]')!.textContent!, /正在读取/);
  resolve({ ok: false, reason: "not-found", message: "ENOENT: file missing" });
  await settle();
  assert.match(
    document.querySelector('[data-testid="link-hub-menu"]')!.textContent!,
    /文件不存在：\/project\/root\/file\.txt/,
  );
  assert.deepEqual(
    menuItems().map((item) => `${item.textContent}:${item.disabled}`),
    [
      "Paseo内打开:false",
      "默认应用程序:true",
      "其他打开方式:true",
      "复制文件:true",
      "复制路径:false",
      "在 Finder 中显示:true",
      "隔空投送 (AirDrop):true",
      "共享…:true",
    ],
  );
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "End", bubbles: true }));
  assert.equal(document.activeElement, menuItems().filter((item) => !item.disabled).at(-1));
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});
test("browser-only discovery failure does not remove working file context/menu", async () => {
  const available = resolveContextModuleIds(
    source.replaceAll("createWorkspaceBrowser", "removedBrowserMethod"),
  );
  assert.equal(available.browser, undefined);
  assert.equal(available.files, ids.files);
  const rt = runtime();
  const host = {
    ...rt.host,
    canBrowse: false,
    capabilityError: "Browser exports unavailable",
    prepare: () => null,
    open: () => {
      throw new Error("must not open browser");
    },
  };
  fixture({ href: "./file.txt" });
  const actions: string[] = [];
  await startUnified(host, async ({ path, action }) => {
    actions.push(action);
    return { ok: true, path, isDirectory: false };
  });
  await contextMenuAt();
  menuItems()
    .find((item) => item.textContent === "复制文件")!
    .click();
  await settle();
  assert.deepEqual(actions, ["resolve", "copy-file"]);
  fixture({ href: "https://example.com" });
  await contextMenuAt();
  assert.deepEqual(
    menuItems().map((item) => item.textContent),
    ["系统默认浏览器", "复制网页链接"],
  );
});

for (const [href, path] of [
  ["~/notes.txt", "/Users/daemon/notes.txt"],
  ["~/report.txt%3A12", "/Users/daemon/report.txt:12"],
  ["~/report.txt%23L12", "/Users/daemon/report.txt#L12"],
  ["~/file%2520.txt", "/Users/daemon/file%20.txt"],
  ["~/folder.html", "/Users/daemon/folder.html"],
  ["~/demo%23L12.html", "/Users/daemon/demo#L12.html"],
]) {
  test(`home file menu copies the daemon's absolute path once: ${href}`, async () => {
    fixture({ href });
    const rt = runtime();
    const calls: { path: string; action: string }[] = [];
    const copies: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copies.push(value);
        },
      },
    });
    await startUnified(rt.host, async (input) => {
      calls.push(input);
      return { ok: true, path, isDirectory: href.includes("folder") };
    });
    await contextMenuAt();
    assert.equal(calls[0].path.startsWith("~/"), true);
    menuItems()
      .find(
        (item) =>
          item.textContent === (href.includes("folder") ? "复制文件夹路径" : "复制文件路径"),
      )!
      .click();
    await settle();
    assert.deepEqual(copies, [path]);
    await contextMenuAt();
    assert.equal(
      menuItems().some((item) => item.textContent === "复制链接地址"),
      false,
    );
    assert.equal(document.querySelector("a")!.getAttribute("href"), href);
    await contextMenuAt();
    const browser = menuItems().find((item) => item.textContent === "系统默认浏览器");
    if (href.includes("demo")) {
      assert.ok(browser);
      browser.click();
      await settle();
      assert.equal(openedHtml.at(-1)!.path, path);
    }
    if (href.includes("folder")) assert.equal(browser, undefined);
    await contextMenuAt();
    menuItems()
      .find((item) => item.textContent === (href.includes("folder") ? "复制文件夹" : "复制文件"))!
      .click();
    await settle();
    assert.deepEqual(calls.at(-1), { path, action: "copy-file" });
  });
}
test("a missing home file still copies its absolute daemon path, while pending home paths cannot be copied", async () => {
  fixture({ href: "~/missing.txt%23L12" });
  const rt = runtime();
  const copies: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        copies.push(value);
      },
    },
  });
  let resolve!: (result: { ok: false; reason: "not-found"; path: string }) => void;
  await startUnified(
    rt.host,
    () =>
      new Promise((ready) => {
        resolve = ready;
      }),
  );
  await contextMenuAt();
  assert.equal(menuItems().find((item) => item.textContent === "复制路径")!.disabled, true);
  resolve({ ok: false, reason: "not-found", path: "/Users/daemon/missing.txt#L12" });
  await settle();
  const copyPath = menuItems().find((item) => item.textContent === "复制路径")!;
  assert.equal(copyPath.disabled, false);
  copyPath.click();
  await settle();
  assert.deepEqual(copies, ["/Users/daemon/missing.txt#L12"]);
});
for (const unwrap of [true, false]) {
  test(`HTTP-looking inferred file respects native unwrap=${unwrap} rather than filename heuristics`, async () => {
    fixture({ href: "https://src/config.ts", text: "src/config.ts", unwrap, inlineCode: unwrap });
    const rt = runtime();
    const calls: { path: string; action: string }[] = [];
    await startUnified(rt.host, async (input) => {
      calls.push(input);
      return { ok: true, path: input.path, isDirectory: false };
    });
    await contextMenuAt();
    if (unwrap) {
      assert.deepEqual(calls, [{ path: "/project/root/src/config.ts", action: "resolve" }]);
      assert.equal(
        menuItems().some((item) => item.textContent === "系统默认浏览器"),
        false,
      );
      menuItems()
        .find((item) => item.textContent === "复制文件")!
        .click();
      await settle();
      assert.deepEqual(calls.at(-1), { path: "/project/root/src/config.ts", action: "copy-file" });
    } else {
      assert.deepEqual(calls, []);
      menuItems()[1].click();
      await settle();
      assert.deepEqual(openedExternal, ["https://src/config.ts"]);
    }
  });
}

for (const href of [
  "/settings",
  "/settings/hosts/server/plugins",
  "/new",
  "https://paseo.test/settings",
]) {
  test(`actual Paseo app route keeps only address copying: ${href}`, async () => {
    fixture({ href });
    const rt = runtime();
    let files = 0;
    await startUnified(rt.host, async () => {
      files++;
      throw new Error("must not resolve app routes");
    });
    await contextMenuAt();
    assert.deepEqual(
      menuItems().map((item) => item.textContent),
      ["复制链接地址"],
    );
    await click();
    assert.equal(files, 0);
    assert.equal(openedExternal.length, 0);
    assert.equal(rt.records.size, 0);
  });
}
test("both host installations remain usable after late discovery, host switches and disposal", async () => {
  const rt = runtime();
  const secondId = "host-b";
  const calls: string[] = [];
  const make = (id: string): BrowserHost => ({
    ...rt.host,
    source: (link, pathname) => {
      const current = rt.host.source(link, route);
      return pathname.startsWith(`/h/${encodeURIComponent(id)}/`) && current
        ? { ...current, serverId: id }
        : null;
    },
    prepare: (link) => {
      const current = rt.host.prepare(link, route);
      return current ? { ...current, serverId: id as typeof current.serverId } : null;
    },
  });
  let ready!: (value: string) => void;
  const base = {
    isWeb: true,
    readPreferences: async () => ({ click: "external", modifiedClick: "external" }) as const,
    errorText: () => ({ failure: "Failed", dismiss: "Dismiss" }),
  };
  const stopB = install({
    ...base,
    ownServerId: () =>
      new Promise((resolve) => {
        ready = resolve;
      }),
    discover: async () => make(secondId),
    openExternal: async () => {
      calls.push("b");
    },
  });
  const stopA = install({
    ...base,
    ownServerId: async () => serverId,
    discover: async () => make(serverId),
    openExternal: async () => {
      calls.push("a");
    },
  });
  cleanup.push(stopA, stopB);
  await settle();
  ready(secondId);
  await settle();
  await click();
  assert.deepEqual(calls, ["a"]);
  dom.window.history.replaceState({}, "", `/h/${secondId}/workspace/any`);
  await click();
  assert.deepEqual(calls, ["a", "b"]);
  stopA();
  await click();
  assert.deepEqual(calls, ["a", "b", "b"]);
  stopB();
  await click();
  assert.deepEqual(calls, ["a", "b", "b"]);
});
test("copy image writes PNG pixels once without invoking file actions; canvas failures are visible", async () => {
  fixture({ href: "https://destination.test" });
  const rt = runtime();
  const anchor = document.querySelector("a")!;
  anchor.innerHTML = '<img src="https://image.test/photo.png" />';
  const image = anchor.querySelector("img")!;
  Object.defineProperty(image, "naturalWidth", { value: 40 });
  Object.defineProperty(image, "naturalHeight", { value: 30 });
  const png = new dom.window.Blob(["pixels"], { type: "image/png" });
  let rejectPixels = false;
  let writes = 0;
  let files = 0;
  let received: unknown;
  const oldCreate = document.createElement.bind(document);
  document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
    const element = oldCreate(tag, opts);
    if (tag === "canvas") {
      Object.assign(element, {
        getContext: () => ({
          drawImage() {
            if (rejectPixels) throw new Error("Cross-origin canvas pixels unavailable");
          },
        }),
        toBlob: (done: (blob: Blob) => void) => done(png),
      });
    }
    return element;
  }) as typeof document.createElement;
  class Item {
    constructor(readonly data: Record<string, Promise<Blob>>) {}
  }
  Object.defineProperty(globalThis, "ClipboardItem", { value: Item, configurable: true });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {},
      write: async (items: Item[]) => {
        writes++;
        received = await items[0].data["image/png"];
      },
    },
  });
  try {
    await startUnified(rt.host, async () => {
      files++;
      throw new Error("must not copy remote image as a file");
    });
    await contextMenuAt(image);
    const copy = menuItems().find((item) => item.textContent === "复制图片")!;
    assert.ok(copy);
    copy.click();
    copy.click();
    await settle();
    assert.equal(writes, 1);
    assert.equal(received, png);
    assert.equal(files, 0);
    rejectPixels = true;
    await contextMenuAt(image);
    menuItems()
      .find((item) => item.textContent === "复制图片")!
      .click();
    await settle();
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /Cross-origin canvas/);
    assert.equal(files, 0);
  } finally {
    document.createElement = oldCreate;
    Reflect.deleteProperty(globalThis, "ClipboardItem");
  }
});


function customFileLink(path = "/outside/中文 report%20:12.md") {
  fixture({ href: path });
  const native = document.querySelector("a")!;
  const message = native.closest('[data-testid="assistant-message"]')!;
  const row = native.closest("[data-history-row-id]")!;
  message.removeAttribute("data-testid");
  row.setAttribute("data-plugin-row", "true");
  const span = document.createElement("span");
  span.setAttribute("role", "link");
  span.setAttribute("aria-label", path);
  span.textContent = "报告";
  native.replaceWith(span);
  cleanup.push(() => {
    message.closest('[data-testid="agent-chat-scroll"]')?.removeAttribute("hidden");
    span.replaceWith(native);
    message.setAttribute("data-testid", "assistant-message");
    row.removeAttribute("data-plugin-row");
  });
  return { span, row };
}

test("custom renderer file span restores the full menu and exact file target outside the workspace", async () => {
  const path = "/outside/中文 report%20:12.md";
  const { span } = customFileLink(path);
  const calls: { action: string; path: string }[] = [];
  await startUnified(runtime().host, async (input) => {
    calls.push(input);
    return { ok: true, path: input.path, isDirectory: false };
  }, { openSettings() {} });
  assert.equal((await contextMenuAt(span)).defaultPrevented, true);
  assert.deepEqual(
    menuItems().map((x) => x.textContent),
    [
      "Paseo内打开",
      "默认应用程序",
      "其他打开方式›",
      "复制文件",
      "复制文件路径",
      "在 Finder 中显示",
      "隔空投送 (AirDrop)",
      "共享…",
    ],
  );
  menuItems()
    .find((x) => x.textContent === "复制文件")!
    .click();
  await settle();
  assert.deepEqual(calls, [
    { action: "resolve", path },
    { action: "copy-file", path },
  ]);
});

for (const change of ["path", "row", "tab", "hidden"] as const) {
  test(`custom file action rejects changed ${change}`, async () => {
    const { span, row } = customFileLink();
    const rt = runtime();
    const calls: string[] = [];
    await startUnified(rt.host, async ({ path, action }) => {
      calls.push(action);
      return { ok: true, path, isDirectory: false };
    });
    await contextMenuAt(span);
    const copy = menuItems().find((x) => x.textContent === "复制文件")!;
    assert.ok(copy);
    if (change === "path") span.setAttribute("aria-label", "/another.md");
    if (change === "row") row.removeAttribute("data-plugin-row");
    if (change === "tab") rt.panes.get("left")!.focusedTabId = "other";
    if (change === "hidden")
      span.closest('[data-testid="agent-chat-scroll"]')!.setAttribute("hidden", "");
    copy.click();
    await settle();
    assert.deepEqual(calls, ["resolve"]);
  });
}
for (const label of [
  "https://example.com/report.md",
  "javascript:alert(1)",
  "报告",
]) {
  test(`custom text link requires an explicit absolute local target: ${label}`, async () => {
    const { span } = customFileLink(label);
    await start(runtime().host);
    assert.equal((await contextMenuAt(span)).defaultPrevented, false);
  });
}
test("role link without a host plugin message row is not claimed", async () => {
  const { span, row } = customFileLink("/outside/report.md");
  row.removeAttribute("data-plugin-row");
  await start(runtime().host);
  assert.equal((await contextMenuAt(span)).defaultPrevented, false);
});

test("custom file Open in Paseo navigates a file tab instead of triggering the renderer Finder action", async () => {
  const path = "/outside/report.md";
  const { span } = customFileLink(path);
  let rendererPresses = 0;
  span.addEventListener("click", () => rendererPresses++);
  const rt = runtime();
  await startUnified(rt.host);
  await contextMenuAt(span);
  menuItems().find(x => x.textContent === "Paseo内打开")!.click();
  await settle();
  assert.equal(rendererPresses, 0);
  assert.deepEqual(rt.calls, [{ serverId, workspaceId: workspaceKey,
    target: { kind: "file", path }, placement: { mode: "pane", paneId: "right" } }]);
});

for (const [path, expected] of [
  ["docs/guides/中文说明/账号说明.md", "/project/root/docs/guides/中文说明/账号说明.md"],
  ["./relative.md", "/project/root/relative.md"],
  ["资料/中文 report%20:12.md", "/project/root/资料/中文 report%20:12.md"],
  ["README.md", "/project/root/README.md"],
]) {
  test(`custom relative file span resolves against its source workspace: ${path}`, async () => {
    const { span } = customFileLink(path);
    const calls: {action:string;path:string}[] = [];
    await startUnified(runtime().host, async input => { calls.push(input); return {ok:true,path:input.path,isDirectory:false}; });
    assert.equal((await contextMenuAt(span)).defaultPrevented, true);
    const copy = menuItems().find(item => item.textContent === "复制文件");
    assert.ok(copy, JSON.stringify({items:menuItems().map(x=>x.textContent),calls}));
    copy.click();
    await settle();
    assert.deepEqual(calls, [{action:"resolve",path:expected},{action:"copy-file",path:expected}]);
  });
}

for (const path of ["docs/guides/中文说明/账号说明.md", "/outside/中文 report.md"]) {
  test(`plain left click opens a custom file in the right pane: ${path}`, async () => {
    const { span } = customFileLink(path);
    let rendererPresses = 0;
    span.addEventListener("click", () => rendererPresses++);
    const rt = runtime();
    await startUnified(rt.host);
    span.click();
    await settle();
    assert.equal(rendererPresses, 0);
    assert.deepEqual(rt.calls, [{ serverId, workspaceId: workspaceKey,
      target: { kind: "file", path: path.startsWith("/") ? path : `/project/root/${path}` },
      placement: { mode: "pane", paneId: "right" } }]);
  });
}

test("plain left click resolves a Better Paseo file reference with a line suffix", async () => {
  const { span } = customFileLink("方法/角色/运营主编.md:14");
  const rt = runtime();
  const resolved: string[] = [];
  await startUnified(rt.host, async ({ path }) => {
    resolved.push(path);
    return { ok: true, path, isDirectory: false };
  });
  span.click();
  await settle();
  assert.deepEqual(resolved, ["/project/root/方法/角色/运营主编.md"]);
  assert.deepEqual(rt.calls, [{ serverId, workspaceId: workspaceKey,
    target: { kind: "file", path: "/project/root/方法/角色/运营主编.md" },
    placement: { mode: "pane", paneId: "right" } }]);
});

test("a missing inferred file target stays quiet instead of reporting stat failure", async () => {
  const token = "feature/independent-source-scheduling";
  const { span } = customFileLink(token);
  const calls: { action: string; path: string }[] = [];
  await startUnified(runtime().host, async (input) => {
    calls.push(input);
    return {
      ok: false,
      reason: "not-found",
      path: `/project/root/${token}`,
      message: `ENOENT: no such file or directory, stat '/project/root/${token}'`,
    };
  });
  span.click();
  await settle();
  assert.deepEqual(calls, [{ action: "resolve", path: `/project/root/${token}` }]);
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("a missing authored file link reports the file, not the stat error", async () => {
  const path = "/project/root/gone.md";
  fixture({ href: path });
  const row = document.querySelector("[data-history-row-id]")!;
  row.setAttribute("data-plugin-row", "true");
  cleanup.push(() => row.removeAttribute("data-plugin-row"));
  await startUnified(runtime().host, async () => ({
    ok: false,
    reason: "not-found",
    path,
    message: `ENOENT: no such file or directory, stat '${path}'`,
  }));
  await click();
  const alert = document.querySelector('[role="alert"]')!.textContent!;
  assert.match(alert, /文件不存在：\/project\/root\/gone\.md/);
  assert.doesNotMatch(alert, /ENOENT/);
});

// --- file preview documents (PLAN item 3) ---------------------------------

function appFixture(name: string) {
  return {
    id: name.toLowerCase(),
    preset: "editor",
    name,
    enabled: true,
    icon: "AppWindow",
    command: `/Applications/${name}.app`,
    args: "",
    defaults: { name, icon: "AppWindow", command: "", args: "" },
  };
}

function renderPreview(input: { pane?: string; body: React.ReactNode }) {
  const paneId = input.pane ?? "right";
  act(() =>
    root.render(
      <div data-testid={`workspace-pane-${paneId}`}>
        <div data-testid="file-panel-bar" />
        <div data-testid="markdown-preview-frame">{input.body}</div>
      </div>,
    ),
  );
}

const previewAnchors = () => [
  ...document.querySelectorAll<HTMLAnchorElement>('[data-testid="markdown-preview-frame"] a'),
];
const previewImages = () => [
  ...document.querySelectorAll<HTMLImageElement>('[data-testid="markdown-preview-frame"] img'),
];
async function openDocumentMenu(element: Element) {
  const event = await contextMenuAt(element);
  await settle();
  return event;
}
const itemLabels = () => menuItems().map((item) => item.querySelector("span")!.textContent);

function useFileTab(
  panes: Map<string, { focusedTabId: string | null; tabs: unknown[] }>,
  id: string,
  path: string,
) {
  Object.assign(panes.get(id)!, {
    focusedTabId: "tab-file",
    tabs: [{ tabId: "tab-file", target: { kind: "file", path } }],
  });
}

test("preview links resolve from the document directory and reuse the chat file menu", async () => {
  const rt = runtime();
  useFileTab(rt.panes, "right", "docs/说明 文档.md");
  renderPreview({
    body: (
      <>
        <p>
          <a href="01.png">图片</a>
        </p>
        <p>
          <a href="sub/%E5%85%B6%E4%BB%96%20%E6%96%87%E6%A1%A3.md:14">其他</a>
        </p>
        <p>
          <a href="https://example.com/docs">网页</a>
        </p>
        <p>
          <a href="#section">锚点</a>
        </p>
        <p>纯文本</p>
        <div data-paseo-markdown-image-sources='{"blob:preview":"images/封面.png"}'>
          <img src="blob:preview" alt="" />
        </div>
      </>
    ),
  });
  const calls: { path: string; action: string; appId?: string }[] = [];
  await startUnified(
    rt.host,
    async (input) => {
      calls.push(input as { path: string; action: string; appId?: string });
      return { ok: true, path: input.path, isDirectory: false };
    },
    { compatibleApps: async () => [appFixture("Preview")] },
  );

  const opened = await openDocumentMenu(previewAnchors()[0]);
  assert.equal(opened.defaultPrevented, true);
  assert.deepEqual(itemLabels(), [
    "Paseo内打开",
    "默认应用程序",
    "其他打开方式",
    "复制文件",
    "复制文件路径",
    "在 Finder 中显示",
    "隔空投送 (AirDrop)",
    "共享…",
  ]);
  assert.equal(itemLabels().includes("在新窗口中打开"), false);
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/01.png", action: "resolve" });
  menuItems()[3].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/01.png", action: "copy-file" });
  await openDocumentMenu(previewAnchors()[0]);
  menuItems()[5].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/01.png", action: "reveal" });
  await openDocumentMenu(previewAnchors()[0]);
  menuItems()[6].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/01.png", action: "airdrop" });
  await openDocumentMenu(previewAnchors()[0]);
  menuItems()[7].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/01.png", action: "share" });

  await openDocumentMenu(previewAnchors()[1]);
  assert.deepEqual(calls.at(-1), {
    path: "/project/root/docs/sub/其他 文档.md",
    action: "resolve",
  });

  await openDocumentMenu(previewImages()[0]);
  assert.deepEqual(itemLabels(), [
    "默认应用程序",
    "其他打开方式",
    "复制图片文件",
    "复制图片路径",
    "在 Finder 中显示",
    "隔空投送 (AirDrop)",
    "共享…",
  ]);
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/images/封面.png", action: "resolve" });
});

test("web links, anchors and plain text in a preview keep the native menu", async () => {
  const rt = runtime();
  useFileTab(rt.panes, "right", "docs/readme.md");
  renderPreview({
    body: (
      <>
        <p>
          <a href="https://example.com/docs">网页</a>
        </p>
        <p>
          <a href="#section">锚点</a>
        </p>
        <p>纯文本</p>
      </>
    ),
  });
  await startUnified(rt.host);
  for (const element of [...previewAnchors(), document.querySelector("p")!]) {
    const event = await contextMenuAt(element);
    assert.equal(event.defaultPrevented, false);
    assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
  }
});

test("a preview in another host, or outside the reading frame, is never claimed", async () => {
  const rt = runtime();
  useFileTab(rt.panes, "right", "docs/readme.md");
  act(() =>
    root.render(
      <div data-testid="workspace-pane-right">
        <div data-testid="file-source-editor">
          <a href="01.png">01.png</a>
        </div>
        <div data-testid="markdown-preview-frame">
          <a href="01.png">01.png</a>
        </div>
      </div>,
    ),
  );
  const sourceAnchor = document.querySelector('[data-testid="file-source-editor"] a')!;
  await startUnified(rt.host);
  let event = await contextMenuAt(sourceAnchor);
  assert.equal(event.defaultPrevented, false);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);

  dispose();
  await startUnified(rt.host, undefined, { ownServerId: async () => "another host" });
  event = await contextMenuAt(previewAnchors()[0]);
  assert.equal(event.defaultPrevented, false);
  assert.equal(document.querySelector('[data-testid="link-hub-menu"]'), null);
});

test("two preview panes resolve against their own document", async () => {
  const rt = runtime();
  useFileTab(rt.panes, "right", "docs/a.md");
  useFileTab(rt.panes, "left", "notes/b.md");
  act(() =>
    root.render(
      <>
        <div data-testid="workspace-pane-right">
          <div data-testid="markdown-preview-frame">
            <a href="01.png">right</a>
          </div>
        </div>
        <div data-testid="workspace-pane-left">
          <div data-testid="markdown-preview-frame">
            <a href="01.png">left</a>
          </div>
        </div>
      </>,
    ),
  );
  const calls: { path: string; action: string }[] = [];
  await startUnified(rt.host, async (input) => {
    calls.push(input as { path: string; action: string });
    return { ok: true, path: input.path, isDirectory: false };
  });
  const [right, left] = previewAnchors();
  await openDocumentMenu(right);
  assert.equal(calls.at(-1)!.path, "/project/root/docs/01.png");
  await openDocumentMenu(left);
  assert.equal(calls.at(-1)!.path, "/project/root/notes/01.png");
});

test("a preview that shows another document blocks the open action", async () => {
  const rt = runtime();
  useFileTab(rt.panes, "right", "docs/readme.md");
  renderPreview({ body: <a href="01.png">图片</a> });
  const calls: { path: string; action: string }[] = [];
  await startUnified(rt.host, async (input) => {
    calls.push(input as { path: string; action: string });
    return { ok: true, path: input.path, isDirectory: false };
  });
  await openDocumentMenu(previewAnchors()[0]);
  assert.equal(calls.at(-1)!.action, "resolve");
  useFileTab(rt.panes, "right", "docs/other.md");
  menuItems()[0].click();
  await settle();
  assert.equal(calls.filter((call) => call.action !== "resolve").length, 0);
  assert.match(document.querySelector('[role="alert"]')!.textContent!, /已改变/);
});


// --- directory links share one Finder-first menu --------------------------

const directoryLabels = ["在 Finder 中打开", "复制文件夹", "复制文件夹路径"];

function directoryAction(
  calls: { path: string; action: string; appId?: string }[],
  resolved = "/project/root/docs/交付目录",
) {
  return async (input: { path: string; action: string; appId?: string }) => {
    calls.push(input);
    return { ok: true as const, path: input.action === "resolve" ? resolved : input.path, isDirectory: true };
  };
}

test("a document directory link shows Finder first, then the two copies", async () => {
  const rt = runtime();
  useFileTab(rt.panes, "right", "docs/说明 文档.md");
  renderPreview({ body: <a href="交付目录">交付</a> });
  const calls: { path: string; action: string; appId?: string }[] = [];
  const clipboard: string[] = [];
  let appRequests = 0;
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text: string) => clipboard.push(text) },
    configurable: true,
  });
  await startUnified(rt.host, directoryAction(calls), {
    compatibleApps: async () => {
      appRequests++;
      return [appFixture("Preview")];
    },
  });
  const event = await openDocumentMenu(previewAnchors()[0]);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(itemLabels(), directoryLabels);
  assert.equal(appRequests, 0);
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/交付目录", action: "resolve" });

  menuItems()[0].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/交付目录", action: "open" });

  await openDocumentMenu(previewAnchors()[0]);
  menuItems()[1].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/交付目录", action: "copy-file" });

  await openDocumentMenu(previewAnchors()[0]);
  menuItems()[2].click();
  await settle();
  assert.deepEqual(clipboard, ["/project/root/docs/交付目录"]);
  assert.equal(appRequests, 0);
});

test("a chat directory link uses the same Finder-first menu", async () => {
  const rt = runtime();
  fixture({ href: "/project/root/docs/交付目录" });
  const calls: { path: string; action: string; appId?: string }[] = [];
  await startUnified(rt.host, directoryAction(calls));
  const event = await contextMenuAt(document.querySelector("a")!);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(itemLabels(), directoryLabels);
  menuItems()[0].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/docs/交付目录", action: "open" });
});

test("a directory symlink opens and copies the resolved directory", async () => {
  const rt = runtime();
  useFileTab(rt.panes, "right", "docs/说明 文档.md");
  renderPreview({ body: <a href="交付快捷方式">交付</a> });
  const calls: { path: string; action: string; appId?: string }[] = [];
  const clipboard: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text: string) => clipboard.push(text) },
    configurable: true,
  });
  await startUnified(rt.host, directoryAction(calls, "/project/root/真实 交付目录"));
  await openDocumentMenu(previewAnchors()[0]);
  assert.deepEqual(itemLabels(), directoryLabels);
  menuItems()[0].click();
  await settle();
  assert.deepEqual(calls.at(-1), { path: "/project/root/真实 交付目录", action: "open" });
  await openDocumentMenu(previewAnchors()[0]);
  menuItems()[2].click();
  await settle();
  assert.deepEqual(clipboard, ["/project/root/真实 交付目录"]);
});

test("Better Paseo file link with #L range or section anchor resolves the underlying file instead of missingFile", async () => {
  const realFile = "/workspace/docs/中文操作指南.md";
  const { span } = customFileLink(`${realFile}#L93-L120`);
  const calls: { action: string; path: string }[] = [];
  await startUnified(runtime().host, async (input) => {
    calls.push(input);
    if (input.path !== realFile) {
      return { ok: false, reason: "not-found", path: input.path, message: "ENOENT" };
    }
    return { ok: true, path: input.path, isDirectory: false };
  });
  assert.equal((await contextMenuAt(span)).defaultPrevented, true);
  await settle();
  const menuText = document.querySelector('[data-testid="link-hub-menu"]')!.textContent ?? "";
  assert.doesNotMatch(menuText, /文件不存在/);
  assert.deepEqual(calls, [{ action: "resolve", path: realFile }]);
  const reveal = menuItems().find((x) => x.textContent === "在 Finder 中显示")!;
  assert.equal(reveal.disabled, false);
  reveal.click();
  await settle();
  assert.deepEqual(calls.at(-1), { action: "reveal", path: realFile });
});

for (const [raw, expected] of [
  [
    "/workspace/docs/中文操作指南.md#L93-L120",
    "/workspace/docs/中文操作指南.md",
  ],
  ["README.md#L10-L20", "/project/root/README.md"],
  [
    "docs/notes/CUSTOMIZATIONS.md#2026-11-18-demo-中文锚点说明",
    "/project/root/docs/notes/CUSTOMIZATIONS.md",
  ],
  ["tools/switch-agy-account.py:120-145", "/project/root/tools/switch-agy-account.py"],
  ["/outside/demo#L12.html", "/outside/demo#L12.html"],
] as const) {
  test(`plain left click resolves Better Paseo suffix/fragment target: ${raw}`, async () => {
    const { span } = customFileLink(raw);
    const rt = runtime();
    const resolved: string[] = [];
    await startUnified(rt.host, async ({ path }) => {
      resolved.push(path);
      return { ok: true, path, isDirectory: false };
    });
    span.click();
    await settle();
    assert.deepEqual(resolved, [expected]);
    assert.deepEqual(rt.calls, [
      {
        serverId,
        workspaceId: workspaceKey,
        target: { kind: "file", path: expected },
        placement: { mode: "pane", paneId: "right" },
      },
    ]);
  });
}

test("plain left click on a Better Paseo directory link opens it in Finder instead of a file tab", async () => {
  const dir = "docs/releases/2026-11-24_示例发布包/V2/图片/";
  const expected = "/project/root/docs/releases/2026-11-24_示例发布包/V2/图片";
  const { span } = customFileLink(dir);
  let rendererPresses = 0;
  span.addEventListener("click", () => rendererPresses++);
  const rt = runtime();
  const calls: { path: string; action: string; appId?: string }[] = [];
  await startUnified(rt.host, directoryAction(calls, expected));
  span.click();
  await settle();
  assert.equal(rendererPresses, 0);
  assert.deepEqual(rt.calls, []);
  assert.deepEqual(calls, [
    { path: expected, action: "resolve" },
    { path: expected, action: "open" },
  ]);
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("plain left click on a directory symlink opens the resolved directory and surfaces open failure", async () => {
  const { span } = customFileLink("交付快捷方式/");
  const rt = runtime();
  const calls: { path: string; action: string }[] = [];
  await startUnified(rt.host, async (input) => {
    calls.push({ path: input.path, action: input.action });
    if (input.action === "resolve") {
      return { ok: true, path: "/project/root/真实 交付目录", isDirectory: true };
    }
    return { ok: false, reason: "failed", message: "Finder launch failed" };
  });
  span.click();
  await settle();
  assert.deepEqual(rt.calls, []);
  assert.deepEqual(calls, [
    { path: "/project/root/交付快捷方式", action: "resolve" },
    { path: "/project/root/真实 交付目录", action: "open" },
  ]);
  const alert = document.querySelector('[role="alert"]')?.textContent ?? "";
  assert.match(alert, /Finder launch failed/);
});

test("public API fallback host keeps chat file right-click menus working without Paseo internal modules", async () => {
  fixture({ href: "docs/guide.md#L12-L20", text: "guide" });
  const anchor = document.querySelector("a")!;
  const fallback = createFallbackHost({
    isMacClient: true,
    lookupWorkspace: ({ workspaceId: wid }) =>
      wid === workspaceId ? { workspaceId: wid, workspaceDirectory: "/project/root" } : null,
  });
  const calls: { path: string; action: string }[] = [];
  await startUnified(fallback, async (input) => {
    calls.push({ path: input.path, action: input.action });
    return { ok: true, path: input.path, isDirectory: false };
  });
  anchor.dispatchEvent(
    new dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  await settle();
  const labels = Array.from(document.querySelectorAll('[role="menuitem"]')).map(
    (node) => node.textContent,
  );
  assert.deepEqual(labels, [
    "Paseo内打开",
    "默认应用程序",
    "复制文件",
    "复制文件路径",
    "在 Finder 中显示",
    "隔空投送 (AirDrop)",
    "共享…",
  ]);
  assert.deepEqual(calls, [{ path: "/project/root/docs/guide.md", action: "resolve" }]);
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("non-macOS daemon hides macOS-only menu actions and uses neutral folder labels", async () => {
  fixture({ href: "docs/index.html", text: "index" });
  const anchor = document.querySelector("a")!;
  const rt = runtime();
  dispose = install({
    isWeb: true,
    ownServerId: async () => serverId,
    hostPlatform: async () => "win32",
    readPreferences: async () => valuesSchema.parse({}),
    openExternal: async () => {},
    openHtml: async () => {},
    fileAction: async (input) => ({ ok: true, path: input.path, isDirectory: false }),
    compatibleApps: async () => [],
    errorText: () => ({ failure: "Failed.", dismiss: "Dismiss" }),
    discover: async () => rt.host,
  });
  await settle();
  anchor.dispatchEvent(
    new dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  await settle();
  const labels = Array.from(document.querySelectorAll('[role="menuitem"]')).map(
    (node) => node.textContent,
  );
  assert.deepEqual(labels, [
    "Paseo内打开",
    "默认应用程序",
    "其他打开方式›",
    "复制文件路径",
    "在文件夹中显示",
  ]);
  assert.equal(document.querySelector('[data-testid="link-hub-html-open-browser"]'), null);
});
