import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { PresetId } from "../shared/open-with";

const execute = promisify(execFile);
const FINDER = "/System/Library/CoreServices/Finder.app";
const PRESET_BUNDLES: Record<string, PresetId> = {
  "com.DanPristupov.Fork": "fork",
  "com.github.GitHubClient": "github-desktop",
  "com.microsoft.VSCode": "vscode",
  "com.todesktop.230313mzl4w4u92": "cursor",
  "com.apple.Terminal": "terminal",
  "com.apple.finder": "file-manager",
};

const recordsSchema = z.array(
  z.object({
    path: z.string().min(1),
    bundleId: z.string().min(1),
    name: z.string().min(1),
    handlesDocuments: z.boolean(),
    /** Absent without a target path; false when the app cannot handle that target. */
    compatible: z.boolean().optional(),
  }),
);
export type ApplicationRecord = z.infer<typeof recordsSchema>[number];
export type InstalledApplication = ApplicationRecord & { id: string; preset?: PresetId };
type Query =
  | { paths: readonly string[] }
  | { path: string; presets: readonly string[]; uti: string };

/** Viewer/Editor/Shell must name a document type; URL schemes and exported UTIs are not open support. */
export function hasDocumentHandling(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((item) => {
    if (typeof item !== "object" || item === null) return false;
    if (!["Editor", "Viewer", "Shell"].includes(item.CFBundleTypeRole)) return false;
    return [
      "LSItemContentTypes",
      "CFBundleTypeExtensions",
      "CFBundleTypeMIMETypes",
      "CFBundleTypeOSTypes",
    ].some(
      (key) =>
        Array.isArray(item[key]) &&
        item[key].some((type: unknown) => typeof type === "string" && type.trim().length > 0),
    );
  });
}

/** A fixed AppKit query. File/application paths are data in argv, never script source. */
const QUERY_SCRIPT = `
ObjC.import('AppKit');
ObjC.import('CoreServices');
var hasDocumentHandling = ${hasDocumentHandling.toString()};
var BROAD = ['public.item', 'public.data', 'public.content', 'public.text'];
function declaredTypes(info) {
  var entries = ObjC.deepUnwrap(info.objectForKey('CFBundleDocumentTypes')) || [];
  var out = [];
  entries.forEach(function(entry) {
    if (['Editor', 'Viewer', 'Shell'].indexOf(entry.CFBundleTypeRole) < 0) return;
    var types = (entry.LSItemContentTypes || []).filter(function(value) { return typeof value === 'string'; });
    var extensions = (entry.CFBundleTypeExtensions || [])
      .filter(function(value) { return typeof value === 'string'; })
      .map(function(value) { return value.toLowerCase(); });
    if (types.length || extensions.length) out.push({ types: types, extensions: extensions });
  });
  return out;
}
function targetInfo(input) {
  if (input.path === undefined) return null;
  var attributes = $.NSFileManager.defaultManager.attributesOfItemAtPathError(input.path, null);
  var kind = attributes ? ObjC.unwrap(attributes.objectForKey('NSFileType')) : '';
  var isDirectory = kind === 'NSFileTypeDirectory';
  var base = input.path.split('/').pop() || '';
  var dot = base.lastIndexOf('.');
  var extension = !isDirectory && dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  var defaultUrl = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(input.path));
  return {
    isDirectory: isDirectory,
    extension: extension,
    uti: input.uti || 'public.data',
    defaultPath: defaultUrl ? ObjC.unwrap(defaultUrl.path) : null,
    presets: input.presets || []
  };
}
/** A folder is a preset's job; a file needs the app to claim that extension or type. */
function isCompatible(target, path, bundleId, documentTypes) {
  if (!target) return true;
  if (target.isDirectory) return target.presets.indexOf(bundleId) >= 0;
  if (path === target.defaultPath) return true;
  if (target.extension && documentTypes.some(function(entry) {
    return entry.extensions.indexOf(target.extension) >= 0;
  })) return true;
  return documentTypes.some(function(entry) {
    return entry.types.some(function(type) {
      return type === target.uti || (BROAD.indexOf(type) < 0 && $.UTTypeConformsTo($(target.uti), $(type)));
    });
  });
}
function run(argv) {
  var input = JSON.parse(argv[0]);
  var target = targetInfo(input);
  var paths = input.paths;
  if (input.path !== undefined) {
    var urls = $.NSWorkspace.sharedWorkspace.URLsForApplicationsToOpenURL($.NSURL.fileURLWithPath(input.path));
    paths = [];
    for (var i = 0; i < Number(urls.count); i++) paths.push(ObjC.unwrap(urls.objectAtIndex(i).path));
  }
  var fm = $.NSFileManager.defaultManager;
  var result = [];
  paths.forEach(function(path) {
    var bundle = $.NSBundle.bundleWithPath(path);
    if (!bundle || !bundle.bundleIdentifier || !bundle.executablePath) return;
    var info = bundle.infoDictionary;
    var kind = ObjC.unwrap(info.objectForKey('CFBundlePackageType'));
    if (kind !== 'APPL' && kind !== 'FNDR') return;
    if (ObjC.unwrap(info.objectForKey('LSBackgroundOnly')) === true) return;
    if (!fm.isExecutableFileAtPath(bundle.executablePath)) return;
    var name = ObjC.unwrap(fm.displayNameAtPath(path)).replace(/\\.app$/i, '');
    var bundleId = ObjC.unwrap(bundle.bundleIdentifier);
    var handlesDocuments = hasDocumentHandling(ObjC.deepUnwrap(info.objectForKey('CFBundleDocumentTypes')));
    var compatible = isCompatible(target, path, bundleId, declaredTypes(info));
    result.push({path:path, bundleId:bundleId, name:name, handlesDocuments:handlesDocuments, compatible:compatible});
  });
  return JSON.stringify(result);
}
`;

export interface ApplicationRuntime {
  platform: NodeJS.Platform;
  home: string;
  listDirectory(path: string): Promise<readonly { name: string; isDirectory(): boolean }[]>;
  realPath(path: string): Promise<string>;
  query(input: Query): Promise<ApplicationRecord[]>;
  /** The target's UTI, read from Spotlight metadata; null falls back to generic data. */
  contentType?(path: string): Promise<string | null>;
}

export const applicationRuntime: ApplicationRuntime = {
  platform: process.platform,
  home: homedir(),
  listDirectory: (path) => readdir(path, { withFileTypes: true }),
  realPath: realpath,
  async query(input) {
    const { stdout } = await execute(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", QUERY_SCRIPT, "--", JSON.stringify(input)],
      { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
    );
    return recordsSchema.parse(JSON.parse(stdout));
  },
  async contentType(path) {
    try {
      const { stdout } = await execute("/usr/bin/mdls", [
        "-name",
        "kMDItemContentType",
        "-raw",
        path,
      ]);
      const value = stdout.trim();
      return value && !value.startsWith("(") ? value : null;
    } catch {
      return null;
    }
  },
};

function roots(runtime: ApplicationRuntime): string[] {
  return [
    "/Applications",
    join(runtime.home, "Applications"),
    "/System/Applications",
    "/System/Library/CoreServices/Applications",
  ];
}

function inApplicationFolder(path: string, runtime: ApplicationRuntime): boolean {
  if (!path.endsWith(".app") || /\.app\//i.test(path)) return false;
  return (
    path === FINDER ||
    roots(runtime).some((root) => {
      const child = relative(root, path);
      return child !== "" && !child.startsWith("..") && !isAbsolute(child);
    })
  );
}

/** Only installation roots; never enters bundles or follows directory symlinks into backups. */
async function applicationPaths(runtime: ApplicationRuntime): Promise<string[]> {
  const paths = [FINDER];
  async function visit(directory: string): Promise<void> {
    let entries;
    try {
      entries = await runtime.listDirectory(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || !entry.isDirectory()) continue;
      const path = join(directory, entry.name);
      if (entry.name.endsWith(".app")) paths.push(path);
      else await visit(path);
    }
  }
  for (const root of roots(runtime)) await visit(root);
  return paths;
}

function installPriority(path: string, runtime: ApplicationRuntime): number {
  if (path.startsWith("/Applications/")) return 0;
  if (path.startsWith(join(runtime.home, "Applications") + "/")) return 1;
  return 2;
}

/** With a file, AppKit is the authority for supported applications, not filename extensions. */
export async function discoverApplications(
  path?: string,
  runtime: ApplicationRuntime = applicationRuntime,
): Promise<InstalledApplication[]> {
  if (runtime.platform !== "darwin") return [];
  if (path !== undefined && (!isAbsolute(path) || path.startsWith("//") || path.includes("\0")))
    throw new Error("Expected an absolute path on the daemon host.");
  const records = await runtime.query(
    path === undefined
      ? { paths: await applicationPaths(runtime) }
      : {
          path,
          presets: Object.keys(PRESET_BUNDLES),
          uti: (await runtime.contentType?.(path)) ?? "public.data",
        },
  );
  const valid: ApplicationRecord[] = [];
  for (const record of records) {
    if (path !== undefined && record.compatible === false) continue;
    if (path === undefined && !record.handlesDocuments) continue;
    if (!inApplicationFolder(record.path, runtime)) continue;
    let canonical: string;
    try {
      canonical = await runtime.realPath(record.path);
    } catch (error) {
      // LaunchServices can retain registrations for applications that have been removed.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (inApplicationFolder(canonical, runtime)) valid.push({ ...record, path: canonical });
  }
  valid.sort(
    (a, b) =>
      installPriority(a.path, runtime) - installPriority(b.path, runtime) ||
      a.path.split("/").length - b.path.split("/").length ||
      a.path.localeCompare(b.path),
  );
  const bundles = new Set<string>();
  const paths = new Set<string>();
  return valid
    .filter((app) => {
      if (bundles.has(app.bundleId) || paths.has(app.path)) return false;
      bundles.add(app.bundleId);
      paths.add(app.path);
      return true;
    })
    .map((app) => ({
      ...app,
      id: `mac-app:${createHash("sha256").update(app.bundleId).digest("hex").slice(0, 40)}`,
      preset: PRESET_BUNDLES[app.bundleId],
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}
