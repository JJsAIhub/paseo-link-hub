import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginSettings } from "@getpaseo/plugin/server";
import {
  appsRpc,
  launchRpc,
  mergeEntries,
  settingsSchema,
  type App,
  type Entry,
} from "../shared/open-with";
import {
  buildCommand,
  describeEntry,
  launch,
  nodeRuntime,
  PRESETS,
  resolveCommand,
  targetPath,
} from "./apps";
import { readIcons } from "./icons";
import type { PresetId } from "../shared/open-with";
import type { Runtime } from "./apps";
import { discoverApplications, type InstalledApplication } from "./installed-apps";

type Paseo = PluginHandlerContext["paseo"];
export type Settings = PluginSettings<typeof settingsSchema>;
const execute = promisify(execFile);

export interface OpenWithRuntime {
  commands: Runtime;
  discover(path?: string): Promise<InstalledApplication[]>;
  launch: typeof launch;
  executeFile(executable: string, args: string[]): Promise<void>;
  /** Brings an app that just opened a target to the front; the bundle id is argv data. */
  activate?(bundleId: string): Promise<void>;
}

/** `open` hands the file to a running app without focusing it, so the window stays behind Paseo. */
const ACTIVATE_SCRIPT = `
ObjC.import('AppKit');
function run(argv) {
  var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  if (Number(apps.count) === 0) return 'missing';
  return apps.objectAtIndex(0).activateWithOptions(3) ? 'ok' : 'denied';
}
`;

export const openWithRuntime: OpenWithRuntime = {
  commands: nodeRuntime,
  discover: discoverApplications,
  launch,
  async executeFile(executable, args) {
    await execute(executable, args);
  },
  async activate(bundleId) {
    // The app registers a moment after `open` returns, so give it a few short attempts.
    for (let attempt = 0; attempt < 4; attempt++) {
      const { stdout } = await execute("/usr/bin/osascript", [
        "-l",
        "JavaScript",
        "-e",
        ACTIVATE_SCRIPT,
        "--",
        bundleId,
      ]);
      if (stdout.trim() === "ok") return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  },
};

async function storedEntries(settings: Settings) {
  const state = await settings.read();
  if (state.status !== "ready") throw new Error(state.error);
  return state.values.entries;
}

/** Where to read each app's icon: the program, or a sibling exe when the program is a script. */
function iconSource(app: App): string | null {
  if (app.preset && app.command === app.defaults.command) {
    const iconFrom = PRESETS[app.preset as PresetId].iconFrom?.(nodeRuntime);
    if (iconFrom) return resolveCommand(iconFrom, nodeRuntime);
  }
  return app.command && /\.exe$/i.test(app.command) ? app.command : null;
}

function nativeApp(app: App, native: InstalledApplication, entry: Entry): App {
  const defaults = { ...app.defaults, name: native.name, command: native.path, args: '"{path}"' };
  return {
    ...app,
    installed: { bundleId: native.bundleId, path: native.path },
    defaults,
    name: entry.name || defaults.name,
    command: entry.command ? app.command : native.path,
    args: entry.args || defaults.args,
  };
}

function resolveApps(
  entries: Entry[],
  installed: InstalledApplication[],
  runtime: Runtime,
  compatibleOnly: boolean,
): App[] {
  const apps: App[] = [];
  const represented = new Set<string>();
  const savedIds = new Set(entries.map((entry) => entry.id));
  const effective = mergeEntries(entries).filter(
    (entry) =>
      runtime.platform !== "darwin" ||
      savedIds.has(entry.id) ||
      installed.some((app) => app.preset === entry.preset),
  );
  for (const entry of effective) {
    let app = describeEntry(entry, runtime);
    const native = installed.find((item) =>
      entry.command
        ? app.command === item.path || app.command?.startsWith(item.path + "/")
        : item.id === entry.id || (item.preset && item.preset === entry.preset),
    );
    if (compatibleOnly && !native) continue;
    if (!native && runtime.platform === "darwin" && !entry.command && entry.preset)
      app = { ...app, command: null, defaults: { ...app.defaults, command: null } };
    if (native) {
      if (represented.has(native.bundleId)) continue;
      represented.add(native.bundleId);
      app = nativeApp(app, native, entry);
    }
    apps.push(app);
  }
  for (const native of installed) {
    if (represented.has(native.bundleId)) continue;
    const entry: Entry = {
      id: native.id,
      preset: "",
      name: "",
      icon: "",
      command: "",
      args: "",
      enabled: true,
    };
    apps.push(nativeApp(describeEntry(entry, runtime), native, entry));
  }
  return apps;
}

export async function listApps(
  settings: Settings,
  path?: string,
  runtime: OpenWithRuntime = openWithRuntime,
): Promise<RpcOutput<typeof appsRpc>> {
  const entries = await storedEntries(settings);
  const installed = runtime.commands.platform === "darwin" ? await runtime.discover(path) : [];
  const apps = resolveApps(
    entries,
    installed,
    runtime.commands,
    path !== undefined && runtime.commands.platform === "darwin",
  );
  const sources = apps.map(iconSource);
  const icons = await readIcons(sources.filter((s): s is string => s !== null));
  return {
    apps: apps.map((app, index) => {
      const image = sources[index] ? icons.get(sources[index]) : undefined;
      return image ? { ...app, image } : app;
    }),
  };
}

async function workspaceFolder(paseo: Paseo, workspaceId: string): Promise<string | null> {
  const ref = paseo.workspaces.ref(workspaceId);
  const workspace = await ref.refresh();
  return workspace?.workspaceDirectory ?? ref.directory ?? null;
}

export async function listWorkspaceApps(
  settings: Settings,
  workspaceId: string,
  paseo: Paseo,
  runtime: OpenWithRuntime = openWithRuntime,
): Promise<RpcOutput<typeof appsRpc>> {
  const folder = await workspaceFolder(paseo, workspaceId);
  if (!folder || !(await stat(folder)).isDirectory())
    throw new Error("Workspace folder not found.");
  return listApps(settings, folder, runtime);
}

export type OpenResult =
  | { ok: true }
  | { ok: false; reason: "unknown-app" | "not-installed" | "failed"; message?: string };

/** Opens a file or folder in one app from the list. */
export async function openInApp(
  appId: string,
  path: string,
  isDirectory: boolean,
  settings: Settings,
  runtime: OpenWithRuntime = openWithRuntime,
): Promise<OpenResult> {
  const entries = await storedEntries(settings);
  // Re-query this target on every launch; an installed identity alone does not prove compatibility.
  const mac = runtime.commands.platform === "darwin";
  const installed = mac ? await runtime.discover(path) : [];
  const app = resolveApps(entries, installed, runtime.commands, mac).find(
    (app) => app.id === appId,
  );
  if (!app) return { ok: false, reason: "unknown-app" };
  if (!app.command) return { ok: false, reason: "not-installed" };

  const target = targetPath(app, path, isDirectory, runtime.commands);
  const cwd = target === path && !isDirectory ? dirname(path) : target;
  try {
    const entry = entries.find((entry) => entry.id === appId);
    if (
      app.installed &&
      (!entry?.command || entry.command === app.installed.path) &&
      !entry?.args
    ) {
      await runtime.executeFile("/usr/bin/open", ["-a", app.installed.path, target]);
      // The window opens behind Paseo; activation failure must not turn a launch into an error.
      try {
        await runtime.activate?.(app.installed.bundleId);
      } catch {
        /* the app is already open */
      }
    } else {
      // Existing user commands and preset argument overrides retain their original launch contract.
      const commandApp =
        entry && (entry.command || entry.args) ? describeEntry(entry, runtime.commands) : app;
      await runtime.launch(
        buildCommand(commandApp, target, runtime.commands),
        cwd,
        runtime.commands,
      );
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function launchApp(
  input: RpcInput<typeof launchRpc>,
  settings: Settings,
  paseo: Paseo,
  runtime: OpenWithRuntime = openWithRuntime,
): Promise<RpcOutput<typeof launchRpc>> {
  const folder = await workspaceFolder(paseo, input.workspaceId).catch(() => null);
  if (
    !folder ||
    !(await stat(folder).then(
      (s) => s.isDirectory(),
      () => false,
    ))
  ) {
    return { ok: false, reason: "no-folder" };
  }
  return openInApp(input.appId, folder, true, settings, runtime);
}
