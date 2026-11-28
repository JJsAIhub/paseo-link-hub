import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile, rm, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { resolveHtmlPath } from "../server/html-browser";

test("HTML opening accepts files outside the workspace and symlinks, but rejects invalid targets", async () => {
  const temp = await mkdtemp(join(tmpdir(), "html-browser-"));
  try {
    const root = join(temp, "workspace");
    await mkdir(root);
    const html = join(root, "demo 空格.HTML");
    await writeFile(html, "<html></html>");
    assert.equal(await resolveHtmlPath(html), await realpath(html));
    assert.equal(await resolveHtmlPath("~/" + relative(homedir(), html)), await realpath(html));
    const outside = join(temp, "outside.html");
    await writeFile(outside, "outside");
    assert.equal(await resolveHtmlPath(outside), await realpath(outside));
    await symlink(outside, join(root, "link.html"));
    assert.equal(await resolveHtmlPath(join(root, "link.html")), await realpath(outside));
    await assert.rejects(resolveHtmlPath(join(root, "script.sh")), /HTML/);
    await assert.rejects(resolveHtmlPath("relative.html"), /HTML/);
    await assert.rejects(resolveHtmlPath(join(root, "missing.html")), /ENOENT/);
    await mkdir(join(root, "directory.html"));
    await assert.rejects(resolveHtmlPath(join(root, "directory.html")), /not a file/i);
  } finally {
    await rm(temp, { recursive: true });
  }
});
