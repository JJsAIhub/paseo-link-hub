import { settingsRpc } from "@getpaseo/plugin";
import {
  openExternalUrl,
  type PluginClientContext,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { defineTranslations, useTranslation } from "@getpaseo/plugin/client";
import { SettingsSection } from "@getpaseo/plugin/client/ui";
import { Platform, View } from "react-native";
import { SettingsScreen } from "./client/settings";
import { LinkSettings } from "./client/link-settings";
import { messages } from "./client/link-messages";
import { messages as uiMessages } from "./client/messages";
import { install, menuCopy } from "./client/web";
import { openAttachmentImage } from "./shared/attachment-image";
import { fileLinkRpc, hostInfoRpc } from "./shared/file-links";
import { openHtmlBrowser } from "./shared/html-browser";
import { preferences, valuesSchema } from "./shared/preferences";
import { appsRpc } from "./shared/open-with";

const menuMessages = defineTranslations({ resources: menuCopy });
const SETTINGS_ID = "links-and-apps";

export default function contribute(client: PluginClientContext) {
  const controller = install({
    isWeb: Platform.OS === "web",
    ownServerId: async () => (await client.paseo.hosts.list()).self.serverId,
    hostPlatform: async () => (await client.rpc(hostInfoRpc, {})).platform,
    async loadWorkspaces() {
      const workspaces = new Map<string, string>();
      const agents = new Map<string, string>();
      const listed = await client.paseo.workspaces.list();
      for (const ws of listed.entries) {
        if (ws.id && ws.workspaceDirectory) workspaces.set(ws.id, ws.workspaceDirectory);
      }
      try {
        const listedAgents = await client.paseo.agents.list();
        for (const entry of listedAgents.entries) {
          if (entry.agent.id && entry.agent.workspaceId) {
            agents.set(entry.agent.id, entry.agent.workspaceId);
          } else if (entry.agent.id && entry.agent.cwd) {
            workspaces.set(`agent:${entry.agent.id}`, entry.agent.cwd);
            agents.set(entry.agent.id, `agent:${entry.agent.id}`);
          }
        }
      } catch {
        // Agent list is optional when workspace routes already include workspaceId.
      }
      return { workspaces, agents };
    },
    async readPreferences() {
      const result = await client.rpc(settingsRpc(preferences.id).read, {});
      if (result.status !== "ready") throw new Error(result.error);
      return valuesSchema.parse(result.values);
    },
    openExternal: openExternalUrl,
    openAttachment: (dataUrl) => client.rpc(openAttachmentImage, { dataUrl }),
    openHtml: ({ path }) => client.rpc(openHtmlBrowser, { path }),
    fileAction: (input) => client.rpc(fileLinkRpc, input),
    compatibleApps: async (path) => (await client.rpc(appsRpc, { path })).apps,
    openSettings: () => client.openSettings(SETTINGS_ID),
    label: (key) => client.i18n.t(menuMessages, key),
    errorText: () => ({
      failure: client.i18n.t(messages, "failure"),
      dismiss: client.i18n.t(messages, "dismiss"),
    }),
  });
  const Settings = (props: PluginSurfaceProps) => {
    const { t } = useTranslation(messages);
    return (
      <View style={{ gap: 24 }}>
        <SettingsSection title={t("title")}>
          <LinkSettings />
        </SettingsSection>
        <SettingsScreen {...props} />
      </View>
    );
  };
  const removeSettings = client.addSettingsScreen({
    id: SETTINGS_ID,
    title: uiMessages.message("settings"),
    icon: "SquareArrowOutUpRight",
    Component: Settings,
  });
  const removeCommand = client.addCommandCenterItem({
    id: "settings",
    title: messages.message("command"),
    icon: "Navigation",
    context: "global",
    onSelect: ({ openSettings }) => openSettings(SETTINGS_ID),
  });
  return () => {
    controller();
    removeCommand();
    removeSettings();
  };
}
