import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createHash } from "node:crypto";

export function decodeAttachmentImage(dataUrl: string) {
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new Error("Only PNG, JPEG, GIF, and WebP images are supported.");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error("Image must be 20 MB or smaller.");
  const signatures: Record<string, boolean> = {
    png: bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    jpeg: bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    gif: /GIF8[79]a/.test(bytes.subarray(0, 6).toString("ascii")),
    webp: bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP",
  };
  if (!signatures[match[1]]) throw new Error("Image bytes do not match the declared MIME type.");
  return { bytes, extension: match[1] === "jpeg" ? "jpg" : match[1] };
}
let directory: Promise<string> | undefined;
export async function openAttachmentInPreview({ dataUrl }: { dataUrl: string }) {
  if (process.platform !== "darwin") throw new Error("Opening in Preview requires a macOS daemon host.");
  const { bytes, extension } = decodeAttachmentImage(dataUrl);
  directory ??= mkdtemp(join(tmpdir(), "paseo-image-preview-"));
  const file = join(await directory, `${createHash("sha256").update(bytes).digest("hex")}.${extension}`);
  await writeFile(file, bytes, { mode: 0o600 });
  await promisify(execFile)("/usr/bin/open", ["-b", "com.apple.Preview", file]);
  return { opened: true as const };
}
