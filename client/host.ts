import { z } from "zod";
import { hrefKind, parseRouteContext, resolveLocalFileTarget } from "../shared/targets";

const callable = z.custom<(...args: unknown[]) => unknown>((value) => typeof value === "function");
const nonempty = z.string().min(1);
const serverId = nonempty.brand<"ServerId">();
const workspaceKey = nonempty.brand<"WorkspaceKey">();
const paneId = nonempty.brand<"PaneId">();
const agentId = nonempty.brand<"AgentId">();
const intentSchema = z.object({ url: nonempty, serverId, workspaceKey, paneId, agentId });
export type ChatBrowserIntent = z.infer<typeof intentSchema>;
/** An authored link or image source; a document has no chat identity. */
export interface MenuLink {
  url: string;
  text: string;
  unwrap: boolean;
}
export interface ChatLink extends MenuLink {
  paneId: string;
  agentId: string;
}
export interface SourceContext {
  serverId: string;
  workspaceId: string;
  workspaceKey: string;
  workspaceRoot: string;
  paneId: string;
  agentId: string;
  tabId: string;
}
export type LinkTarget =
  | { kind: "web"; url: string }
  | { kind: "file"; path: string }
  | { kind: "passive" | "blocked" };
export interface BrowserHost {
  source(link: ChatLink, pathname: string): SourceContext | null;
  classify(link: ChatLink, source: SourceContext): LinkTarget;
  modifierKey: "meta" | "ctrl";
  canBrowse?: boolean;
  capabilityError?: string;
  prepare(link: ChatLink, pathname: string): ChatBrowserIntent | null;
  open(intent: ChatBrowserIntent): void;
  openFile?(link: ChatLink, pathname: string, path: string): void;
  prepareHtml?(link: ChatLink, pathname: string): HtmlIntent | null;
  prepareHtmlFile?(paneId: string, pathname: string): HtmlIntent | null;
  prepareDocument?(paneId: string, pathname: string): DocumentContext | null;
  prepareFileWindow?(pathname: string, search: string): DocumentContext | null;
  classifyDocument?(link: DocumentLink, context: DocumentContext): LinkTarget;
}
export interface HtmlIntent {
  serverId: string;
  workspaceId: string;
  path: string;
}
/** A file preview pane, used as the base for links authored inside that document. */
export interface DocumentContext {
  serverId: string;
  workspaceId: string;
  workspaceKey: string;
  workspaceRoot: string;
  paneId: string;
  documentPath: string;
  documentDirectory: string;
}
/** An authored link or image source; no chat identity is implied. */
export type DocumentLink = MenuLink;
export class BrowserOpenError extends Error {
  constructor(
    readonly browserId: string | null,
    options: ErrorOptions,
  ) {
    super("Workspace browser opening was not confirmed", options);
  }
}
const store = z.preprocess(
  (value) => {
    if ((typeof value === "object" && value !== null) || typeof value === "function") {
      return { getState: Reflect.get(value, "getState"), persist: Reflect.get(value, "persist") };
    }
    return value;
  },
  z.object({ getState: callable, persist: z.unknown().optional() }),
);
const sessionState = z.object({ sessions: z.record(z.string(), z.unknown()) });
const session = z.object({ workspaces: z.map(z.string(), z.unknown()) });
const workspace = z.object({ id: nonempty, workspaceDirectory: nonempty });
const route = z.object({ serverId, workspaceId: nonempty });
const layoutState = z.object({ layoutByWorkspace: z.record(z.string(), z.unknown()) });
const layout = z.object({ root: z.unknown() });
const target = z.union([
  z.object({ kind: z.literal("agent"), agentId }),
  z.object({ kind: z.literal("browser"), browserId: nonempty }),
  z.object({ kind: z.literal("file"), path: nonempty }),
  z.object({ kind: z.string() }),
]);
const pane = z.object({
  id: paneId,
  hidden: z.boolean().optional(),
  focusedTabId: nonempty.nullable(),
  tabs: z.array(z.object({ tabId: nonempty, target })),
});
const browser = z.object({ browserId: nonempty, url: nonempty });
const fileResolution = z.object({
  kind: z.literal("resolved"),
  value: z.object({ kind: z.literal("file"), target: z.object({ path: nonempty }) }),
});
const external = z.object({
  kind: z.literal("resolved"),
  value: z.object({ kind: z.literal("external"), url: nonempty }),
});

/** The markdown preview resolves authored links from the document's own directory. */
function parentDirectory(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  if (index < 0) return ".";
  return index === 0 ? "/" : normalized.slice(0, index);
}

export const signatures = {
  browser: ["createWorkspaceBrowser", "getBrowserRecord", "useBrowserStore"],
  navigation: ["navigateToWorkspace", "useActiveWorkspaceSelection", "getLastWorkspaceSelection"],
  identity: ["normalizeWorkspaceOpaqueId", "resolveWorkspaceMapKeyByIdentity"],
  route: [
    "parseHostWorkspaceRouteFromPathname",
    "decodeWorkspaceIdFromPathSegment",
    "buildHostWorkspaceRoute",
  ],
  keys: ["buildWorkspaceTabPersistenceKey"],
  layout: ["useWorkspaceLayoutStore", "findPaneById", "collectAllTabs"],
  sessions: ["useSessionStore", "normalizeWorkspaceDescriptor"],
  files: ["classifyForResolution", "getAssistantFileLinkToken"],
  platform: ["getIsElectron", "getIsElectronMac"],
} satisfies Record<string, string[]>;
export type ModuleIds = Record<keyof typeof signatures, number>;
export type HostModuleIds = Omit<ModuleIds, "browser" | "navigation"> &
  Partial<Pick<ModuleIds, "browser" | "navigation">>;
const idsSchema = z.object(
  Object.fromEntries(Object.keys(signatures).map((key) => [key, z.number().int().nonnegative()])),
);

function findModules(source: string, optionalBrowser: boolean): HostModuleIds {
  const chunks = source.split(/(?=__d\(function\()/);
  const entries = Object.entries(signatures).flatMap(([name, names]) => {
    const matches = chunks.flatMap((chunk) => {
      if (
        !chunk.startsWith("__d(function(") ||
        !names.every((entry) =>
          new RegExp(`(?:Object\\.defineProperty\\([^,]+,["']${entry}["']|\\.${entry}\\s*=)`).test(
            chunk,
          ),
        )
      )
        return [];
      const match = chunk.match(/\},(\d+),\[[\d,]*\]\);/);
      return match ? [Number(match[1])] : [];
    });
    if (matches.length !== 1) {
      if (optionalBrowser && ["browser", "navigation"].includes(name)) return [];
      throw new Error(`Ambiguous Paseo exports: ${name}`);
    }
    return [[name, matches[0]]];
  });
  return Object.fromEntries(entries) as HostModuleIds;
}
export function resolveModuleIds(source: string): ModuleIds {
  return idsSchema.parse(findModules(source, false)) as ModuleIds;
}
export function resolveContextModuleIds(source: string): HostModuleIds {
  return findModules(source, true);
}

export interface FallbackWorkspaceRecord {
  workspaceId: string;
  workspaceDirectory: string;
}

export interface FallbackHostOptions {
  /** Resolves a workspace directory from a workspaceId or agentId using public Paseo API snapshots. */
  lookupWorkspace(route: { workspaceId?: string; agentId?: string }): FallbackWorkspaceRecord | null;
  isMacClient: boolean;
}

/**
 * Pure public-API + DOM host adapter used when Paseo's private frontend modules change or are absent.
 * Keeps chat file/directory/web/image right-click menus and local HTML external opening working
 * without blocking plugin startup or requiring a Paseo version upper bound.
 */
export function createFallbackHost(options: FallbackHostOptions): BrowserHost {
  const resolveSource = (link: ChatLink, pathname: string): SourceContext | null => {
    const route = parseRouteContext(pathname);
    if (!route.serverId) return null;
    const record = options.lookupWorkspace({
      workspaceId: route.workspaceId,
      agentId: route.agentId ?? link.agentId,
    });
    if (!record) return null;
    return {
      serverId: route.serverId,
      workspaceId: record.workspaceId,
      workspaceKey: record.workspaceId,
      workspaceRoot: record.workspaceDirectory,
      paneId: link.paneId,
      agentId: link.agentId,
      tabId: `agent_${link.agentId}`,
    };
  };
  return {
    canBrowse: false,
    modifierKey: options.isMacClient ? "meta" : "ctrl",
    source: resolveSource,
    classify(link, source) {
      const policy = hrefKind(link.url);
      if (policy === "web" && !link.unwrap) return { kind: "web", url: link.url };
      if (policy !== "local" && policy !== "web") return { kind: policy };
      const resolved = resolveLocalFileTarget(link.url, source.workspaceRoot);
      if (resolved) return { kind: "file", path: resolved };
      if (policy === "web") return { kind: "web", url: link.url };
      return { kind: "passive" };
    },
    prepare: () => null,
    prepareHtml(link, pathname) {
      const context = resolveSource(link, pathname);
      if (!context) return null;
      const resolved = resolveLocalFileTarget(link.url, context.workspaceRoot);
      if (!resolved || !/\.html?$/i.test(resolved)) return null;
      return {
        serverId: context.serverId,
        workspaceId: context.workspaceId,
        path: resolved,
      };
    },
    open() {
      throw new BrowserOpenError(null, {
        cause: new Error("In-app browser placement requires Paseo internal browser exports."),
      });
    },
  };
}

export function createHost(
  requireModule: (id: number) => unknown,
  ids: HostModuleIds,
): BrowserHost {
  let browsers: {
    createWorkspaceBrowser: (...args: unknown[]) => unknown;
    getBrowserRecord: (...args: unknown[]) => unknown;
  } | null = null;
  let navigation: { navigateToWorkspace: (...args: unknown[]) => unknown } | null = null;
  let capabilityError: string | undefined;
  try {
    if (ids.browser === undefined || ids.navigation === undefined)
      throw new Error(
        "Paseo browser navigation exports unavailable; file actions remain available.",
      );
    browsers = z
      .object({ createWorkspaceBrowser: callable, getBrowserRecord: callable })
      .parse(requireModule(ids.browser));
    navigation = z.object({ navigateToWorkspace: callable }).parse(requireModule(ids.navigation));
  } catch (error) {
    browsers = null;
    navigation = null;
    capabilityError = error instanceof Error ? error.message : String(error);
    console.error("[link-hub] Browser navigation unavailable", error);
  }
  const identity = z
    .object({ resolveWorkspaceMapKeyByIdentity: callable })
    .parse(requireModule(ids.identity));
  const routes = z
    .object({ parseHostWorkspaceRouteFromPathname: callable })
    .parse(requireModule(ids.route));
  const keys = z
    .object({ buildWorkspaceTabPersistenceKey: callable })
    .parse(requireModule(ids.keys));
  const layouts = z
    .object({ useWorkspaceLayoutStore: store, findPaneById: callable })
    .parse(requireModule(ids.layout));
  const persistence = z
    .object({ hasHydrated: callable })
    .parse(layouts.useWorkspaceLayoutStore.persist);
  const sessions = z.object({ useSessionStore: store }).parse(requireModule(ids.sessions));
  const files = z.object({ classifyForResolution: callable }).parse(requireModule(ids.files));
  const platform = z
    .object({ getIsElectron: callable, getIsElectronMac: callable })
    .parse(requireModule(ids.platform));
  if (platform.getIsElectron() !== true) throw new Error("Desktop browser is unavailable");
  sessionState.parse(sessions.useSessionStore.getState());
  layoutState.parse(layouts.useWorkspaceLayoutStore.getState());
  function readPane(server: string, key: string, id: string) {
    const persistenceKey = nonempty.parse(
      keys.buildWorkspaceTabPersistenceKey({ serverId: server, workspaceId: key }),
    );
    const current = layout.parse(
      layoutState.parse(layouts.useWorkspaceLayoutStore.getState()).layoutByWorkspace[
        persistenceKey
      ],
    );
    const selected = pane.parse(layouts.findPaneById(current.root, id));
    if (selected.id !== id || selected.hidden) throw new Error("Source pane unavailable");
    return selected;
  }
  function readWorkspace(pathname: string) {
    if (platform.getIsElectron() !== true || persistence.hasHydrated() !== true) return null;
    const current = route.parse(routes.parseHostWorkspaceRouteFromPathname(pathname));
    const directory = session.parse(
      sessionState.parse(sessions.useSessionStore.getState()).sessions[current.serverId],
    );
    const key = workspaceKey.parse(
      identity.resolveWorkspaceMapKeyByIdentity({
        workspaces: directory.workspaces,
        workspaceId: current.workspaceId,
      }),
    );
    const workspaceRecord = workspace.parse(directory.workspaces.get(key));
    return { current, key, workspaceRecord };
  }
  function readContext(link: ChatLink, pathname: string) {
    const context = readWorkspace(pathname);
    if (!context) return null;
    const selected = readPane(context.current.serverId, context.key, link.paneId);
    const active = selected.tabs.find((tab) => tab.tabId === selected.focusedTabId)?.target;
    if (active?.kind !== "agent" || !("agentId" in active) || active.agentId !== link.agentId)
      return null;
    return context;
  }
  return {
    canBrowse: browsers !== null && navigation !== null,
    capabilityError,
    source(link, pathname) {
      try {
        const context = readContext(link, pathname);
        if (!context) return null;
        const selected = readPane(context.current.serverId, context.key, link.paneId);
        return {
          serverId: context.current.serverId,
          workspaceId: context.workspaceRecord.id,
          workspaceKey: context.key,
          workspaceRoot: context.workspaceRecord.workspaceDirectory,
          paneId: link.paneId,
          agentId: link.agentId,
          tabId: nonempty.parse(selected.focusedTabId),
        };
      } catch {
        return null;
      }
    },
    classify(link, source) {
      const policy = hrefKind(link.url);
      if (policy === "web" && !link.unwrap) return { kind: "web", url: link.url };
      if (policy !== "local" && policy !== "web") return { kind: policy };
      const classified = files.classifyForResolution(
        { href: link.url, text: link.text, ...(link.unwrap ? { markup: "linkify" } : {}) },
        { workspaceRoot: source.workspaceRoot },
      );
      const result = z
        .object({
          kind: z.literal("resolved"),
          value: z.object({
            kind: z.literal("file"),
            target: z.object({ path: nonempty }),
          }),
        })
        .safeParse(classified);
      if (result.success) return { kind: "file", path: result.data.value.target.path };
      if (policy === "web" && external.safeParse(classified).success)
        return { kind: "web", url: link.url };
      return { kind: "passive" };
    },
    modifierKey: platform.getIsElectronMac() === true ? "meta" : "ctrl",
    prepareHtmlFile(paneId, pathname) {
      try {
        const context = readWorkspace(pathname);
        if (!context) return null;
        const selected = readPane(context.current.serverId, context.key, paneId);
        const active = selected.tabs.find((tab) => tab.tabId === selected.focusedTabId)?.target;
        if (active?.kind !== "file" || !("path" in active)) return null;
        const result = z
          .object({
            kind: z.literal("resolved"),
            value: z.object({ kind: z.literal("file"), target: z.object({ path: nonempty }) }),
          })
          .safeParse(
            files.classifyForResolution(
              { href: active.path.split("/").map(encodeURIComponent).join("/") },
              { workspaceRoot: context.workspaceRecord.workspaceDirectory },
            ),
          );
        if (!result.success || !/\.html?$/i.test(result.data.value.target.path)) return null;
        return {
          serverId: context.current.serverId,
          workspaceId: context.workspaceRecord.id,
          path: result.data.value.target.path,
        };
      } catch {
        return null;
      }
    },
    prepare(link, pathname) {
      if (!browsers || !navigation) return null;
      try {
        const context = readContext(link, pathname);
        if (!context) return null;
        const { current, key, workspaceRecord } = context;
        if (hrefKind(link.url) !== "web") return null;
        const classification = external.safeParse(
          files.classifyForResolution(
            { href: link.url, text: link.text, ...(link.unwrap ? { markup: "linkify" } : {}) },
            { workspaceRoot: workspaceRecord.workspaceDirectory },
          ),
        );
        if (
          !classification.success ||
          new URL(classification.data.value.url).href !== new URL(link.url).href
        )
          return null;
        return intentSchema.parse({
          url: link.url,
          serverId: current.serverId,
          workspaceKey: key,
          paneId: link.paneId,
          agentId: link.agentId,
        });
      } catch {
        return null;
      }
    },
    prepareDocument(paneId, pathname) {
      try {
        const context = readWorkspace(pathname);
        if (!context) return null;
        const selected = readPane(context.current.serverId, context.key, paneId);
        const active = selected.tabs.find((tab) => tab.tabId === selected.focusedTabId)?.target;
        if (active?.kind !== "file" || !("path" in active)) return null;
        const result = fileResolution.safeParse(
          files.classifyForResolution(
            { href: active.path.split("/").map(encodeURIComponent).join("/") },
            { workspaceRoot: context.workspaceRecord.workspaceDirectory },
          ),
        );
        if (!result.success) return null;
        const documentPath = result.data.value.target.path;
        return {
          serverId: context.current.serverId,
          workspaceId: context.workspaceRecord.id,
          workspaceKey: context.key,
          workspaceRoot: context.workspaceRecord.workspaceDirectory,
          paneId,
          documentPath,
          documentDirectory: parentDirectory(documentPath),
        };
      } catch {
        return null;
      }
    },
    prepareFileWindow(pathname, search) {
      try {
        if (platform.getIsElectron() !== true || pathname !== "/file-window") return null;
        const params = new URLSearchParams(search);
        const sid = nonempty.parse(params.get("serverId"));
        const wid = nonempty.parse(params.get("workspaceId"));
        const filePath = nonempty.parse(params.get("path"));
        const directory = session.parse(
          sessionState.parse(sessions.useSessionStore.getState()).sessions[sid],
        );
        const key = workspaceKey.parse(
          identity.resolveWorkspaceMapKeyByIdentity({
            workspaces: directory.workspaces,
            workspaceId: wid,
          }),
        );
        const workspaceRecord = workspace.parse(directory.workspaces.get(key));
        const result = fileResolution.safeParse(
          files.classifyForResolution(
            { href: filePath.split("/").map(encodeURIComponent).join("/") },
            { workspaceRoot: workspaceRecord.workspaceDirectory },
          ),
        );
        if (!result.success) return null;
        const documentPath = result.data.value.target.path;
        return {
          serverId: sid,
          workspaceId: workspaceRecord.id,
          workspaceKey: key,
          workspaceRoot: workspaceRecord.workspaceDirectory,
          paneId: "file-window",
          documentPath,
          documentDirectory: parentDirectory(documentPath),
        };
      } catch {
        return null;
      }
    },
    classifyDocument(link, context) {
      const policy = hrefKind(link.url);
      if (policy === "web") return link.unwrap ? { kind: "web", url: link.url } : { kind: "passive" };
      if (policy !== "local") return { kind: policy };
      const classified = files.classifyForResolution(
        {
          href: link.url,
          ...(link.text ? { text: link.text } : {}),
          ...(link.unwrap ? { markup: "linkify" } : {}),
        },
        { workspaceRoot: context.workspaceRoot, relativePathBase: context.documentDirectory },
      );
      const result = fileResolution.safeParse(classified);
      return result.success ? { kind: "file", path: result.data.value.target.path } : { kind: "passive" };
    },
    prepareHtml(link, pathname) {
      try {
        const context = readContext(link, pathname);
        if (!context) return null;
        const policy = hrefKind(link.url);
        if (policy !== "local" && !(policy === "web" && link.unwrap)) return null;
        const result = fileResolution.safeParse(
          files.classifyForResolution(
            { href: link.url, text: link.text, ...(link.unwrap ? { markup: "linkify" } : {}) },
            { workspaceRoot: context.workspaceRecord.workspaceDirectory },
          ),
        );
        if (!result.success || !/\.html?$/i.test(result.data.value.target.path)) return null;
        return {
          serverId: context.current.serverId,
          workspaceId: context.workspaceRecord.id,
          path: result.data.value.target.path,
        };
      } catch {
        return null;
      }
    },
    openFile(link, pathname, path) {
      const context = readContext(link, pathname);
      if (!context || !navigation) throw new Error("File navigation unavailable");
      const persistenceKey = nonempty.parse(
        keys.buildWorkspaceTabPersistenceKey({
          serverId: context.current.serverId,
          workspaceId: context.key,
        }),
      );
      const state = z
        .object({ ensureSidePane: callable, splitPaneEmpty: callable })
        .parse(layouts.useWorkspaceLayoutStore.getState());
      let destinationPaneId = nonempty.parse(
        state.ensureSidePane(persistenceKey, { focus: false }),
      );
      if (destinationPaneId === link.paneId)
        destinationPaneId = nonempty.parse(
          state.splitPaneEmpty(persistenceKey, { targetPaneId: link.paneId, position: "right" }),
        );
      navigation.navigateToWorkspace({
        serverId: context.current.serverId,
        workspaceId: context.key,
        target: { kind: "file", path },
        placement: { mode: "pane", paneId: destinationPaneId },
      });
    },
    open(intent) {
      if (!browsers || !navigation)
        throw new Error(capabilityError ?? "Browser navigation unavailable");
      let browserId: string | null = null;
      try {
        const persistenceKey = nonempty.parse(
          keys.buildWorkspaceTabPersistenceKey({
            serverId: intent.serverId,
            workspaceId: intent.workspaceKey,
          }),
        );
        const state = z
          .object({ ensureSidePane: callable, splitPaneEmpty: callable })
          .parse(layouts.useWorkspaceLayoutStore.getState());
        let destinationPaneId = nonempty.parse(
          state.ensureSidePane(persistenceKey, { focus: false }),
        );
        if (destinationPaneId === intent.paneId) {
          destinationPaneId = nonempty.parse(
            state.splitPaneEmpty(persistenceKey, {
              targetPaneId: intent.paneId,
              position: "right",
            }),
          );
        }
        const created = browser.parse(browsers.createWorkspaceBrowser({ initialUrl: intent.url }));
        browserId = created.browserId;
        if (new URL(created.url).href !== new URL(intent.url).href)
          throw new Error("Created browser URL differs");
        navigation.navigateToWorkspace({
          serverId: intent.serverId,
          workspaceId: intent.workspaceKey,
          target: { kind: "browser", browserId },
          placement: { mode: "pane", paneId: destinationPaneId },
        });
        const record = browser.parse(browsers.getBrowserRecord(browserId));
        const selected = readPane(intent.serverId, intent.workspaceKey, destinationPaneId);
        const active = selected.tabs.find((tab) => tab.tabId === selected.focusedTabId)?.target;
        if (
          record.browserId !== browserId ||
          new URL(record.url).href !== new URL(intent.url).href ||
          active?.kind !== "browser" ||
          !("browserId" in active) ||
          active.browserId !== browserId
        )
          throw new Error("Browser placement was not confirmed");
      } catch (cause) {
        throw new BrowserOpenError(browserId, { cause });
      }
    },
  };
}
