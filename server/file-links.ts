import { execFile, spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { isAbsolute, posix, resolve } from "node:path";
import { homedir } from "node:os";
import { promisify } from "node:util";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { fileLinkRpc } from "../shared/file-links";
import type { OpenResult } from "./open-with";
import { shareLocalFile, type ShareMode } from "./share";

const execute = promisify(execFile);
export interface Command {
  executable: string;
  args: string[];
  verbatim?: boolean;
  check?: boolean;
}

/** The native classifier leaves ~/ paths literal. Only the daemon knows its own home. */
export function resolveDaemonPath(path: string, home = homedir()): string {
  if (
    path === "~" ||
    path.startsWith("~/") ||
    (process.platform === "win32" && path.startsWith("~\\"))
  ) {
    path = resolve(home, path.slice(2));
  }
  if (!isAbsolute(path) || /^[/\\]{2}/.test(path) || path.includes("\0")) {
    throw new Error("Expected an absolute path on the daemon host.");
  }
  return path;
}

export function buildCommands(
  action: "reveal" | "open",
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): Command[] {
  if (platform === "win32") {
    // explorer.exe needs the quotes inside the `/select,` argument, so pass it verbatim.
    const quoted = `"${filePath}"`;
    return [
      {
        executable: "explorer.exe",
        args: [action === "reveal" ? `/select,${quoted}` : quoted],
        verbatim: true,
      },
    ];
  }
  if (platform === "darwin") {
    return [
      { executable: "/usr/bin/open", args: action === "reveal" ? ["-R", filePath] : [filePath] },
    ];
  }
  if (action === "open") {
    return [{ executable: "xdg-open", args: [filePath] }];
  }
  // Most Linux file managers select items through this D-Bus call. Others get the parent folder.
  const uri = "file://" + filePath.split("/").map(encodeURIComponent).join("/");
  return [
    {
      executable: "dbus-send",
      args: [
        "--session",
        "--print-reply",
        "--dest=org.freedesktop.FileManager1",
        "/org/freedesktop/FileManager1",
        "org.freedesktop.FileManager1.ShowItems",
        `array:string:${uri}`,
        "string:",
      ],
      check: true,
    },
    { executable: "xdg-open", args: [posix.dirname(filePath)] },
  ];
}

function run(command: Command): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      detached: !command.check,
      stdio: "ignore",
      shell: false,
      windowsVerbatimArguments: command.verbatim === true,
    });
    child.once("error", reject);
    if (command.check) {
      child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
      return;
    }
    // explorer.exe exits with code 1 even on success, so only a spawn failure counts.
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

async function runFirst(commands: Command[]): Promise<void> {
  let failure: unknown;
  for (const command of commands) {
    try {
      return await run(command);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

/** File URLs on the macOS daemon pasteboard, not image pixels or a client-side download. */
export async function copyFileToClipboard(path: string) {
  if (process.platform !== "darwin") throw new Error("Copy file requires a macOS daemon host.");
  await execute("/usr/bin/osascript", [
    "-l",
    "JavaScript",
    "-e",
    `
    ObjC.import('AppKit');
    function run(argv) {
      const url = $.NSURL.fileURLWithPath($(argv[0]));
      const pasteboard = $.NSPasteboard.generalPasteboard;
      pasteboard.clearContents;
      if (!pasteboard.writeObjects($.NSArray.arrayWithObject(url))) {
        throw new Error('Could not copy the file to the clipboard.');
      }
    }
  `,
    "--",
    path,
  ]);
}

export async function actOnFileLink(
  input: RpcInput<typeof fileLinkRpc>,
  openApp: (id: string, path: string, isDirectory: boolean) => Promise<OpenResult>,
  shareFile: (path: string, mode: ShareMode) => Promise<void> = shareLocalFile,
): Promise<RpcOutput<typeof fileLinkRpc>> {
  // RPC boundary: expand only the home prefix. Never decode or strip source positions again.
  let path: string;
  try {
    path = resolveDaemonPath(input.path);
  } catch {
    return {
      ok: false,
      reason: "invalid",
      message: "Expected an absolute path on the daemon host.",
    };
  }
  let isDirectory: boolean;
  try {
    isDirectory = (await stat(path)).isDirectory();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      ok: false,
      reason: code === "ENOENT" || code === "ENOTDIR" ? "not-found" : "failed",
      path,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  if (input.action === "app") {
    if (!input.appId) return { ok: false, reason: "unknown-app" };
    const result = await openApp(input.appId, path, isDirectory);
    if (!result.ok) return result;
  } else if (input.action === "share" || input.action === "airdrop") {
    if (isDirectory) {
      return { ok: false, reason: "failed", message: "Only files can be shared." };
    }
    try {
      await shareFile(path, input.action === "airdrop" ? "airdrop" : "picker");
    } catch (error) {
      return {
        ok: false,
        reason: "failed",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  } else if (input.action !== "resolve") {
    try {
      if (input.action === "copy-file") await copyFileToClipboard(path);
      else {
        const commands = buildCommands(input.action, path);
        if (process.platform === "darwin") await execute(commands[0].executable, commands[0].args);
        else await runFirst(commands);
      }
    } catch (error) {
      return {
        ok: false,
        reason: "failed",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return { ok: true, path, isDirectory };
}
