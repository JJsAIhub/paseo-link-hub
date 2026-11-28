function appRoute(path: string): boolean {
  return (
    /^\/(?:h|settings)(?:\/|$)/.test(path) ||
    /^\/(?:welcome|new|schedules|sessions|open-project|pair-scan)\/?(?:[?#].*)?$/.test(path)
  );
}

/** Decide protocol ownership before asking Paseo's file classifier. Never decode the href here. */
export function hrefKind(href: string, appUrl?: string): "web" | "local" | "passive" | "blocked" {
  const raw = href.trim();
  if (!raw || [...raw].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))
    return "blocked";
  if (/^(?:javascript|vbscript):/i.test(raw)) return "blocked";
  if (raw.startsWith("#") || raw.startsWith("//") || raw.startsWith("\\\\")) return "passive";
  // These are app navigation, even though their leading slash resembles a file.
  if (appRoute(raw)) return "passive";
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (appUrl) {
        const app = new URL(appUrl);
        if (url.origin === app.origin && appRoute(url.pathname)) return "passive";
      }
      return "web";
    } catch {
      return "blocked";
    }
  }
  if (/^file:/i.test(raw)) {
    try {
      const url = new URL(raw);
      // A named file server must never silently become a path on this daemon.
      return url.protocol === "file:" && (!url.hostname || url.hostname === "localhost") && !url.search
        ? "local"
        : "passive";
    } catch {
      return "blocked";
    }
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw) && !/^[A-Za-z]:[\\/]/.test(raw)) return "passive";
  return "local";
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function decodeWorkspaceSegment(raw: string): string {
  const segment = safeDecode(raw);
  if (!segment.startsWith("b64_")) return segment;
  const encoded = segment.slice(4);
  const padded =
    encoded.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (encoded.length % 4)) % 4);
  try {
    const binary = globalThis.atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return segment;
  }
}

export interface RouteContext {
  serverId?: string;
  workspaceId?: string;
  agentId?: string;
}

/** Extract host/workspace/agent identifiers from a Paseo client URL pathname without private modules. */
export function parseRouteContext(pathname: string): RouteContext {
  const clean = pathname.split(/[?#]/, 1)[0] ?? "";
  const host = clean.match(/^\/h\/([^/]+)(?:\/|$)/);
  if (!host?.[1]) return {};
  const serverId = safeDecode(host[1]);
  const agent = clean.match(/^\/h\/[^/]+\/agent\/([^/]+)(?:\/|$)/);
  if (agent?.[1]) return { serverId, agentId: safeDecode(agent[1]) };
  const workspace = clean.match(/^\/h\/[^/]+\/workspace\/([^/]+)(?:\/|$)/);
  if (workspace?.[1]) return { serverId, workspaceId: decodeWorkspaceSegment(workspace[1]) };
  return { serverId };
}

const FRAGMENT_SUFFIX = /#.*$/;
const COLON_POSITION_SUFFIX = /:[1-9]\d*(?::[1-9]\d*)?(?:-[1-9]\d*(?::[1-9]\d*)?)?$/;
const PAREN_POSITION_SUFFIX = /\([1-9]\d*(?:,[1-9]\d*)?(?:-[1-9]\d*(?:,[1-9]\d*)?)?\)$/;

function stripUnencodedPosition(value: string): string {
  return value
    .replace(FRAGMENT_SUFFIX, "")
    .replace(COLON_POSITION_SUFFIX, "")
    .replace(PAREN_POSITION_SUFFIX, "");
}

function normalizePosix(input: string): string {
  const parts = input.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return "/" + stack.join("/");
}

function normalizeWindows(input: string): string {
  const normalized = input.replace(/\//g, "\\");
  const drive = normalized.slice(0, 2);
  const rest = normalized.slice(2).split("\\");
  const stack: string[] = [];
  for (const part of rest) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return `${drive}\\${stack.join("\\")}`;
}

/**
 * Resolve a local file href against a workspace directory using pure string logic
 * (no Paseo private module dependency). Preserves `~/` for daemon-side expansion.
 */
export function resolveLocalFileTarget(
  href: string,
  workspaceRoot: string,
  baseDirectory?: string,
): string | null {
  if (hrefKind(href) !== "local") return null;
  const raw = href.trim();
  if (/^file:/i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.hostname && url.hostname !== "localhost") return null;
      let decoded = safeDecode(url.pathname);
      if (/^\/[A-Za-z]:\//.test(decoded)) decoded = decoded.slice(1);
      return /^[A-Za-z]:[\\/]/.test(decoded) ? normalizeWindows(decoded) : normalizePosix(decoded);
    } catch {
      return null;
    }
  }
  const stem = stripUnencodedPosition(raw).trim();
  if (!stem) return null;
  const decoded = safeDecode(stem).trim();
  if (!decoded) return null;
  if (decoded === "~" || decoded.startsWith("~/") || decoded.startsWith("~\\")) return decoded;
  if (/^[A-Za-z]:[\\/]/.test(decoded)) return normalizeWindows(decoded);
  if (decoded.startsWith("/")) return normalizePosix(decoded);
  const base = (baseDirectory ?? workspaceRoot).trim();
  if (!base) return null;
  if (/^[A-Za-z]:[\\/]/.test(base)) {
    return normalizeWindows(`${base.replace(/[\\/]+$/, "")}\\${decoded}`);
  }
  if (base.startsWith("/")) {
    return normalizePosix(`${base.replace(/\/+$/, "")}/${decoded.replace(/\\/g, "/")}`);
  }
  return null;
}
