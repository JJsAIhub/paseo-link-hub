import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { buildCommand, describeEntry, expandEnv, targetPath, type Runtime } from "../server/apps";
import {
  actOnFileLink,
  resolveDaemonPath,
  buildCommands as fileCommands,
} from "../server/file-links";
import { listApps, type Settings } from "../server/open-with";
import {
  appsRpc,
  entrySchema,
  launchRpc,
  mergeEntries,
  openWithSettings,
  PRESET_IDS,
  splitArgs,
} from "../shared/open-with";
import { fileLinkRpc, hostInfoRpc } from "../shared/file-links";
import { openHtmlBrowser } from "../shared/html-browser";
import { preferences, valuesSchema } from "../shared/preferences";
import { hrefKind, parseRouteContext, resolveLocalFileTarget } from "../shared/targets";
import { buildShareCommand } from "../server/share";

test("independent settings preserve original defaults, with one plugin RPC namespace", () => {
  assert.equal(openWithSettings.id, "apps");
  assert.equal(preferences.id, "link-behavior");
  assert.deepEqual(valuesSchema.parse({}), { click: "in-app", modifiedClick: "external" });
  assert.deepEqual(
    mergeEntries([]).map((entry) => entry.preset),
    [...PRESET_IDS],
  );
  const custom = entrySchema.parse({ id: "local", name: "Custom", command: "/bin/editor" });
  const entries = mergeEntries([
    custom,
    custom,
    entrySchema.parse({ id: "cursor", preset: "cursor", enabled: false }),
  ]);
  assert.equal(entries[0].id, "local");
  assert.equal(entries.filter((e) => e.id === "local").length, 1);
  assert.equal(entries.find((e) => e.preset === "cursor")!.enabled, false);
  for (const rpc of [appsRpc, launchRpc, fileLinkRpc, hostInfoRpc, openHtmlBrowser])
    assert.ok(rpc.name.startsWith("link-hub."), rpc.name);
});
test("workspace applications retain preset paths, argument quoting and file/directory conversions", () => {
  const existing = new Set([
    "/usr/bin/open",
    "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
    "/repo/.git",
    "/repo/sub/nested/.git",
  ]);
  const runtime: Runtime = {
    platform: "darwin",
    env: { HOME: "/Users/test", PATH: "/usr/bin" },
    exists: (path) => existing.has(path),
  };
  const terminal = describeEntry(
    entrySchema.parse({ id: "terminal", preset: "terminal" }),
    runtime,
  );
  assert.deepEqual(buildCommand(terminal, "/repo/sub dir", runtime), {
    executable: "/usr/bin/open",
    args: ["-a", "Terminal", "/repo/sub dir"],
    shell: false,
  });
  assert.equal(targetPath(terminal, "/repo/sub/file.html", false, runtime), "/repo/sub");
  assert.equal(targetPath(terminal, "/repo/sub", true, runtime), "/repo/sub");
  const git = { ...terminal, preset: "fork" };
  assert.equal(targetPath(git, "/repo/sub/nested/file.txt", false, runtime), "/repo/sub/nested");
  assert.equal(
    targetPath({ ...git, preset: "github-desktop" }, "/repo/sub/file.txt", false, runtime),
    "/repo",
  );
  const vscode = describeEntry(entrySchema.parse({ id: "vscode", preset: "vscode" }), runtime);
  assert.equal(targetPath(vscode, "/repo/sub/file.html", false, runtime), "/repo/sub/file.html");
  const custom = describeEntry(
    entrySchema.parse({ id: "custom", command: "/usr/bin/open", args: '-a "My App" "{path}"' }),
    runtime,
  );
  assert.equal(targetPath(custom, "/repo/sub/file.html", false, runtime), "/repo/sub/file.html");
  assert.deepEqual(buildCommand(custom, "/repo/sub/file.html", runtime).args, [
    "-a",
    "My App",
    "/repo/sub/file.html",
  ]);
  assert.deepEqual(splitArgs('"C:\\Program Files\\editor" "{path}"'), [
    "C:\\Program Files\\editor",
    "{path}",
  ]);
  assert.equal(expandEnv("~/bin/editor", runtime), "/Users/test/bin/editor");
});
test("invalid stored application settings are exposed rather than replaced with defaults", async () => {
  await assert.rejects(
    listApps({
      read: async () => ({ status: "invalid", error: "Invalid stored app document" }),
    } as unknown as Settings),
    /Invalid stored app document/,
  );
});
test("stat determines files/directories, and encoded punctuation arrives as a literal daemon filename", async () => {
  const directory = await mkdtemp(join(tmpdir(), "link-hub-"));
  try {
    const paths = [join(directory, "file.html:12"), join(directory, "file.html#L12")];
    for (const path of paths) await writeFile(path, "test");
    const htmlDirectory = join(directory, "folder.html");
    await mkdir(htmlDirectory);
    const received: unknown[] = [];
    const app = async (...args: [string, string, boolean]) => {
      received.push(args);
      return { ok: true as const };
    };
    for (const path of paths) {
      assert.deepEqual(await actOnFileLink({ path, action: "resolve" }, app), {
        ok: true,
        path,
        isDirectory: false,
      });
      assert.equal((await actOnFileLink({ path, action: "app", appId: "test" }, app)).ok, true);
    }
    assert.deepEqual(
      await actOnFileLink({ path: htmlDirectory, action: "app", appId: "test" }, app),
      { ok: true, path: htmlDirectory, isDirectory: true },
    );
    assert.deepEqual(received, [
      ["test", paths[0], false],
      ["test", paths[1], false],
      ["test", htmlDirectory, true],
    ]);
    assert.equal(
      (await actOnFileLink({ path: join(directory, "missing"), action: "resolve" }, app)).ok,
      false,
    );
    for (const path of [
      "relative/file.html",
      "https://example.com/file.html",
      "file:///tmp/file.html",
      "//other-host/path",
      "/tmp/file\0bad",
    ]) {
      assert.deepEqual(await actOnFileLink({ path, action: "resolve" }, app), {
        ok: false,
        reason: "invalid",
        message: "Expected an absolute path on the daemon host.",
      });
    }
    assert.deepEqual(fileCommands("reveal", paths[0], "darwin"), [
      { executable: "/usr/bin/open", args: ["-R", paths[0]] },
    ]);
  } finally {
    await rm(directory, { recursive: true });
  }
});
test("protocol classification never decodes a scheme into an executable file target", () => {
  assert.equal(hrefKind("file://other-host/tmp/file.html"), "passive");
  assert.equal(hrefKind("file:///tmp/file%23L12"), "local");
  assert.equal(hrefKind("file://localhost/tmp/file.html"), "local");
  assert.equal(hrefKind("//example.com/file.html"), "passive");
  assert.equal(hrefKind("/tmp/file%3A12"), "local");
  assert.equal(hrefKind("javascript:alert(1)"), "blocked");
  assert.equal(hrefKind("java\nscript:alert(1)"), "blocked");
  assert.equal(hrefKind("unknown:file.html"), "passive");
});

test("daemon home expansion preserves literal punctuation for files, directories, HTML and missing targets", async () => {
  const root = await mkdtemp(join(tmpdir(), "link-hub-home-"));
  const app = async () => ({ ok: true as const });
  try {
    const files = [
      "notes.txt",
      "report.txt:12",
      "report.txt#L12",
      "percent%20file.txt",
      "demo#L12.html",
    ];
    for (const name of files) {
      const path = join(root, name);
      await writeFile(path, name);
      const homePath = "~/" + relative(homedir(), path);
      assert.deepEqual(await actOnFileLink({ path: homePath, action: "resolve" }, app), {
        ok: true,
        path,
        isDirectory: false,
      });
    }
    const folder = join(root, "directory.html");
    await mkdir(folder);
    assert.deepEqual(
      await actOnFileLink({ path: "~/" + relative(homedir(), folder), action: "resolve" }, app),
      { ok: true, path: folder, isDirectory: true },
    );
    const missing = join(root, "missing#L12:12.txt");
    const result = await actOnFileLink(
      { path: "~/" + relative(homedir(), missing), action: "resolve" },
      app,
    );
    assert.equal(result.ok, false);
    assert.equal(result.path, missing);
    assert.equal(resolveDaemonPath("~/literal%23L12%3A12", root), join(root, "literal%23L12%3A12"));
    assert.equal(resolveDaemonPath("~", root), root);
    assert.throws(() => resolveDaemonPath("~another/file", root), /absolute path/);
    assert.equal(fileCommands("reveal", "/tmp/test", "linux")[0].executable, "dbus-send");
    assert.deepEqual(fileCommands("reveal", "/tmp/test", "linux")[1], {
      executable: "xdg-open",
      args: ["/tmp"],
    });
    assert.equal(fileCommands("reveal", "C:\\tmp\\file.txt", "win32")[0].verbatim, true);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("share and airdrop actions route files to the share handler and reject directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "link-hub-share-"));
  const app = async () => ({ ok: true as const });
  const shared: Array<[string, string]> = [];
  const shareHandler = async (path: string, mode: "airdrop" | "picker") => {
    shared.push([path, mode]);
  };
  try {
    const png = join(root, "avatar.png");
    const md = join(root, "notes.md");
    const dir = join(root, "folder");
    await writeFile(png, "png");
    await writeFile(md, "md");
    await mkdir(dir);

    assert.deepEqual(
      await actOnFileLink({ path: png, action: "airdrop" }, app, shareHandler),
      { ok: true, path: png, isDirectory: false },
    );
    assert.deepEqual(
      await actOnFileLink({ path: md, action: "share" }, app, shareHandler),
      { ok: true, path: md, isDirectory: false },
    );
    assert.deepEqual(shared, [
      [png, "airdrop"],
      [md, "picker"],
    ]);

    assert.deepEqual(
      await actOnFileLink({ path: dir, action: "airdrop" }, app, shareHandler),
      { ok: false, reason: "failed", message: "Only files can be shared." },
    );
    assert.deepEqual(
      await actOnFileLink(
        { path: png, action: "share" },
        app,
        async () => {
          throw new Error("AirDrop unavailable");
        },
      ),
      { ok: false, reason: "failed", message: "AirDrop unavailable" },
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("macOS share command uses built-in osascript JXA with argv path passing and no swiftc", () => {
  const path = "/tmp/quote's file & $(whoami).png";
  const command = buildShareCommand("airdrop", path);
  assert.equal(command.executable, "/usr/bin/osascript");
  assert.equal(command.args[0], "-l");
  assert.equal(command.args[1], "JavaScript");
  assert.equal(command.args[2], "-e");
  assert.equal(command.args[4], "--");
  assert.equal(command.args[5], "airdrop");
  assert.equal(command.args[6], path);
  assert.ok(!command.args[3].includes(path), "file path must never be interpolated into script source");
  assert.ok(!command.args[3].includes("swiftc"));
});

test("pure route and local path resolution work without Paseo private frontend modules", () => {
  assert.deepEqual(parseRouteContext("/h/srv-1/workspace/wks_abc"), {
    serverId: "srv-1",
    workspaceId: "wks_abc",
  });
  assert.deepEqual(
    parseRouteContext(`/h/srv-1/workspace/b64_${Buffer.from("/project/中文目录").toString("base64url")}`),
    {
      serverId: "srv-1",
      workspaceId: "/project/中文目录",
    },
  );
  assert.deepEqual(parseRouteContext("/h/srv-1/agent/agt_123?tab=1"), {
    serverId: "srv-1",
    agentId: "agt_123",
  });
  assert.deepEqual(parseRouteContext("/settings/plugins"), {});

  assert.equal(resolveLocalFileTarget("README.md#L10-L20", "/repo"), "/repo/README.md");
  assert.equal(resolveLocalFileTarget("src/app.ts:42:3", "/repo"), "/repo/src/app.ts");
  assert.equal(resolveLocalFileTarget("./docs/guide.md", "/repo", "/repo/sub"), "/repo/sub/docs/guide.md");
  assert.equal(resolveLocalFileTarget("~/notes/todo.md", "/repo"), "~/notes/todo.md");
  assert.equal(resolveLocalFileTarget("file:///tmp/my%20file.html#top", "/repo"), "/tmp/my file.html");
  assert.equal(resolveLocalFileTarget("file://other-host/tmp/file.html", "/repo"), null);
  assert.equal(resolveLocalFileTarget("https://example.com/a.md", "/repo"), null);
  assert.equal(resolveLocalFileTarget("C:\\work\\a.ts:12", "C:\\work"), "C:\\work\\a.ts");
});
