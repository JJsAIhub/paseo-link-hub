import type { PluginServerContext } from "@getpaseo/plugin/server";
import { appsRpc, launchRpc, openWithSettings } from "./shared/open-with";
import { openAttachmentImage } from "./shared/attachment-image";
import { openAttachmentInPreview } from "./server/attachment-image";
import { fileLinkRpc, hostInfoRpc } from "./shared/file-links";
import { openHtmlBrowser } from "./shared/html-browser";
import { preferences } from "./shared/preferences";
import { launchApp, listApps, listWorkspaceApps, openInApp } from "./server/open-with";
import { actOnFileLink } from "./server/file-links";
import { openInMacBrowser, resolveHtmlPath } from "./server/html-browser";

export default function contribute(server: PluginServerContext) {
  server.handle(hostInfoRpc, () => ({ platform: process.platform }));
  server.handle(openAttachmentImage, openAttachmentInPreview);
  const settings = server.registerSettings(openWithSettings);
  server.registerSettings(preferences);
  server.handle(appsRpc, ({ path, workspaceId }, { paseo }) =>
    workspaceId ? listWorkspaceApps(settings, workspaceId, paseo) : listApps(settings, path),
  );
  server.handle(launchRpc, (input, { paseo }) => launchApp(input, settings, paseo));
  server.handle(fileLinkRpc, (input) =>
    actOnFileLink(input, (appId, path, isDirectory) =>
      openInApp(appId, path, isDirectory, settings),
    ),
  );
  server.handle(openHtmlBrowser, async ({ path }) => openInMacBrowser(await resolveHtmlPath(path)));
  return () => {};
}
