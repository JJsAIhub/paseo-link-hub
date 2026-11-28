import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { resolveDaemonPath } from "./file-links";

const execute = promisify(execFile);

export async function resolveHtmlPath(path: string) {
  // Home expansion belongs to the daemon, just as it does for file actions.
  if (path === "~" || path.startsWith("~/")) path = resolveDaemonPath(path);
  if (!isAbsolute(path) || ![".html", ".htm"].includes(extname(path).toLowerCase())) {
    throw new Error("Expected an absolute path to a local HTML file.");
  }
  const file = await realpath(path);
  if (!(await stat(file)).isFile()) throw new Error("Target path is not a file.");
  return file;
}

export async function openInMacBrowser(path: string) {
  if (process.platform !== "darwin") throw new Error("Opening HTML in the system browser requires a macOS host.");
  const { stdout } = await execute("/usr/bin/osascript", [
    "-l",
    "JavaScript",
    "-e",
    "ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('https://example.com')).path.js",
  ]);
  await execute("/usr/bin/open", ["-g", "-a", stdout.trim(), path]);
  return { opened: true as const };
}
