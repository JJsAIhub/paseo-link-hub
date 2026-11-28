import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

test("client keeps settings and chat actions without contributing a workspace header", async () => {
  let actions: Record<string, unknown> | undefined;
  const registrations: string[] = [];
  const removed: string[] = [];
  const calls: unknown[] = [];
  const appsRpc = { name: "link-hub.apps" };
  const translations = { message: (key: string) => key };
  const mocks: Record<string, unknown> = {
    "react/jsx-runtime": jsxRuntime,
    "@getpaseo/plugin": { settingsRpc: () => ({ read: {} }) },
    "@getpaseo/plugin/client": {
      openExternalUrl: async () => {},
      defineTranslations: (value: unknown) => value,
      useTranslation: () => ({ t: (key: string) => key }),
    },
    "@getpaseo/plugin/client/ui": { SettingsSection: () => null },
    "react-native": { Platform: { OS: "web" }, View: () => null },
    "./client/settings": { SettingsScreen: () => null },
    "./client/link-settings": { LinkSettings: () => null },
    "./client/link-messages": { messages: translations },
    "./client/messages": { messages: translations },
    "./client/web": {
      menuCopy: {},
      install: (options: Record<string, unknown>) => {
        actions = options;
        return () => removed.push("controller");
      },
    },
    "./shared/attachment-image": { openAttachmentImage: {} },
    "./shared/file-links": { fileLinkRpc: {}, hostInfoRpc: { name: "link-hub.host" } },
    "./shared/html-browser": { openHtmlBrowser: {} },
    "./shared/preferences": { preferences: { id: "link-behavior" }, valuesSchema: {} },
    "./shared/open-with": { appsRpc },
  };
  const exports: { default?: (client: unknown) => () => void } = {};
  const compiled = ts.transpileModule(
    readFileSync(new URL("../index.client.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  );
  vm.runInNewContext(compiled.outputText, {
    exports,
    require: (name: string) => {
      assert.ok(name in mocks, `Unexpected dependency: ${name}`);
      return mocks[name];
    },
  });
  const dispose = exports.default!({
    paseo: {
      get workspaces() {
        throw new Error("Removed header must not observe workspaces");
      },
    },
    addHeaderButton() {
      throw new Error("Removed header must not be registered");
    },
    addSettingsScreen: ({ id }: { id: string }) => {
      registrations.push(id);
      return () => removed.push("settings");
    },
    addCommandCenterItem: ({ id }: { id: string }) => {
      registrations.push(id);
      return () => removed.push("command");
    },
    openSettings: (id: string) => registrations.push(id),
    rpc: async (contract: unknown, input: unknown) => {
      calls.push({ contract, input: structuredClone(input) });
      return { apps: [] };
    },
    i18n: { t: (_messages: unknown, key: string) => key },
  });
  assert.deepEqual(registrations, ["links-and-apps", "settings"]);
  assert.ok(actions);
  assert.equal(actions.apps, undefined);
  await (actions.compatibleApps as (path: string) => Promise<unknown>)("/tmp/example.html");
  assert.deepEqual(calls, [{ contract: appsRpc, input: { path: "/tmp/example.html" } }]);
  dispose();
  assert.deepEqual(removed, ["controller", "command", "settings"]);
});
