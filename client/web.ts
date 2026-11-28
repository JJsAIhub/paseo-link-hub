/// <reference lib="dom" />
import { z } from "zod";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { fileLinkRpc } from "../shared/file-links";
import type { App } from "../shared/open-with";
import type { LinkPreferences } from "../shared/preferences";
import { hrefKind } from "../shared/targets";
import {
  BrowserOpenError,
  createFallbackHost,
  createHost,
  resolveContextModuleIds,
  type BrowserHost,
  type ChatBrowserIntent,
  type ChatLink,
  type DocumentContext,
  type HtmlIntent,
  type LinkTarget,
  type MenuLink,
  type SourceContext,
} from "./host";
import { installAttachmentGallery } from "./attachment-gallery";
import { installHtmlToolbar } from "./html-toolbar";
import { installImageToolbar } from "./image-toolbar";

const PANE = '[data-testid^="workspace-pane-"]';
const CHAT = '[data-testid="agent-chat-scroll"]';
const MESSAGE = '[data-testid="assistant-message"], [data-testid="user-message"]';
const PLUGIN_MESSAGE = '[data-plugin-row="true"][data-history-row-id][data-message-id]';
const OWNERS = Symbol.for("paseo.plugin.link-hub.host-owners");
const callable = z.custom<(...args: unknown[]) => unknown>((value) => typeof value === "function");

export const menuCopy = {
  en: {
    menu: "Links and apps",
    image: "Image",
    link: "Link",
    inApp: "Open in Paseo",
    htmlInApp: "Paseo browser",
    fileInApp: "Open in Paseo",
    browser: "System browser",
    external: "System browser",
    open: "Default application",
    reveal: "Show in Finder",
    revealFolder: "Show in Folder",
    airdrop: "AirDrop",
    share: "Share…",
    openWith: "Other opening options",
    openWithTrigger: "Open with",
    openWindow: "Open in new window",
    copyFile: "Copy file",
    copyDirectory: "Copy folder",
    copyDirectoryPath: "Copy folder path",
    copyImageFile: "Copy image file",
    copyImagePath: "Copy image path",
    copyUnknownPath: "Copy path",
    copyPath: "Copy file path",
    copyImage: "Copy image",
    copyImageAddress: "Copy image address",
    copyAddress: "Copy link address",
    copyWebAddress: "Copy webpage link",
    openInFinder: "Open in Finder",
    openFolder: "Open folder",
    htmlToolbarTitle: "Open saved HTML in system browser",
    galleryPrev: "Previous image",
    galleryNext: "Next image",
    galleryOpenPreview: "Open in Preview",
    galleryOpenPreviewAria: "Open current image in macOS Preview",
    galleryImageNotLoaded: "Image is not loaded yet",
    galleryImageFetchFailed: "Failed to read image: ",
    galleryImageTooLarge: "Image is larger than 20 MB",
    edit: "Edit apps…",
    loading: "Reading file information…",
    loadingApps: "Reading applications…",
    noApps: "No compatible applications",
    appsFailed: "Could not read applications",
    missingFile: "File not found: ",
    changed: "The source chat or link has changed.",
  },
  "zh-CN": {
    menu: "链接与打开方式",
    image: "图片",
    link: "链接",
    inApp: "Paseo内打开",
    htmlInApp: "Paseo内打开",
    fileInApp: "Paseo内打开",
    browser: "系统默认浏览器",
    external: "系统默认浏览器",
    open: "默认应用程序",
    reveal: "在 Finder 中显示",
    revealFolder: "在文件夹中显示",
    airdrop: "隔空投送 (AirDrop)",
    share: "共享…",
    openWith: "其他打开方式",
    openWithTrigger: "打开方式",
    openWindow: "在新窗口中打开",
    copyFile: "复制文件",
    copyDirectory: "复制文件夹",
    copyDirectoryPath: "复制文件夹路径",
    copyImageFile: "复制图片文件",
    copyImagePath: "复制图片路径",
    copyUnknownPath: "复制路径",
    copyPath: "复制文件路径",
    copyImage: "复制图片",
    copyImageAddress: "复制图片地址",
    copyAddress: "复制链接地址",
    copyWebAddress: "复制网页链接",
    openInFinder: "在 Finder 中打开",
    openFolder: "打开文件夹",
    htmlToolbarTitle: "在主机系统浏览器打开（已保存的文件）",
    galleryPrev: "上一张图片",
    galleryNext: "下一张图片",
    galleryOpenPreview: "用预览打开",
    galleryOpenPreviewAria: "用 macOS 预览打开当前图片",
    galleryImageNotLoaded: "图片尚未加载",
    galleryImageFetchFailed: "图片读取失败：",
    galleryImageTooLarge: "图片大于 20 MB",
    edit: "编辑程序…",
    loading: "正在读取文件信息…",
    loadingApps: "正在读取应用程序…",
    noApps: "没有可打开的应用程序",
    appsFailed: "读取应用程序失败",
    missingFile: "文件不存在：",
    changed: "源聊天或链接已改变。",
  },
};
export type MenuKey = keyof typeof menuCopy.en;
export interface FallbackWorkspaceDirectory {
  workspaces: ReadonlyMap<string, string>;
  agents: ReadonlyMap<string, string>;
}
export interface LinkControllerOptions {
  isWeb: boolean;
  /** The installation's daemon identity. An unknown host never claims a DOM event. */
  ownServerId(): Promise<string>;
  /** The daemon OS platform (e.g. "darwin", "win32", "linux"); defaults to "darwin" when omitted. */
  hostPlatform?(): Promise<string>;
  /** Public Paseo API snapshot loader used only when private frontend exports are unavailable. */
  loadWorkspaces?(): Promise<FallbackWorkspaceDirectory>;
  readPreferences(): Promise<LinkPreferences>;
  openAttachment?(dataUrl: string): Promise<unknown>;
  openExternal(url: string): Promise<void>;
  openHtml?(intent: HtmlIntent): Promise<unknown>;
  fileAction?(input: RpcInput<typeof fileLinkRpc>): Promise<RpcOutput<typeof fileLinkRpc>>;
  apps?(): readonly App[];
  compatibleApps?(path: string): Promise<readonly App[]>;
  openSettings?(): void;
  label?(key: MenuKey): string;
  errorText(): { failure: string; dismiss: string };
  discover?: (signal: AbortSignal) => Promise<BrowserHost>;
}

export function visible(element: Element): boolean {
  return (
    element.isConnected &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    element.getClientRects().length > 0
  );
}
function asElement(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
}
function chatLink(element: Element, url: string, text = "", unwrap = false): ChatLink | null {
  const message = element.closest(MESSAGE) ?? element.closest(PLUGIN_MESSAGE);
  const chat = element.closest(CHAT);
  const pane = element.closest(PANE);
  if (
    !message ||
    !chat ||
    !pane ||
    !chat.contains(message) ||
    !pane.contains(chat) ||
    ![message, chat, pane].every(visible)
  )
    return null;
  const tabs = Array.from(
    pane.querySelectorAll('[data-testid^="workspace-tab-agent_"][aria-selected="true"]'),
  ).filter(visible);
  if (tabs.length !== 1) return null;
  const paneId = pane.getAttribute("data-testid")!.slice("workspace-pane-".length);
  const agentId = tabs[0].getAttribute("data-testid")!.slice("workspace-tab-agent_".length);
  return paneId && agentId ? { url, text, unwrap, paneId, agentId } : null;
}
const FILE_POSITION_SUFFIX =
  /(\.[A-Za-z0-9]+)(:[1-9]\d*(?::[1-9]\d*)?(?:-[1-9]\d*(?::[1-9]\d*)?)?|#.+)$/;
function splitFilePosition(path: string): { filePath: string; suffix: string } {
  const suffix = path.match(FILE_POSITION_SUFFIX)?.[2] ?? "";
  return { filePath: suffix ? path.slice(0, -suffix.length) : path, suffix };
}
// Some renderers expose a file as selectable text rather than an anchor. Only
// accept their explicit file path inside a host-owned plugin timeline row.
// Relative paths are resolved by the host against that message workspace.
function textFilePath(element: HTMLElement): string | null {
  if (element.getAttribute("role") !== "link" || !element.closest(PLUGIN_MESSAGE))
    return null;
  const explicit = element.getAttribute("data-paseo-file-path");
  if (explicit) return explicit;
  const path = element.getAttribute("aria-label");
  if (!path) return null;
  const { filePath } = splitFilePosition(path);
  return (/[\\/]/.test(filePath) || /\.[A-Za-z0-9]+$/.test(filePath)) &&
    hrefKind(filePath, location.href) === "local"
    ? path
    : null;
}
function linkElement(element: Element | null): HTMLElement | null {
  const anchor = element?.closest<HTMLAnchorElement>("a[href]");
  if (anchor) return anchor;
  const text = element?.closest<HTMLElement>(
    '[role="link"][data-paseo-file-path], [role="link"][aria-label]',
  );
  return text && textFilePath(text) ? text : null;
}
function linkUrl(element: HTMLElement): string | null {
  if (element.matches("a[href]")) return element.getAttribute("href");
  const path = textFilePath(element);
  if (!path) return null;
  // Preserve source-position and fragment syntax after the extension for the
  // host parser, while encoding literal filename punctuation in the path stem.
  const { filePath, suffix } = splitFilePosition(path);
  if (!filePath) return null;
  const encodedSuffix = suffix.startsWith("#") ? `#${encodeURIComponent(suffix.slice(1))}` : suffix;
  return (
    filePath
      .split(/([/\\])/)
      .map((part) =>
        part === "/" || part === "\\" || /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part),
      )
      .join("") + encodedSuffix
  );
}

export function clickedLink(event: Pick<MouseEvent, "target">): ChatLink | null {
  const anchor = linkElement(asElement(event.target));
  if (
    !anchor ||
    anchor.hasAttribute("download") ||
    !(anchor.closest('[data-testid="assistant-message"]') || anchor.closest(PLUGIN_MESSAGE))
  )
    return null;
  return chatLink(
    anchor,
    linkUrl(anchor) ?? "",
    anchor.textContent ?? "",
    anchor.dataset.paseoMarkdownUnwrap === "true" || anchor.querySelector("code") !== null,
  );
}

/** A right-click target shared by every surface that shows the link menu. */
interface SurfaceTarget<L extends MenuLink> {
  element: HTMLElement;
  anchor: HTMLElement | null;
  link: L | null;
  image: HTMLImageElement | null;
  imageLink: L | null;
}
type MenuTarget = SurfaceTarget<ChatLink>;

/** What differs between the chat timeline and an authored document. */
interface MenuSurface<L extends MenuLink> {
  serverId: string;
  workspaceId: string;
  classify(link: L): LinkTarget;
  /** Only the chat surface can open a web link in a Paseo browser pane. */
  prepare(link: L): ChatBrowserIntent | null;
  assertCurrent(target: SurfaceTarget<L>, capturedImageSource: string | null): void;
  openInPaseo(anchor: HTMLElement, link: L, path: string): void;
}
function imageSource(image: HTMLImageElement): string {
  const src = image.getAttribute("src") ?? "";
  const mapping = image
    .closest("[data-paseo-markdown-image-sources]")
    ?.getAttribute("data-paseo-markdown-image-sources");
  if (!mapping) return src;
  const parsed = z.record(z.string(), z.string()).safeParse(
    (() => {
      try {
        return JSON.parse(mapping);
      } catch (error) {
        console.error("[link-hub] Invalid markdown image source map", error);
        return null;
      }
    })(),
  );
  return parsed.success ? (parsed.data[src] ?? src) : src;
}
function menuTarget(element: Element | null): MenuTarget | null {
  if (!element) return null;
  const anchor = linkElement(element);
  if (anchor?.hasAttribute("download")) return null;
  const image = element.closest<HTMLImageElement>("img");
  const link = anchor
    ? chatLink(
        anchor,
        linkUrl(anchor) ?? "",
        anchor.textContent ?? "",
        anchor.dataset.paseoMarkdownUnwrap === "true" || anchor.querySelector("code") !== null,
      )
    : null;
  const imageLink = image && visible(image) ? chatLink(image, imageSource(image)) : null;
  if (!link && !imageLink) return null;
  return { element: (image ?? anchor)!, anchor, link, image: imageLink ? image : null, imageLink };
}

function sameSource(a: SourceContext | null, b: SourceContext): boolean {
  return (
    a !== null &&
    Object.keys(b).every((key) => a[key as keyof SourceContext] === b[key as keyof SourceContext])
  );
}
function imageToPng(image: HTMLImageElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (!image.naturalWidth || !image.naturalHeight) {
      reject(new Error("Image pixels are not loaded."));
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      reject(new Error("No 2D canvas."));
      return;
    }
    context.drawImage(image, 0, 0);
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Image could not be encoded as PNG."))),
      "image/png",
    );
  });
}

interface MenuItem {
  separator?: boolean;
  label: string;
  image?: string;
  run?: () => unknown;
  children?: MenuItem[];
  loadChildren?(): Promise<MenuItem[]>;
  disabled?: boolean;
}

/** Shared menu shell passed to each surface's item builder. */
interface MenuSession {
  menu: HTMLElement;
  render(box: HTMLElement, items: MenuItem[]): void;
  note(text: string): HTMLElement;
  buttons(box: HTMLElement): HTMLButtonElement[];
  place(box: HTMLElement, left: number, top: number): void;
  action(run: () => unknown): () => void;
  validate(): void;
  fileCall(
    path: string,
    action: RpcInput<typeof fileLinkRpc>["action"],
    appId?: string,
  ): Promise<FileResult>;
  apps(path: string, list: readonly App[], compatible: boolean): MenuItem[];
  /** A themed 16px lucide glyph for a menu row. */
  icon(name: string): string;
  isClosed(): boolean;
  anchor: { x: number; y: number };
}

type FileResult = Extract<RpcOutput<typeof fileLinkRpc>, { ok: true }>;

/** The host file pane asks Link Hub for its toolbar menu with this event. */
export const fileMenuEvent = "paseo:file-open-menu";
const fileMenuDetail = z.object({
  serverId: z.string().min(1),
  workspaceId: z.string().min(1),
  path: z.string().min(1),
  canOpenNewWindow: z.boolean(),
  openWindow: z.custom<() => unknown>((value) => typeof value === "function").optional(),
  isCurrent: z.custom<() => boolean>((value) => typeof value === "function"),
});
export type FileMenuDetail = z.infer<typeof fileMenuDetail>;

/** Pure DOM controller. All event handling and injected nodes are owned by one daemon installation. */
export function install(options: LinkControllerOptions): () => void {
  if (!options.isWeb || typeof document === "undefined") return () => {};
  let owners: Map<string, () => void> | undefined;
  const lifetime = new AbortController();
  let host: BrowserHost | null = null;
  let ownId: string | null = null;
  let isMacHost = true;
  let alert: HTMLElement | null = null;
  let closeMenu = () => {};
  let removeToolbar = () => {};
  let removeImageToolbar = () => {};
  let removeGallery = () => {};
  const nativeClicks = new WeakSet<Element>();
  const t = (key: MenuKey) => options.label?.(key) ?? menuCopy["zh-CN"][key];
  function clearAlert() {
    alert?.remove();
    alert = null;
  }
  function showError(error: unknown) {
    if (lifetime.signal.aborted) return;
    console.error("[link-hub] Link action failed", {
      browserId: error instanceof BrowserOpenError ? error.browserId : null,
      error,
    });
    clearAlert();
    alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = `${options.errorText().failure}${error instanceof Error ? ` ${error.message}` : ""} `;
    Object.assign(alert.style, {
      position: "fixed",
      bottom: "20px",
      right: "20px",
      maxWidth: "400px",
      zIndex: "2147483647",
      background: "Canvas",
      color: "CanvasText",
      colorScheme: "light dark",
      border: "1px solid ButtonBorder",
      padding: "12px",
      borderRadius: "8px",
    });
    const dismiss = document.createElement("button");
    dismiss.textContent = options.errorText().dismiss;
    dismiss.addEventListener("click", clearAlert, { once: true });
    alert.append(dismiss);
    document.body.append(alert);
  }
  function source(link: ChatLink) {
    const result = host?.source(link, location.pathname);
    return result?.serverId === ownId ? result : null;
  }
  function assertCurrent(link: ChatLink, context: SourceContext) {
    if (lifetime.signal.aborted || !sameSource(source(link), context))
      throw new Error(t("changed"));
  }
  /**
   * A local file link authored in a file preview. Relative paths resolve from the
   * document's own directory, and the pane stays the owner of the target.
   */
  function documentTarget(
    element: Element | null,
  ): (SurfaceTarget<MenuLink> & { frame: Element; context: DocumentContext }) | null {
    if (!element || !host?.prepareDocument || !host.classifyDocument) return null;
    const frame = element.closest('[data-testid="markdown-preview-frame"]');
    if (!frame || !visible(frame)) return null;
    const pane = element.closest(PANE);
    const paneId = pane?.getAttribute("data-testid")?.slice("workspace-pane-".length);
    if (!paneId) return null;
    const context = host.prepareDocument(paneId, location.pathname);
    // Another host's document must never resolve to a same-named path here.
    if (!context || context.serverId !== ownId) return null;
    const anchor = element.closest<HTMLAnchorElement>("a[href]");
    const image = element.closest<HTMLImageElement>("img");
    const inFrame = <T extends Element>(node: T | null): node is T =>
      node !== null && frame.contains(node);
    const link: MenuLink | null =
      inFrame(anchor) && !anchor.hasAttribute("download")
        ? {
            url: linkUrl(anchor) ?? "",
            text: anchor.textContent ?? "",
            unwrap:
              anchor.dataset.paseoMarkdownUnwrap === "true" || anchor.querySelector("code") !== null,
          }
        : null;
    const imageLink: MenuLink | null =
      inFrame(image) && visible(image) ? { url: imageSource(image), text: "", unwrap: false } : null;
    const isFile = (item: MenuLink | null) =>
      item !== null && host!.classifyDocument!(item, context).kind === "file";
    const fileLink = isFile(link) ? link : null;
    const fileImage = isFile(imageLink) ? imageLink : null;
    // Anchors, web links and plain text keep the native menu.
    if (!fileLink && !fileImage) return null;
    return {
      element: (fileImage ? image! : anchor!) as HTMLElement,
      anchor: fileLink ? anchor : null,
      link: fileLink,
      image: fileImage ? image : null,
      imageLink: fileImage,
      frame,
      context,
    };
  }
  function documentSurface(
    target: SurfaceTarget<MenuLink> & { frame: Element; context: DocumentContext },
  ): MenuSurface<MenuLink> {
    return {
      serverId: target.context.serverId,
      workspaceId: target.context.workspaceId,
      classify: (link) => host!.classifyDocument!(link, target.context),
      // A preview never opens a Paseo browser pane from this menu.
      prepare: () => null,
      // The menu item is the same click the preview already handles.
      openInPaseo: (anchor) => nativeOpen(anchor),
      assertCurrent(fresh, capturedImageSource) {
        if (lifetime.signal.aborted) throw new Error(t("changed"));
        const current = documentTarget(fresh.element);
        if (!current) throw new Error(t("changed"));
        if (
          current.context.serverId !== target.context.serverId ||
          current.context.workspaceId !== target.context.workspaceId ||
          current.context.documentPath !== target.context.documentPath ||
          current.anchor !== target.anchor ||
          current.image !== target.image ||
          current.link?.url !== target.link?.url ||
          current.link?.text !== target.link?.text ||
          current.link?.unwrap !== target.link?.unwrap ||
          (current.imageLink?.url ?? null) !== capturedImageSource
        )
          throw new Error(t("changed"));
      },
    };
  }
  function showDocumentMenu(
    event: MouseEvent | KeyboardEvent,
    target: SurfaceTarget<MenuLink> & { frame: Element; context: DocumentContext },
  ) {
    showSurfaceMenu(event, target, documentSurface(target));
  }
  function nativeOpen(anchor: HTMLElement) {
    nativeClicks.add(anchor);
    try {
      anchor.click();
    } finally {
      nativeClicks.delete(anchor);
    }
  }
  function openInPaseo(anchor: HTMLElement, link: ChatLink, path: string) {
    if (anchor.matches("a[href]")) return nativeOpen(anchor);
    if (!host?.openFile) throw new Error("File navigation unavailable");
    host.openFile(link, location.pathname, path);
  }
  function onClick(event: MouseEvent) {
    const anchor = linkElement(asElement(event.target));
    if (anchor && nativeClicks.has(anchor)) return;
    if (!host || event.defaultPrevented || event.button !== 0 || event.shiftKey || event.altKey)
      return;
    if (host.modifierKey === "meta" ? event.ctrlKey : event.metaKey) return;
    const modified = host.modifierKey === "meta" ? event.metaKey : event.ctrlKey;
    const link = clickedLink(event);
    if (!link || hrefKind(link.url, location.href) === "passive") return;
    const context = source(link);
    if (!context) return;
    const file = !modified && anchor?.closest(PLUGIN_MESSAGE) ? host.classify(link, context) : null;
    if (file?.kind === "file") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeMenu();
      const target = anchor!;
      void (async () => {
        if (!options.fileAction) throw new Error("File navigation unavailable");
        const result = await options.fileAction({ path: file.path, action: "resolve" });
        assertCurrent(link, context);
        if (!target.isConnected || linkUrl(target) !== link.url) throw new Error(t("changed"));
        // A renderer may offer plain text as a file link; a missing target then
        // means the text was not a file at all, not that opening it failed.
        if (!result.ok) {
          if (result.reason === "not-found" && !target.matches("a[href]")) return;
          throw new Error(
            result.reason === "not-found"
              ? `${t("missingFile")}${result.path ?? file.path}`
              : (result.message ?? result.reason),
          );
        }
        if (result.isDirectory) {
          const opened = await options.fileAction({ path: result.path, action: "open" });
          if (!opened.ok) throw new Error(opened.message ?? opened.reason);
        } else {
          if (!host?.openFile) throw new Error("File navigation unavailable");
          host.openFile(link, location.pathname, result.path);
        }
        clearAlert();
      })().catch(showError);
      return;
    }
    const html = modified && isMacHost ? host.prepareHtml?.(link, location.pathname) : null;
    const intent = host.prepare(link, location.pathname);
    if (!intent && !(html && options.openHtml)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeMenu();
    const target = anchor!;
    const validate = () => {
      assertCurrent(link, context);
      if (!target.isConnected || linkUrl(target) !== link.url) throw new Error(t("changed"));
    };
    void (async () => {
      if (html && options.openHtml) {
        validate();
        await options.openHtml(html);
      } else {
        const values = await options.readPreferences();
        validate();
        if (values[modified ? "modifiedClick" : "click"] === "external")
          await options.openExternal(link.url);
        else host!.open(intent!);
      }
      clearAlert();
    })().catch(showError);
  }

  function openMenu(input: {
    element: Element;
    x: number;
    y: number;
    validate(): void;
    build(session: MenuSession): void;
  }): void {
    closeMenu();
    const previousFocus = document.activeElement;
    const menuEvents = new AbortController();
    const menu = document.createElement("div");
    menu.dataset.testid = "link-hub-menu";
    menu.setAttribute("aria-label", t("menu"));
    menu.setAttribute("role", "menu");
    let submenu: HTMLElement | null = null;
    let busy = false;
    let closed = false;
    // Use the source's actual surface, including custom Paseo themes.
    const theme = themeFrom(input.element);
    const style = {
      position: "fixed",
      zIndex: "2147483647",
      width: "188px",
      boxSizing: "border-box",
      maxWidth: "calc(100vw - 16px)",
      maxHeight: "min(420px, calc(100vh - 16px))",
      overflowY: "auto",
      padding: "5px",
      border: "1px solid color-mix(in srgb, currentColor 20%, transparent)",
      borderRadius: "9px",
      background: theme.background,
      color: theme.foreground,
      colorScheme: getComputedStyle(document.documentElement).colorScheme || "light dark",
      boxShadow: "0 8px 28px #0005",
      fontFamily: theme.fontFamily || "-apple-system, BlinkMacSystemFont, sans-serif",
      fontSize: "13px",
      lineHeight: "18px",
    };
    Object.assign(menu.style, style);
    const place = (box: HTMLElement, left: number, top: number) => {
      const bounds = box.getBoundingClientRect();
      box.style.left = `${Math.max(8, Math.min(left, window.innerWidth - bounds.width - 8))}px`;
      box.style.top = `${Math.max(8, Math.min(top, window.innerHeight - bounds.height - 8))}px`;
    };
    function close(restore = false) {
      if (closed) return;
      closed = true;
      menuEvents.abort();
      submenu?.remove();
      menu.remove();
      if (restore && previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
    }
    closeMenu = () => close(true);
    const validate = () => input.validate();
    const action = (run: () => unknown) => () => {
      if (closed || busy) return;
      busy = true;
      try {
        validate();
        // Start clipboard writes in the original user gesture, not a later microtask.
        const result = run();
        close(true);
        void Promise.resolve(result).catch(showError);
      } catch (error) {
        close(true);
        showError(error);
      }
    };
    const buttons = (box: HTMLElement) =>
      Array.from(box.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const note = (text: string) => {
      const row = document.createElement("div");
      row.textContent = text;
      Object.assign(row.style, {
        padding: "6px 10px",
        opacity: "0.65",
        fontSize: "12px",
        overflowWrap: "anywhere",
      });
      return row;
    };
    function render(box: HTMLElement, items: MenuItem[]) {
      for (const item of items) {
        if (item.separator) {
          const line = document.createElement("div");
          line.setAttribute("role", "separator");
          Object.assign(line.style, {
            height: "1px",
            margin: "5px 6px",
            background: "color-mix(in srgb, currentColor 18%, transparent)",
          });
          box.append(line);
          continue;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.tabIndex = -1;
        button.disabled = item.disabled === true;
        button.setAttribute("role", "menuitem");
        if (item.children) {
          button.setAttribute("aria-haspopup", "menu");
          button.setAttribute("aria-expanded", "false");
        }
        Object.assign(button.style, {
          display: "flex",
          alignItems: "center",
          gap: "8px",
          width: "100%",
          padding: "5px 8px",
          border: "0",
          borderRadius: "5px",
          background: "transparent",
          color: "inherit",
          font: "inherit",
          textAlign: "left",
          cursor: "default",
          opacity: item.disabled ? "0.55" : "1",
        });
        if (item.image) {
          const icon = document.createElement("img");
          icon.src = item.image;
          icon.alt = "";
          Object.assign(icon.style, { width: "16px", height: "16px" });
          button.append(icon);
        }
        const label = document.createElement("span");
        label.textContent = item.label;
        button.title = item.label;
        Object.assign(label.style, {
          minWidth: "0",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        });
        button.append(label);
        if (item.children) {
          const arrow = document.createElement("span");
          arrow.textContent = "›";
          arrow.style.marginLeft = "auto";
          button.append(arrow);
        }
        let focusChildrenWhenLoaded = false;
        const closeSubmenu = () => {
          focusChildrenWhenLoaded = false;
          submenu?.remove();
          submenu = null;
          menu
            .querySelectorAll('[aria-expanded="true"]')
            .forEach((node) => node.setAttribute("aria-expanded", "false"));
        };
        let childrenRequest: Promise<MenuItem[]> | null = null;
        const expand = (moveFocus = false) => {
          if (!item.children) return;
          if (button.getAttribute("aria-expanded") === "true" && submenu) {
            if (moveFocus) focusChildrenWhenLoaded = true;
            return;
          }
          closeSubmenu();
          focusChildrenWhenLoaded = moveFocus;
          submenu = document.createElement("div");
          submenu.setAttribute("role", "menu");
          submenu.dataset.testid = "link-hub-apps-menu";
          Object.assign(submenu.style, style);
          render(submenu, item.children);
          document.body.append(submenu);
          const r = menu.getBoundingClientRect();
          const width = submenu.getBoundingClientRect().width;
          place(
            submenu,
            r.right + width + 10 > window.innerWidth ? r.left - width - 2 : r.right + 2,
            button.getBoundingClientRect().top - 5,
          );
          button.setAttribute("aria-expanded", "true");
          if (item.loadChildren) {
            const box = submenu;
            childrenRequest ??= item.loadChildren();
            void childrenRequest
              .then((children) => {
                if (closed || submenu !== box) return;
                const hadFocus = box.contains(document.activeElement);
                item.children = children;
                box.replaceChildren();
                render(box, children);
                const bounds = menu.getBoundingClientRect();
                const width = box.getBoundingClientRect().width;
                place(
                  box,
                  bounds.right + width + 10 > innerWidth
                    ? bounds.left - width - 2
                    : bounds.right + 2,
                  button.getBoundingClientRect().top - 5,
                );
                if (hadFocus || (focusChildrenWhenLoaded && document.activeElement === button)) {
                  buttons(box)[0]?.focus({ preventScroll: true });
                }
                focusChildrenWhenLoaded = false;
              })
              .catch((error: unknown) => {
                if (closed || submenu !== box) return;
                box.replaceChildren();
                render(box, [
                  {
                    label: `${t("appsFailed")}${error instanceof Error ? `：${error.message}` : ""}`,
                    disabled: true,
                  },
                ]);
                console.error("[link-hub] Application discovery failed", error);
              });
          }
        };
        button.addEventListener("focus", () => {
          button.style.background = "Highlight";
          button.style.color = "HighlightText";
        });
        button.addEventListener("blur", () => {
          button.style.background = "transparent";
          button.style.color = "inherit";
        });
        const hover = () => {
          if (document.activeElement !== button) button.focus({ preventScroll: true });
          if (box === menu || box.parentElement === menu) {
            if (item.children) expand();
            else closeSubmenu();
          }
        };
        button.addEventListener("pointerenter", hover);
        button.addEventListener("pointermove", hover);
        button.addEventListener("click", (e) => {
          e.stopPropagation();
          if (item.children) {
            expand(true);
            buttons(submenu!)[0]?.focus({ preventScroll: true });
          } else action(item.run!)();
        });
        button.addEventListener("keydown", (e) => {
          if (e.key === "ArrowRight" && item.children) {
            e.preventDefault();
            e.stopPropagation();
            expand(true);
            buttons(submenu!)[0]?.focus({ preventScroll: true });
          }
        });
        box.append(button);
      }
    }
    const fileCall = async (
      path: string,
      action: RpcInput<typeof fileLinkRpc>["action"],
      appId?: string,
    ): Promise<FileResult> => {
      validate();
      const result = await options.fileAction!({ path, action, ...(appId ? { appId } : {}) });
      if (!result.ok)
        throw Object.assign(new Error(result.message ?? result.reason), {
          path: result.path,
          reason: result.reason,
        });
      return result;
    };
    const apps = (path: string, list: readonly App[], compatible: boolean): MenuItem[] => {
      const items: MenuItem[] = list
        .filter(
          (app) => app.enabled && app.command && (compatible || app.preset !== "file-manager"),
        )
        .map((app) => ({
          label: app.name,
          image: app.image ?? lucideImage(app.icon, theme.foreground),
          run: () => fileCall(path, "app", app.id),
        }));
      if (options.openSettings) {
        if (items.length) items.push({ label: "", separator: true });
        items.push({ label: t("edit"), run: options.openSettings });
      }
      return items.length
        ? items
        : compatible
          ? [{ label: t("noApps"), disabled: true }]
          : [];
    };
    input.build({
      menu,
      render,
      note,
      buttons,
      place,
      action,
      validate,
      fileCall,
      apps,
      icon: (name) => lucideImage(name, theme.foreground),
      isClosed: () => closed,
      anchor: { x: input.x, y: input.y },
    });
    document.body.append(menu);
    place(menu, input.x, input.y);
    buttons(menu)[0]?.focus();
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!menu.contains(e.target as Node) && !submenu?.contains(e.target as Node)) close();
      },
      { capture: true, signal: menuEvents.signal },
    );
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          e.stopImmediatePropagation();
          close(true);
          return;
        }
        const box = submenu?.contains(document.activeElement) ? submenu : menu;
        const items = buttons(box);
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          items[
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? items.length - 1
                : (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
          ]?.focus();
        } else if (e.key === "ArrowLeft" && box === submenu) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const opener = menu.querySelector<HTMLButtonElement>('[aria-expanded="true"]');
          submenu?.remove();
          submenu = null;
          opener?.setAttribute("aria-expanded", "false");
          opener?.focus();
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopImmediatePropagation();
          items[index]?.click();
        }
      },
      { capture: true, signal: menuEvents.signal },
    );
    window.addEventListener("resize", () => close(true), { signal: menuEvents.signal });
    window.addEventListener("blur", () => close(), { signal: menuEvents.signal });
    document.addEventListener(
      "scroll",
      (e) => {
        if (!menu.contains(e.target as Node) && !submenu?.contains(e.target as Node)) close();
      },
      { capture: true, signal: menuEvents.signal },
    );
  }

  function chatSurface(target: MenuTarget, context: SourceContext): MenuSurface<ChatLink> {
    return {
      serverId: context.serverId,
      workspaceId: context.workspaceId,
      classify: (link) => host!.classify(link, context),
      prepare: (link) => host!.prepare(link, location.pathname),
      openInPaseo: (anchor, link, path) => openInPaseo(anchor, link, path),
      assertCurrent(fresh, capturedImageSource) {
        assertCurrent(target.link ?? target.imageLink!, context);
        const current = menuTarget(target.element);
        if (
          !current ||
          current.anchor !== target.anchor ||
          current.image !== target.image ||
          current.link?.url !== target.link?.url ||
          current.link?.text !== target.link?.text ||
          current.link?.unwrap !== target.link?.unwrap ||
          (current.imageLink?.url ?? null) !== capturedImageSource
        )
          throw new Error(t("changed"));
      },
    };
  }

  function addSections<L extends MenuLink>(
    add: (link: L, anchor: HTMLElement | null, isImage: boolean, title?: string) => void,
    target: SurfaceTarget<L>,
  ) {
    if (target.imageLink && target.link?.url === target.imageLink.url) {
      add(target.imageLink, target.anchor, true);
    } else {
      if (target.imageLink)
        add(target.imageLink, null, true, target.link ? t("image") : undefined);
      if (target.link)
        add(target.link, target.anchor, false, target.imageLink ? t("link") : undefined);
    }
  }

  function showMenu(event: MouseEvent | KeyboardEvent, target: MenuTarget, context: SourceContext) {
    showSurfaceMenu(event, target, chatSurface(target, context));
  }

  function showSurfaceMenu<L extends MenuLink>(
    event: MouseEvent | KeyboardEvent,
    target: SurfaceTarget<L>,
    surface: MenuSurface<L>,
  ) {
    const rect = target.element.getBoundingClientRect();
    const keyboard = !(event instanceof MouseEvent) || (event.clientX === 0 && event.clientY === 0);
    const capturedImageSource = target.image ? imageSource(target.image) : null;
    openMenu({
      element: target.element,
      x: keyboard ? rect.left : event.clientX,
      y: keyboard ? rect.bottom : event.clientY,
      validate() {
        surface.assertCurrent(target, capturedImageSource);
      },
      build(session) {
        function addSection(
          link: L,
          anchor: HTMLElement | null,
          isImage: boolean,
          title?: string,
        ) {
          const container = document.createElement("div");
          if (title) session.menu.append(session.note(title));
          session.menu.append(container);
          const targetKind =
            hrefKind(link.url, location.href) === "passive"
              ? { kind: "passive" as const }
              : surface.classify(link);
          const copies: MenuItem[] = [
            {
              label: t(
                isImage
                  ? "copyImageAddress"
                  : targetKind.kind === "web"
                    ? "copyWebAddress"
                    : "copyAddress",
              ),
              run: () => navigator.clipboard.writeText(link.url),
            },
          ];
          const pixels =
            isImage &&
            target.image &&
            target.image.naturalWidth > 0 &&
            target.image.naturalHeight > 0 &&
            typeof ClipboardItem !== "undefined" &&
            navigator.clipboard?.write;
          const imageCopy: MenuItem | null = pixels
            ? {
                label: t("copyImage"),
                run: () =>
                  navigator.clipboard.write([
                    new ClipboardItem({ "image/png": imageToPng(target.image!) }),
                  ]),
              }
            : null;
          if (imageCopy) copies.unshift(imageCopy);
          if (targetKind.kind === "web") {
            session.render(container, [
              ...(host!.canBrowse === false
                ? []
                : [
                    {
                      label: t("inApp"),
                      run: () => {
                        // A web image and its enclosing anchor are distinct browser targets.
                        const intent = surface.prepare(link);
                        if (!intent) throw new Error(t("changed"));
                        host!.open(intent);
                      },
                    },
                  ]),
              { label: t("external"), run: () => options.openExternal(targetKind.url) },
              ...copies,
            ]);
          } else if (targetKind.kind === "file") {
            let path = targetKind.path;
            const needsHome = path === "~" || path.startsWith("~/");
            const copyPath: MenuItem = {
              label: t(isImage ? "copyImagePath" : "copyUnknownPath"),
              disabled: needsHome,
              run: () => navigator.clipboard.writeText(path),
            };
            // A file's address is its path; do not offer the original href as a second copy action.
            const tail: MenuItem[] = [copyPath, ...(imageCopy ? [imageCopy] : [])];
            if (!options.fileAction) {
              session.render(container, tail);
              return;
            }
            container.append(session.note(t("loading")));
            session.render(container, tail);
            void session
              .fileCall(path, "resolve")
              .then((result) => {
                if (session.isClosed()) return;
                session.validate();
                path = result.path;
                copyPath.disabled = false;
                copyPath.label = t(
                  result.isDirectory ? "copyDirectoryPath" : isImage ? "copyImagePath" : "copyPath",
                );
                const html = !result.isDirectory && /\.html?$/i.test(path);
                const htmlBrowser = html && isMacHost && Boolean(options.openHtml);
                const revealLabel = t(isMacHost ? "reveal" : "revealFolder");
                const focused = container.contains(document.activeElement);
                if (result.isDirectory) {
                  // A folder has no document to open or apps to choose: file manager first, then copies.
                  const items: MenuItem[] = [
                    {
                      label: t(isMacHost ? "openInFinder" : "openFolder"),
                      run: () => session.fileCall(path, "open"),
                    },
                    { label: "", separator: true },
                    ...(isMacHost
                      ? [{ label: t("copyDirectory"), run: () => session.fileCall(path, "copy-file") }]
                      : []),
                    copyPath,
                  ];
                  container.replaceChildren();
                  session.render(container, items);
                  session.place(session.menu, session.anchor.x, session.anchor.y);
                  if (focused) session.buttons(container)[0]?.focus();
                  return;
                }
                const appItems = options.compatibleApps
                  ? [{ label: t("loadingApps"), disabled: true }]
                  : session.apps(path, options.apps?.() ?? [], false);
                const loadApps = options.compatibleApps
                  ? async () => {
                      session.validate();
                      const apps = await options.compatibleApps!(path);
                      session.validate();
                      return session.apps(path, apps, true);
                    }
                  : undefined;
                const items: MenuItem[] = [
                  ...(!result.isDirectory && anchor
                    ? [
                        {
                          label: t(html ? "htmlInApp" : "fileInApp"),
                          run: () => surface.openInPaseo(anchor, link, path),
                        },
                      ]
                    : []),
                  ...(htmlBrowser
                    ? [
                        {
                          label: t("browser"),
                          run: () =>
                            options.openHtml!({
                              serverId: surface.serverId,
                              workspaceId: surface.workspaceId,
                              path,
                            }),
                        },
                      ]
                    : []),
                  ...(!htmlBrowser ? [{ label: t("open"), run: () => session.fileCall(path, "open") }] : []),
                  ...(appItems.length
                    ? [{ label: t("openWith"), children: appItems, loadChildren: loadApps }]
                    : []),
                  { label: "", separator: true },
                  ...(isMacHost
                    ? [
                        {
                          label: t(
                            result.isDirectory
                              ? "copyDirectory"
                              : isImage
                                ? "copyImageFile"
                                : "copyFile",
                          ),
                          run: () => session.fileCall(path, "copy-file"),
                        },
                      ]
                    : []),
                  ...tail,
                  { label: "", separator: true },
                  { label: revealLabel, run: () => session.fileCall(path, "reveal") },
                  ...(isMacHost
                    ? [
                        { label: t("airdrop"), run: () => session.fileCall(path, "airdrop") },
                        { label: t("share"), run: () => session.fileCall(path, "share") },
                      ]
                    : []),
                ];

                container.replaceChildren();
                session.render(container, items);
                session.place(session.menu, session.anchor.x, session.anchor.y);
                if (focused) session.buttons(container)[0]?.focus();
              })
              .catch((error: unknown) => {
                if (session.isClosed()) return;
                if (
                  error &&
                  typeof error === "object" &&
                  "path" in error &&
                  typeof error.path === "string"
                ) {
                  path = error.path;
                  copyPath.disabled = false;
                }
                const reason =
                  error && typeof error === "object" && "reason" in error ? error.reason : null;
                const text =
                  reason === "not-found"
                    ? `${t("missingFile")}${path}`
                    : error instanceof Error
                      ? error.message
                      : String(error);
                // Keep every file action visible; a failed stat must not replace the link's target.
                const html = /\.html?$/i.test(path);
                const htmlBrowser = html && isMacHost && Boolean(options.openHtml);
                const revealLabel = t(isMacHost ? "reveal" : "revealFolder");
                const separator: MenuItem = { label: "", separator: true };
                container.replaceChildren(session.note(text));
                session.render(container, [
                  ...(anchor
                    ? [
                        {
                          label: t(html ? "htmlInApp" : "fileInApp"),
                          run: () => surface.openInPaseo(anchor, link, path),
                        },
                      ]
                    : []),
                  ...(htmlBrowser
                    ? [{ label: t("browser"), disabled: true }]
                    : [{ label: t("open"), disabled: true }]),
                  { label: t("openWith"), disabled: true },
                  separator,
                  ...(isMacHost
                    ? [{ label: t(isImage ? "copyImageFile" : "copyFile"), disabled: true }]
                    : []),
                  copyPath,
                  ...(imageCopy ? [imageCopy] : []),
                  separator,
                  { label: revealLabel, disabled: true },
                  ...(isMacHost
                    ? [
                        { label: t("airdrop"), disabled: true },
                        { label: t("share"), disabled: true },
                      ]
                    : []),
                ]);
                session.place(session.menu, session.anchor.x, session.anchor.y);
                console.error("[link-hub] File resolution failed", error);
              });
          } else session.render(container, copies);
        }
        addSections(addSection, target);
      },
    });
  }

  function resolveImagePane(
    preview: HTMLElement,
  ): { context: DocumentContext; inFileWindow: boolean } | null {
    if (!visible(preview) || !ownId) return null;
    const pane = preview.closest(PANE);
    if (pane) {
      const paneId = pane.getAttribute("data-testid")?.slice("workspace-pane-".length);
      if (!paneId) return null;
      const context = host?.prepareDocument?.(paneId, location.pathname) ?? null;
      if (!context || context.serverId !== ownId) return null;
      return { context, inFileWindow: false };
    }
    if (preview.closest('[data-testid="file-window"]')) {
      const context = host?.prepareFileWindow?.(location.pathname, location.search) ?? null;
      if (!context || context.serverId !== ownId) return null;
      return { context, inFileWindow: true };
    }
    return null;
  }

  function openImagePaneMenu(
    anchor: Element,
    preview: HTMLElement,
    coords?: { x: number; y: number },
  ): boolean {
    if (!options.fileAction) return false;
    const resolved = resolveImagePane(preview);
    if (!resolved) return false;
    const { context, inFileWindow } = resolved;
    const openNew = (
      window as {
        paseoDesktop?: {
          window?: {
            openNew?: (input: {
              fileTarget: { serverId: string; workspaceId: string; path: string };
            }) => Promise<void>;
          };
        };
      }
    ).paseoDesktop?.window?.openNew;
    const canOpenNewWindow = !inFileWindow && typeof openNew === "function";
    const detail: FileMenuDetail = {
      serverId: context.serverId,
      workspaceId: context.workspaceId,
      path: context.documentPath,
      canOpenNewWindow,
      ...(canOpenNewWindow
        ? {
            openWindow: () =>
              openNew({
                fileTarget: {
                  serverId: context.serverId,
                  workspaceId: context.workspaceId,
                  path: context.documentPath,
                },
              }),
          }
        : {}),
      isCurrent: () => {
        const current = resolveImagePane(preview);
        return (
          current !== null &&
          current.context.serverId === context.serverId &&
          current.context.workspaceId === context.workspaceId &&
          current.context.documentPath === context.documentPath
        );
      },
    };
    const image = preview.querySelector<HTMLImageElement>("img");
    showFileMenu(anchor, detail, { ...coords, image, isImage: true });
    return true;
  }

  function showFileMenu(
    element: Element,
    detail: FileMenuDetail,
    menuOptions?: {
      x?: number;
      y?: number;
      image?: HTMLImageElement | null;
      isImage?: boolean;
    },
  ) {
    const rect = element.getBoundingClientRect();
    const isImage = menuOptions?.isImage === true;
    const image = menuOptions?.image ?? null;
    openMenu({
      element,
      x: menuOptions?.x ?? rect.right - 188,
      y: menuOptions?.y ?? rect.bottom + 2,
      validate() {
        if (!element.isConnected) throw new Error(t("changed"));
        if (!detail.isCurrent()) throw new Error(t("changed"));
      },
      build(session) {
        const container = document.createElement("div");
        session.menu.append(container);
        let path = detail.path;
        const copyPath: MenuItem = {
          label: t(isImage ? "copyImagePath" : "copyPath"),
          run: () => navigator.clipboard.writeText(path),
        };
        const pixels =
          isImage &&
          image &&
          image.naturalWidth > 0 &&
          image.naturalHeight > 0 &&
          typeof ClipboardItem !== "undefined" &&
          navigator.clipboard?.write;
        const imageCopy: MenuItem | null = pixels
          ? {
              label: t("copyImage"),
              run: () =>
                navigator.clipboard.write([new ClipboardItem({ "image/png": imageToPng(image) })]),
            }
          : null;
        container.append(session.note(t("loading")));
        session.render(container, [copyPath, ...(imageCopy ? [imageCopy] : [])]);
        const newWindow = detail.canOpenNewWindow ? detail.openWindow : undefined;
        void session
          .fileCall(path, "resolve")
          .then((result) => {
            if (session.isClosed()) return;
            session.validate();
            path = result.path;
            copyPath.label = t(
              result.isDirectory ? "copyDirectoryPath" : isImage ? "copyImagePath" : "copyPath",
            );
            const appItems = options.compatibleApps
              ? [{ label: t("loadingApps"), disabled: true }]
              : session.apps(path, options.apps?.() ?? [], true);
            const loadApps = options.compatibleApps
              ? async () => {
                  session.validate();
                  const apps = await options.compatibleApps!(path);
                  session.validate();
                  return session.apps(path, apps, true);
                }
              : undefined;
            const revealLabel = t(isMacHost ? "reveal" : "revealFolder");
            const items: MenuItem[] = [
              ...(result.isDirectory
                ? []
                : [{ label: t("open"), run: () => session.fileCall(path, "open") }]),
              { label: t("openWith"), children: appItems, loadChildren: loadApps },
              { label: "", separator: true },
              ...(isMacHost
                ? [
                    {
                      label: t(
                        result.isDirectory
                          ? "copyDirectory"
                          : isImage
                            ? "copyImageFile"
                            : "copyFile",
                      ),
                      run: () => session.fileCall(path, "copy-file"),
                    },
                  ]
                : []),
              copyPath,
              ...(imageCopy ? [imageCopy] : []),
              { label: "", separator: true },
              { label: revealLabel, run: () => session.fileCall(path, "reveal") },
              ...(isMacHost && !result.isDirectory
                ? [
                    { label: t("airdrop"), run: () => session.fileCall(path, "airdrop") },
                    { label: t("share"), run: () => session.fileCall(path, "share") },
                  ]
                : []),
              ...(newWindow
                ? [
                    { label: "", separator: true } as MenuItem,
                    {
                      label: t("openWindow"),
                      image: session.icon("PanelsTopLeft"),
                      run: () => newWindow(),
                    } as MenuItem,
                  ]
                : []),
            ];
            const focused = container.contains(document.activeElement);
            container.replaceChildren();
            session.render(container, items);
            session.place(session.menu, session.anchor.x, session.anchor.y);
            if (focused) session.buttons(container)[0]?.focus();
          })
          .catch((error: unknown) => {
            if (session.isClosed()) return;
            if (
              error &&
              typeof error === "object" &&
              "path" in error &&
              typeof error.path === "string"
            ) {
              path = error.path;
            }
            const reason =
              error && typeof error === "object" && "reason" in error ? error.reason : null;
            const text =
              reason === "not-found"
                ? `${t("missingFile")}${path}`
                : error instanceof Error
                  ? error.message
                  : String(error);
            const revealLabel = t(isMacHost ? "reveal" : "revealFolder");
            const separator: MenuItem = { label: "", separator: true };
            container.replaceChildren(session.note(text));
            session.render(container, [
              { label: t("open"), disabled: true },
              { label: t("openWith"), disabled: true },
              separator,
              ...(isMacHost
                ? [{ label: t(isImage ? "copyImageFile" : "copyFile"), disabled: true }]
                : []),
              copyPath,
              ...(imageCopy ? [imageCopy] : []),
              separator,
              { label: revealLabel, disabled: true },
              ...(isMacHost
                ? [
                    { label: t("airdrop"), disabled: true },
                    { label: t("share"), disabled: true },
                  ]
                : []),
              ...(newWindow
                ? [
                    { label: "", separator: true } as MenuItem,
                    {
                      label: t("openWindow"),
                      image: session.icon("PanelsTopLeft"),
                      disabled: true,
                    } as MenuItem,
                  ]
                : []),
            ]);
            session.place(session.menu, session.anchor.x, session.anchor.y);
            console.error("[link-hub] File pane resolution failed", error);
          });
      },
    });
  }

  function onFileMenu(event: Event) {
    if (!options.fileAction) return;
    const detail = fileMenuDetail.safeParse((event as CustomEvent<unknown>).detail);
    if (!detail.success) return;
    // Never open another host's file on this machine.
    if (detail.data.serverId !== ownId) return;
    const element = asElement(event.target);
    if (!element) return;
    try {
      showFileMenu(element, detail.data);
    } catch (error) {
      // Leave the press to the host so the document window still works.
      showError(error);
      return;
    }
    event.preventDefault();
  }
  function contextMenu(event: MouseEvent | KeyboardEvent) {
    const element = asElement(event.target);
    if (element?.closest('[data-testid="link-hub-menu"], [data-testid="link-hub-apps-menu"]')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const target = menuTarget(element);
    if (target) {
      const context = source(target.link ?? target.imageLink!);
      if (!context) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      showMenu(event, target, context);
      return;
    }
    const document = documentTarget(element);
    if (document) {
      event.preventDefault();
      event.stopImmediatePropagation();
      showDocumentMenu(event, document);
      return;
    }
    const imagePreview = element?.closest<HTMLElement>('[data-testid="image-file-preview"]');
    if (imagePreview && options.fileAction) {
      const keyboard =
        !(event instanceof MouseEvent) || (event.clientX === 0 && event.clientY === 0);
      const rect = imagePreview.getBoundingClientRect();
      const opened = openImagePaneMenu(imagePreview, imagePreview, {
        x: keyboard ? rect.left + 12 : event.clientX,
        y: keyboard ? rect.top + 12 : event.clientY,
      });
      if (opened) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) contextMenu(event);
  }
  function dispose() {
    lifetime.abort();
    closeMenu();
    removeToolbar();
    removeImageToolbar();
    removeGallery();
    clearAlert();
    host = null;
    if (ownId && owners?.get(ownId) === dispose) {
      owners.delete(ownId);
      if (!owners.size && Reflect.get(document, OWNERS) === owners)
        Reflect.deleteProperty(document, OWNERS);
    }
  }
  const discover =
    options.discover ??
    ((signal: AbortSignal) => discoverHostWithFallback(signal, options.loadWorkspaces));
  const platformPromise = options.hostPlatform
    ? options.hostPlatform().catch(() => "darwin")
    : Promise.resolve("darwin");
  void Promise.all([options.ownServerId(), discover(lifetime.signal), platformPromise])
    .then(([id, ready, daemonPlatform]) => {
      if (lifetime.signal.aborted) return;
      ownId = z.string().min(1).parse(id);
      isMacHost = daemonPlatform === "darwin";
      host = ready;
      if (ready.capabilityError) showError(new Error(ready.capabilityError));
      owners = (Reflect.get(document, OWNERS) as Map<string, () => void> | undefined) ?? new Map();
      owners.get(ownId)?.();
      // Old disposal may have removed the empty registry from the document.
      Reflect.set(document, OWNERS, owners);
      owners!.set(ownId, dispose);
      if (isMacHost && options.openHtml)
        removeToolbar = installHtmlToolbar({
          host: ready,
          owns: (intent) => intent.serverId === ownId,
          open: options.openHtml,
          showError,
          label: () => t("htmlToolbarTitle"),
        });
      if (options.fileAction)
        removeImageToolbar = installImageToolbar({
          resolve: (preview) => resolveImagePane(preview)?.context ?? null,
          label: () => t("openWithTrigger"),
          openMenu: (button, preview) => {
            openImagePaneMenu(button, preview);
          },
        });
      if (options.openAttachment)
        removeGallery = installAttachmentGallery({
          owns: (button) => {
            const link = chatLink(button, "attachment");
            return !!link && host?.source(link, location.pathname)?.serverId === ownId;
          },
          open: isMacHost ? options.openAttachment : undefined,
          showError,
          labels: () => ({
            prev: t("galleryPrev"),
            next: t("galleryNext"),
            openPreview: t("galleryOpenPreview"),
            openPreviewAria: t("galleryOpenPreviewAria"),
            imageNotLoaded: t("galleryImageNotLoaded"),
            imageFetchFailed: t("galleryImageFetchFailed"),
            imageTooLarge: t("galleryImageTooLarge"),
          }),
        });
      document.addEventListener("click", onClick, { capture: true, signal: lifetime.signal });
      document.addEventListener(fileMenuEvent, onFileMenu, {
        capture: true,
        signal: lifetime.signal,
      });
      document.addEventListener("contextmenu", contextMenu, {
        capture: true,
        signal: lifetime.signal,
      });
      document.addEventListener("keydown", onKeyDown, { capture: true, signal: lifetime.signal });
    })
    .catch((error: unknown) => {
      if (!lifetime.signal.aborted) showError(error);
    });
  return dispose;
}

async function discoverHostWithFallback(
  signal: AbortSignal,
  loadWorkspaces?: () => Promise<FallbackWorkspaceDirectory>,
): Promise<BrowserHost> {
  try {
    return await discoverHost(signal);
  } catch (error) {
    if (signal.aborted || !loadWorkspaces) throw error;
    console.warn("[link-hub] Paseo internal exports unavailable; using public API fallback", error);
    let snapshot: FallbackWorkspaceDirectory = { workspaces: new Map(), agents: new Map() };
    let refreshing: Promise<void> | null = null;
    const refresh = () => {
      if (refreshing || signal.aborted) return;
      refreshing = loadWorkspaces()
        .then((next) => {
          if (!signal.aborted) snapshot = next;
        })
        .catch(() => {})
        .finally(() => {
          refreshing = null;
        });
    };
    try {
      snapshot = await loadWorkspaces();
    } catch {
      // Keep empty cache and retry lazily on next lookup.
    }
    const isMacClient =
      typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
    return createFallbackHost({
      isMacClient,
      lookupWorkspace({ workspaceId, agentId }) {
        const resolvedWorkspaceId =
          workspaceId ?? (agentId ? snapshot.agents.get(agentId) : undefined);
        if (resolvedWorkspaceId) {
          const workspaceDirectory = snapshot.workspaces.get(resolvedWorkspaceId);
          if (workspaceDirectory) return { workspaceId: resolvedWorkspaceId, workspaceDirectory };
        }
        refresh();
        return null;
      },
    });
  }
}

async function discoverHost(signal: AbortSignal): Promise<BrowserHost> {
  const runtime = z.object({ __r: callable }).parse(globalThis);
  const base = new URL(location.href);
  const urls = new Set(
    Array.from(document.scripts).flatMap((script) => {
      if (!script.src) return [];
      const url = new URL(script.src, base);
      return url.protocol === base.protocol && url.host === base.host ? [url.href] : [];
    }),
  );
  for (const url of urls) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`Paseo bundle returned ${response.status}`);
    const source = await response.text();
    if (signal.aborted) throw new Error("Plugin stopped");
    if (!source.includes("classifyForResolution")) continue;
    return createHost((id) => runtime.__r(id), resolveContextModuleIds(source));
  }
  throw new Error("Paseo browser exports unavailable");
}

const LUCIDE: Record<string, string> = {
  GitFork:
    '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>',
  Github:
    '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  Code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  MousePointer2:
    '<path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z"/>',
  SquareTerminal:
    '<path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>',
  AppWindow:
    '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 4v4"/><path d="M2 8h20"/><path d="M6 4v4"/>',
  PanelsTopLeft:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/>',
  Settings2:
    '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
};

function lucideImage(name: string, color: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-opacity="0.7" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LUCIDE[name] ?? LUCIDE.AppWindow}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function isTransparent(color: string): boolean {
  return color === "transparent" || /rgba\(.*,\s*0\)$/.test(color);
}

function luminance(color: string): number | null {
  const channels = color
    .match(/[\d.]+/g)
    ?.slice(0, 3)
    .map(Number);
  if (!channels || channels.length < 3) {
    return null;
  }
  const [r, g, b] = channels.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) {
    return 21;
  }
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function themeFrom(anchor: Element) {
  // Link :active/:visited colors and linked-image colors are not body text colors.
  const text = (anchor.closest("a") ?? anchor).parentElement ?? anchor;
  const textStyle = window.getComputedStyle(text);
  let background = "Canvas";
  for (
    let node: Element | null = anchor.closest(MESSAGE) ?? text;
    node;
    node = node.parentElement
  ) {
    const color = window.getComputedStyle(node).backgroundColor;
    if (!isTransparent(color)) {
      background = color;
      break;
    }
  }
  // An image has no text color of its own, so its inherited color can be unreadable.
  let foreground = textStyle.color;
  if (contrast(foreground, background) < 4.5) {
    foreground = (luminance(background) ?? 0) < 0.5 ? "rgb(236, 236, 236)" : "rgb(28, 28, 28)";
  }
  return { foreground, background, fontFamily: textStyle.fontFamily };
}
