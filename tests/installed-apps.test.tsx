import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applicationRuntime,
  discoverApplications,
  hasDocumentHandling,
  type ApplicationRecord,
  type ApplicationRuntime,
  type InstalledApplication,
} from "../server/installed-apps";
import {
  launchApp,
  listApps,
  listWorkspaceApps,
  openInApp,
  type OpenWithRuntime,
  type Settings,
} from "../server/open-with";
import { entrySchema, mergeAppEntries, settingsSchema, type Entry } from "../shared/open-with";

const finder = {
  path: "/System/Library/CoreServices/Finder.app",
  bundleId: "com.apple.finder",
  name: "Finder",
  handlesDocuments: true,
};
function nativeRuntime(records: ApplicationRecord[], aliases: Record<string, string> = {}) {
  const queries: unknown[] = [];
  const visited: string[] = [];
  const runtime: ApplicationRuntime = {
    platform: "darwin",
    home: "/Users/test",
    async listDirectory(path) {
      visited.push(path);
      if (path !== "/Applications") return [];
      return [
        ...records
          .filter(
            (record) =>
              record.path.startsWith("/Applications/") && record.path.split("/").length === 3,
          )
          .map((record) => ({ name: record.path.split("/").at(-1)!, isDirectory: () => true })),
        { name: "Linked Copy.app", isDirectory: () => false },
      ];
    },
    async realPath(path) {
      return aliases[path] ?? path;
    },
    async query(input) {
      queries.push(input);
      return records;
    },
  };
  return { runtime, queries, visited };
}
const record = (name: string, bundleId = `org.test.${name}`): ApplicationRecord => ({
  name,
  bundleId,
  path: `/Applications/${name}.app`,
  handlesDocuments: true,
});

test("installed discovery scans installation roots, excludes helpers/backups and deduplicates bundles and real paths", async () => {
  const editor = record("Editor", "org.test.editor");
  const records = [
    editor,
    { ...editor, path: "/Users/test/Applications/Editor.app" },
    { ...editor, path: "/Applications/Backups/Editor.app" },
    { ...record("Backup"), path: "/Users/test/Documents/backup.app" },
    { ...record("Helper"), path: "/Applications/Editor.app/Contents/Helpers/Helper.app" },
    { ...record("Alias"), path: "/Applications/Alias.app" },
    finder,
  ];
  const { runtime, queries, visited } = nativeRuntime(records, {
    "/Applications/Alias.app": editor.path,
  });
  const apps = await discoverApplications(undefined, runtime);
  assert.deepEqual(
    apps.map((app) => app.name),
    ["Editor", "Finder"],
  );
  assert.equal(apps.find((app) => app.name === "Editor")!.path, editor.path);
  assert.equal(apps.find((app) => app.name === "Finder")!.preset, "file-manager");
  assert.ok(apps.every((app) => app.id.length <= 64));
  const scanned = (queries[0] as { paths: string[] }).paths;
  assert.ok(scanned.includes(editor.path));
  assert.ok(!scanned.some((path) => path.includes("Linked Copy")));
  assert.ok(!visited.some((path) => path.endsWith(".app")), "never scan inside a bundle");
  const same = await discoverApplications(
    undefined,
    nativeRuntime([{ ...editor, path: "/Users/test/Applications/Editor.app" }]).runtime,
  );
  assert.equal(same[0].id, apps[0].id, "bundle identity survives a move between install folders");
});

test("a path query keeps only applications that can handle that target", async () => {
  const { runtime } = nativeRuntime([
    { ...record("Editor"), compatible: true },
    { ...record("Player"), compatible: false },
    record("Unknown"),
  ]);
  const apps = await discoverApplications("/tmp/a.html", runtime);
  assert.deepEqual(
    apps.map((app) => app.name),
    ["Editor", "Unknown"],
    "a missing flag keeps the AppKit answer; only an explicit false drops the app",
  );
});

test("a native open activates the app and an activation failure stays a successful launch", async () => {
  const editor = application("My Editor");
  const { runtime } = openRuntime([editor]);
  const activated: string[] = [];
  runtime.activate = async (bundleId) => {
    activated.push(bundleId);
  };
  assert.deepEqual(await openInApp(editor.id, "/tmp/a.html", false, settings(), runtime), {
    ok: true,
  });
  assert.deepEqual(activated, [editor.bundleId]);
  runtime.activate = async () => {
    throw new Error("denied");
  };
  assert.deepEqual(await openInApp(editor.id, "/tmp/a.html", false, settings(), runtime), {
    ok: true,
  });
});

test("file support comes only from the AppKit query and an empty supported set stays empty", async () => {
  const { runtime, queries, visited } = nativeRuntime([record("HTML Editor")]);
  const path = "/tmp/中文 file #12;$(touch nope).html";
  assert.deepEqual(
    (await discoverApplications(path, runtime)).map((app) => app.name),
    ["HTML Editor"],
  );
  assert.deepEqual(queries, [
    {
      path,
      presets: [
        "com.DanPristupov.Fork",
        "com.github.GitHubClient",
        "com.microsoft.VSCode",
        "com.todesktop.230313mzl4w4u92",
        "com.apple.Terminal",
        "com.apple.finder",
      ],
      uti: "public.data",
    },
  ]);
  assert.deepEqual(visited, [], "a file query must not scan all applications");
  runtime.query = async () => [];
  assert.deepEqual(await discoverApplications(path, runtime), []);
  for (const bad of [
    "relative.html",
    "https://example.test/a.html",
    "//remote/a.html",
    "/tmp/a\0b",
  ])
    await assert.rejects(discoverApplications(bad, runtime), /absolute path/);
});

test("native discovery failures are exposed and non-macOS does not run an application scan", async () => {
  const { runtime, queries, visited } = nativeRuntime([]);
  runtime.platform = "linux";
  assert.deepEqual(await discoverApplications(undefined, runtime), []);
  assert.deepEqual([queries, visited], [[], []]);
  runtime.platform = "darwin";
  runtime.query = async () => {
    throw new Error("AppKit unavailable");
  };
  await assert.rejects(discoverApplications("/tmp/file.html", runtime), /AppKit unavailable/);
  runtime.listDirectory = async () => {
    throw Object.assign(new Error("denied"), { code: "EACCES" });
  };
  await assert.rejects(discoverApplications(undefined, runtime), /denied/);
});

function settings(entries: Entry[] = []): Settings {
  return {
    read: async () => ({ status: "ready", revision: "r1", values: { entries } }),
  } as unknown as Settings;
}
function openRuntime(installed: InstalledApplication[]) {
  const executions: { executable: string; args: string[] }[] = [];
  const launches: { command: unknown; cwd: string }[] = [];
  const runtime: OpenWithRuntime = {
    commands: {
      platform: "darwin",
      env: { HOME: "/Users/test", PATH: "/usr/bin" },
      exists: (path) =>
        ["/usr/bin/open", "/usr/bin/editor", "/repo/.git"].includes(path) ||
        installed.some((app) => path === app.path),
    },
    async discover() {
      return installed;
    },
    async executeFile(executable, args) {
      executions.push({ executable, args });
    },
    async launch(command, cwd) {
      launches.push({ command, cwd });
    },
  };
  return { runtime, executions, launches };
}
function application(name: string, preset?: InstalledApplication["preset"]): InstalledApplication {
  return { ...record(name), id: `mac-app:${name}`, preset };
}

test("the settings/app RPC lists hundreds of native applications, with one row per installed app after save", async () => {
  const installed = Array.from({ length: 300 }, (_, i) => application(`App ${i}`));
  installed.push({ ...application("VS Code", "vscode"), bundleId: "com.microsoft.VSCode" });
  const { runtime } = openRuntime(installed);
  const first = (await listApps(settings(), undefined, runtime)).apps;
  assert.equal(first.filter((app) => app.installed).length, 301);
  assert.equal(first.filter((app) => app.installed?.bundleId === "com.microsoft.VSCode").length, 1);
  assert.equal(
    first.find((app) => app.installed?.bundleId === "com.microsoft.VSCode")!.id,
    "vscode",
  );
  const draft = mergeAppEntries([], first);
  assert.equal(draft.length, 301, "only actual applications; no unavailable unsaved presets");
  assert.ok(
    draft.every((entry) => entry.command === ""),
    "discovered paths are not persisted",
  );
  assert.equal(settingsSchema.parse({ entries: draft }).entries.length, draft.length);
  const disabled = {
    ...draft.find((entry) => entry.id === "mac-app:App 91")!,
    enabled: false,
    name: "My Editor",
  };
  const stored = [disabled, ...draft.filter((entry) => entry.id !== disabled.id)];
  const saved = (await listApps(settings(stored), undefined, runtime)).apps;
  assert.equal(saved.length, first.length);
  assert.equal(new Set(saved.map((app) => app.id)).size, saved.length);
  assert.equal(saved[0].name, "My Editor");
  assert.equal(saved[0].enabled, false);
  assert.equal(saved[0].installed?.path, installed[91].path);
});

test("supported-file RPC filters presets and stored overrides against the actual native supported set", async () => {
  const html = application("HTML Editor");
  const pdf = application("PDF Reader");
  const { runtime } = openRuntime([html, pdf]);
  runtime.discover = async (path) => (path?.endsWith(".html") ? [html] : [html, pdf]);
  const overrides = [entrySchema.parse({ id: html.id, enabled: false, name: "Custom HTML name" })];
  const apps = (await listApps(settings(overrides), "/tmp/file.html", runtime)).apps;
  assert.deepEqual(
    apps.map((app) => [app.id, app.name, app.enabled]),
    [[html.id, "Custom HTML name", false]],
  );
  runtime.discover = async () => [];
  assert.deepEqual((await listApps(settings(overrides), "/tmp/file.pdf", runtime)).apps, []);
});

test("macOS keeps unavailable explicit entries but never inserts unavailable default presets; other platforms retain six defaults", async () => {
  const { runtime } = openRuntime([]);
  assert.deepEqual((await listApps(settings(), undefined, runtime)).apps, []);
  const stored = [
    entrySchema.parse({ id: "cursor", preset: "cursor", name: "Saved Cursor" }),
    entrySchema.parse({ id: "terminal", preset: "terminal" }),
    entrySchema.parse({ id: "missing-custom", name: "Saved custom", command: "/missing/editor" }),
    entrySchema.parse({ id: "mac-app:removed", name: "Removed native app" }),
  ];
  const apps = (await listApps(settings(stored), undefined, runtime)).apps;
  assert.deepEqual(
    apps.map((app) => app.id),
    stored.map((entry) => entry.id),
  );
  assert.ok(
    apps.every((app) => app.command === null),
    "missing native presets must not appear installed just because /usr/bin/open exists",
  );
  assert.deepEqual(
    await openInApp("mac-app:removed", "/tmp/file.html", false, settings(stored), runtime),
    { ok: false, reason: "unknown-app" },
  );
  runtime.commands.platform = "linux";
  assert.equal((await listApps(settings(), undefined, runtime)).apps.length, 6);
});

test("an explicit app bundle and its preset share one discovered application and launch through open", async () => {
  const vscode = {
    ...application("Visual Studio Code", "vscode"),
    bundleId: "com.microsoft.VSCode",
  };
  const { runtime, executions } = openRuntime([vscode]);
  const custom = entrySchema.parse({ id: "custom-code", name: "My Code", command: vscode.path });
  const apps = (await listApps(settings([custom]), undefined, runtime)).apps;
  assert.equal(apps.length, 1);
  assert.equal(apps[0].id, custom.id);
  assert.deepEqual(
    await openInApp(custom.id, "/tmp/file with spaces.html", false, settings([custom]), runtime),
    { ok: true },
  );
  assert.deepEqual(executions, [
    { executable: "/usr/bin/open", args: ["-a", vscode.path, "/tmp/file with spaces.html"] },
  ]);
});

test("discovery merges into an edited draft without losing fields, order or creating duplicate applications", () => {
  const existing = entrySchema.parse({
    id: "vscode",
    preset: "vscode",
    name: "Unsaved name",
    enabled: false,
  });
  const draft = [existing];
  const apps = [
    { id: "vscode", preset: "vscode", enabled: true },
    { id: "mac-app:other", preset: "", enabled: true },
  ] as Awaited<ReturnType<typeof listApps>>["apps"];
  const merged = mergeAppEntries(draft, apps);
  assert.deepEqual(merged[0], existing);
  assert.equal(merged.length, 2);
  assert.equal(mergeAppEntries(merged, apps).length, 2);
  assert.equal(merged[1].command, "");
});

test("native launching revalidates identities and uses open argv with literal filenames and preset target conversions", async () => {
  const editor = application("My Editor");
  const terminal = application("Terminal", "terminal");
  const fork = application("Fork", "fork");
  const github = application("GitHub Desktop", "github-desktop");
  const { runtime, executions, launches } = openRuntime([editor, terminal, fork, github]);
  const path = "/repo/sub dir/中文 #12;$(touch nope).html";
  for (const id of [editor.id, "terminal", "fork", "github-desktop"])
    assert.deepEqual(await openInApp(id, path, false, settings(), runtime), { ok: true });
  assert.deepEqual(executions, [
    { executable: "/usr/bin/open", args: ["-a", editor.path, path] },
    { executable: "/usr/bin/open", args: ["-a", terminal.path, "/repo/sub dir"] },
    { executable: "/usr/bin/open", args: ["-a", fork.path, "/repo"] },
    { executable: "/usr/bin/open", args: ["-a", github.path, "/repo"] },
  ]);
  assert.deepEqual(launches, []);
  assert.deepEqual(await openInApp("/Applications/Unknown.app", path, false, settings(), runtime), {
    ok: false,
    reason: "unknown-app",
  });
  runtime.discover = async () => [];
  assert.deepEqual(await openInApp(editor.id, path, false, settings(), runtime), {
    ok: false,
    reason: "unknown-app",
  });
  assert.equal(executions.length, 4, "an app removed since menu display is not launched");
});

test("non-macOS custom executable launches retain the original contract and native open errors remain visible", async () => {
  const { runtime, executions, launches } = openRuntime([]);
  const custom = entrySchema.parse({
    id: "custom",
    command: "/usr/bin/editor",
    args: '--literal "{path}"',
  });
  const path = "/repo/sub/file.html";
  runtime.commands.platform = "linux";
  assert.deepEqual(await openInApp(custom.id, path, false, settings([custom]), runtime), {
    ok: true,
  });
  assert.deepEqual(launches, [
    {
      command: { executable: "/usr/bin/editor", args: ["--literal", path], shell: false },
      cwd: "/repo/sub",
    },
  ]);
  assert.deepEqual(executions, []);
  runtime.commands.platform = "darwin";
  const installed = application("Editor");
  runtime.discover = async () => [installed];
  runtime.executeFile = async () => {
    throw new Error("open failed");
  };
  assert.deepEqual(await openInApp(installed.id, path, false, settings(), runtime), {
    ok: false,
    reason: "failed",
    message: "open failed",
  });
  runtime.commands.platform = "linux";
  runtime.discover = async () => {
    throw new Error("must not query AppKit");
  };
  assert.ok((await listApps(settings(), undefined, runtime)).apps.every((app) => !app.installed));
});

test("document inventory requires an opening role and a concrete declared document selector", () => {
  for (const value of [
    undefined,
    [],
    {},
    [{ CFBundleTypeRole: "Editor" }],
    [{ CFBundleTypeRole: "None", LSItemContentTypes: ["public.data"] }],
    [{ CFBundleTypeRole: "QLGenerator", LSItemContentTypes: ["public.data"] }],
    [{ CFBundleTypeRole: "Viewer", LSItemContentTypes: ["", "  "] }],
    [{ LSItemContentTypes: ["public.data"] }],
  ])
    assert.equal(hasDocumentHandling(value), false);
  for (const entry of [
    { CFBundleTypeRole: "Viewer", LSItemContentTypes: ["public.pdf"] },
    { CFBundleTypeRole: "Editor", CFBundleTypeExtensions: ["txt"] },
    { CFBundleTypeRole: "Shell", CFBundleTypeOSTypes: ["fold"] },
    { CFBundleTypeRole: "Viewer", CFBundleTypeMIMETypes: ["text/plain"] },
  ])
    assert.equal(hasDocumentHandling([entry]), true);
});

test("inventory excludes executable-only applications, while a specific target keeps AppKit as the authority", async () => {
  const records = [
    record("Editor"),
    { ...record("Activity Monitor"), handlesDocuments: false },
    { ...record("About This Mac"), handlesDocuments: false },
  ];
  const { runtime } = nativeRuntime(records);
  assert.deepEqual(
    (await discoverApplications(undefined, runtime)).map((app) => app.name),
    ["Editor"],
  );
  runtime.query = async () => [{ ...record("Registered Target Handler"), handlesDocuments: false }];
  assert.equal(
    (await discoverApplications("/tmp/registered-type", runtime))[0].name,
    "Registered Target Handler",
  );
});

test(
  "real macOS bundle metadata distinguishes document handlers from executable-only system applications",
  { skip: process.platform !== "darwin" },
  async () => {
    const records = await applicationRuntime.query({
      paths: [
        finder.path,
        "/System/Applications/Utilities/Activity Monitor.app",
        "/System/Library/CoreServices/Applications/About This Mac.app",
      ],
    });
    assert.equal(records.find((app) => app.bundleId === finder.bundleId)?.handlesDocuments, true);
    assert.equal(
      records.find((app) => app.path.includes("Activity Monitor.app"))?.handlesDocuments,
      false,
    );
    assert.equal(
      records.find((app) => app.path.includes("About This Mac.app"))?.handlesDocuments,
      false,
    );
  },
);

test("macOS launches validate the selected target rather than accepting an inventory identity", async () => {
  const installed = application("PDF Reader");
  const { runtime, executions } = openRuntime([installed]);
  const queried: string[] = [];
  runtime.discover = async (path) => {
    assert.ok(path, "a launch must never fall back to an inventory scan");
    queried.push(path);
    return path.endsWith(".pdf") ? [installed] : [];
  };
  assert.deepEqual(await openInApp(installed.id, "/tmp/file.txt", false, settings(), runtime), {
    ok: false,
    reason: "unknown-app",
  });
  assert.deepEqual(executions, []);
  assert.deepEqual(await openInApp(installed.id, "/tmp/file.pdf", false, settings(), runtime), {
    ok: true,
  });
  assert.deepEqual(queried, ["/tmp/file.txt", "/tmp/file.pdf"]);
});

test("workspace app queries and launches resolve the real workspace directory, including changes since the menu opened", async () => {
  const root = await mkdtemp(join(tmpdir(), "link-hub-workspace-"));
  const first = join(root, "first"),
    second = join(root, "second");
  try {
    await mkdir(first);
    await mkdir(second);
    let folder = first;
    const workspaceIds: string[] = [];
    const paseo = {
      workspaces: {
        ref(id: string) {
          workspaceIds.push(id);
          return {
            directory: "/unused-old-cache",
            refresh: async () => ({ workspaceDirectory: folder }),
          };
        },
      },
    } as unknown as Parameters<typeof listWorkspaceApps>[2];
    const appA = application("Folder A"),
      appB = application("Folder B");
    const { runtime, executions } = openRuntime([appA, appB]);
    const paths: string[] = [];
    runtime.discover = async (path) => {
      assert.ok(path);
      paths.push(path);
      return path === first ? [appA] : path === second ? [appB] : [];
    };
    assert.deepEqual(
      (await listWorkspaceApps(settings(), "opaque-workspace-id", paseo, runtime)).apps.map(
        (app) => app.id,
      ),
      [appA.id],
    );
    folder = second;
    assert.deepEqual(
      await launchApp(
        { workspaceId: "opaque-workspace-id", appId: appA.id },
        settings(),
        paseo,
        runtime,
      ),
      { ok: false, reason: "unknown-app" },
    );
    assert.equal(executions.length, 0);
    assert.deepEqual(
      (await listWorkspaceApps(settings(), "opaque-workspace-id", paseo, runtime)).apps.map(
        (app) => app.id,
      ),
      [appB.id],
    );
    assert.deepEqual(
      await launchApp(
        { workspaceId: "opaque-workspace-id", appId: appB.id },
        settings(),
        paseo,
        runtime,
      ),
      { ok: true },
    );
    assert.deepEqual(executions[0], {
      executable: "/usr/bin/open",
      args: ["-a", appB.path, second],
    });
    assert.deepEqual(paths, [first, second, second, second]);
    assert.ok(workspaceIds.every((id) => id === "opaque-workspace-id"));
    folder = join(root, "missing");
    await assert.rejects(
      listWorkspaceApps(settings(), "opaque-workspace-id", paseo, runtime),
      /ENOENT/,
    );
  } finally {
    await rm(root, { recursive: true });
  }
});
