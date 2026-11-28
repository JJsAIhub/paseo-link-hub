import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import React, { act, type ReactNode } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as contract from "../shared/open-with";
import { entrySchema, mergeAppEntries, type App, type Entry } from "../shared/open-with";

test("mounted settings render the full native list and preserve draft edits across discovery, save conflicts and transport failures", async (t) => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>');
  for (const key of ["window", "document", "navigator"] as const)
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const colors = { foreground: "#eee", foregroundMuted: "#aaa", statusDanger: "#f00" };
  let discovery: ((value: { apps: App[] }) => void) | undefined;
  let currentApps: App[] = [];
  let rpc = () =>
    new Promise<{ apps: App[] }>((resolve) => {
      discovery = resolve;
    });
  const listApps = () => rpc();
  const saves: { entries: Entry[]; revision: string }[] = [];
  let commit = false;
  let savedCallbacks = 0;
  const state = {
    status: "ready",
    revision: "r1",
    saving: false,
    saveError: null as string | null,
    values: {
      entries: [
        entrySchema.parse({
          id: "custom-stored",
          name: "Stored custom",
          command: "/usr/bin/editor",
        }),
      ],
    },
    async save(values: { entries: Entry[] }, revision: string) {
      saves.push({ entries: values.entries, revision });
      if (!commit) {
        state.saveError =
          revision !== state.revision ? "Revision conflict" : "Save transport failed";
        render();
        return false;
      }
      state.values = values;
      state.revision = "r3";
      state.saveError = null;
      render();
      return true;
    },
  };
  const View = ({ children, style }: { children?: ReactNode; style?: React.CSSProperties }) => (
    <div style={style}>{children}</div>
  );
  const ui = {
    Icon: () => null,
    SettingsSection: ({
      children,
      title,
      info,
    }: {
      children: ReactNode;
      title: string;
      info: ReactNode;
    }) => (
      <section>
        <h2>{title}</h2>
        {info}
        {children}
      </section>
    ),
    SettingsCard: View,
    SettingsRow: View,
    SettingsAction: ({
      actionLabel,
      label,
      onPress,
      disabled,
    }: {
      actionLabel: string;
      label: string;
      onPress(): void;
      disabled: boolean;
    }) => (
      <button onClick={onPress} disabled={disabled}>
        {label}
        {actionLabel}
      </button>
    ),
    SettingsInput: ({
      label,
      initialValue,
      onChangeText,
      disabled,
      placeholder,
    }: {
      label: string;
      initialValue: string;
      onChangeText(value: string): void;
      disabled: boolean;
      placeholder: string;
    }) => {
      const initialText = React.useRef(initialValue);
      return (
        <label>
          {label}
          <input
            aria-label={label}
            defaultValue={initialText.current}
            disabled={disabled}
            placeholder={placeholder}
            onInput={(event) => onChangeText(event.currentTarget.value)}
          />
        </label>
      );
    },
  };
  const native = {
    View,
    Text: View,
    Image: () => null,
    Pressable: ({
      children,
      onPress,
      accessibilityRole,
      accessibilityLabel,
      disabled,
    }: {
      children: ReactNode;
      onPress(): void;
      accessibilityRole: string;
      accessibilityLabel: string;
      disabled: boolean;
    }) => (
      <div
        role={accessibilityRole}
        aria-label={accessibilityLabel}
        aria-disabled={disabled}
        onClick={disabled ? undefined : onPress}
      >
        {children}
      </div>
    ),
    Switch: ({
      value,
      onValueChange,
      disabled,
    }: {
      value: boolean;
      onValueChange(value: boolean): void;
      disabled: boolean;
    }) => (
      <input
        type="checkbox"
        checked={value}
        disabled={disabled}
        onChange={(event) => onValueChange(event.currentTarget.checked)}
      />
    ),
  };
  // Only native/SDK boundaries are replaced; React mounts the current settings source and runs its effects.
  const compiled = ts.transpileModule(
    readFileSync(new URL("../client/settings.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  const exports: { SettingsScreen?: React.ComponentType<Record<string, unknown>> } = {};
  const dependencies: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "react-native": native,
    "@getpaseo/plugin/client/ui": ui,
    "@getpaseo/plugin/client": {
      useSettings: () => state,
      useRpc: () => listApps,
      useTranslation: () => ({
        t: (key: string, values?: { count: number }) => (values ? `${values.count} apps` : key),
      }),
    },
    "../shared/open-with": contract,
    "./messages": { messages: {} },
  };
  vm.runInThisContext(`(function(require, exports) { ${compiled}\n })`)((name: string) => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  }, exports);
  const Screen = exports.SettingsScreen!;
  const root = createRoot(document.getElementById("root")!);
  function render() {
    root.render(
      <Screen
        theme={{ colors }}
        onSaved={() => {
          savedCallbacks++;
        }}
      />,
    );
  }
  const click = async (element: Element) =>
    act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find((element) =>
      element.textContent?.endsWith(label),
    )!;
  const appRow = (label: string) => document.querySelector(`[role=button][aria-label="${label}"]`)!;
  const editField = async (label: string, value: string) =>
    act(async () => {
      const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      field.value = value;
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  const editName = (name: string) => editField("name", name);
  const customApp = (entry: Entry): App => ({
    ...entry,
    defaults: { name: "", icon: "AppWindow", command: null, args: '"{path}"' },
  });
  try {
    await act(async () => render());
    assert.ok(
      button("save").disabled,
      "save waits for native identities before validating the draft",
    );
    await click(appRow("Stored custom"));
    await editName("Unsaved custom name");
    currentApps = Array.from(
      { length: 297 },
      (_, index): App => ({
        id: `mac-app:${index}`,
        name: `Native ${index}`,
        preset: "",
        enabled: true,
        icon: "AppWindow",
        command: `/Applications/Native ${index}.app`,
        args: '"{path}"',
        installed: { bundleId: `test.app.${index}`, path: `/Applications/Native ${index}.app` },
        defaults: {
          name: `Native ${index}`,
          icon: "AppWindow",
          command: `/Applications/Native ${index}.app`,
          args: '"{path}"',
        },
      }),
    );
    await act(async () => {
      discovery!({ apps: currentApps });
    });
    assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 298);
    assert.ok(appRow("Native 296"));
    assert.ok(appRow("Unsaved custom name"), "late discovery must preserve an existing edit");
    await click(appRow("Native 296"));
    await editName("Draft native name");
    const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="name"]')!;
    await editName("Draft native name 2");
    assert.equal(
      document.querySelector('input[aria-label="name"]'),
      nameInput,
      "typing must not remount the editor",
    );
    assert.ok(document.querySelector<HTMLInputElement>('input[aria-label="command"]')!.disabled);
    const row = appRow("Draft native name 2");
    await click(row.querySelector('input[type="checkbox"]')!);
    await click(row.querySelector('[aria-label="moveUp"]')!);
    rpc = async () => ({ apps: currentApps });
    await click(button("reload"));
    assert.ok(appRow("Draft native name 2"));
    assert.equal(
      appRow("Draft native name 2").querySelector<HTMLInputElement>('input[type="checkbox"]')!
        .checked,
      false,
    );
    await click(button("save"));
    assert.equal(saves[0].revision, "r1");
    assert.equal(
      saves[0].entries.find((entry) => entry.id === "mac-app:296")!.name,
      "Draft native name 2",
    );
    assert.equal(
      saves[0].entries.findIndex((entry) => entry.id === "mac-app:296"),
      296,
    );
    assert.ok(
      saves[0].entries
        .filter((entry) => entry.id.startsWith("mac-app:"))
        .every((entry) => entry.command === ""),
    );
    assert.match(document.body.textContent!, /Save transport failed/);
    assert.ok(appRow("Draft native name 2"));
    await act(async () => {
      state.revision = "r2";
      state.values = {
        entries: [
          entrySchema.parse({ id: "vscode", preset: "vscode", name: "Another client name" }),
        ],
      };
      render();
    });
    assert.ok(appRow("Draft native name 2"), "new saved revision must not remount a dirty draft");
    await click(button("save"));
    assert.equal(
      saves[1].revision,
      "r1",
      "conflict is checked against the draft's starting revision",
    );
    assert.match(document.body.textContent!, /Revision conflict/);
    assert.equal(savedCallbacks, 0);
    commit = true;
    await click(button("save"));
    assert.equal(savedCallbacks, 1, "saved menus refresh immediately");
    assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 298);
    assert.ok(appRow("Draft native name 2"));
    assert.equal(
      new Set(state.values.entries.map((entry) => entry.id)).size,
      state.values.entries.length,
    );
    assert.equal(mergeAppEntries(state.values.entries, currentApps).length, 298);
    await click(appRow("Draft native name 2"));
    await click(appRow("Draft native name 2"));
    await click(button("reset"));
    assert.equal(document.querySelector<HTMLInputElement>('input[aria-label="name"]')!.value, "");

    await t.test(
      "an unsaved deletion of a stored custom entry survives refresh and save",
      async () => {
        currentApps = [
          ...currentApps,
          customApp(state.values.entries.find((entry) => entry.id === "custom-stored")!),
        ];
        await click(appRow("Unsaved custom name"));
        await click(button("remove"));
        assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 297);
        assert.ok(
          state.values.entries.some((entry) => entry.id === "custom-stored"),
          "the server still has the entry before saving",
        );
        await click(button("reload"));
        assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 297);
        assert.equal(
          appRow("Unsaved custom name"),
          null,
          "a stale app response must not resurrect the deleted entry",
        );
        await click(button("save"));
        assert.ok(!saves.at(-1)!.entries.some((entry) => entry.id === "custom-stored"));
        assert.equal(
          document.querySelectorAll('input[type="checkbox"]').length,
          297,
          "post-save reconciliation must also honor the deletion",
        );
      },
    );

    await t.test(
      "deleting a custom entry while discovery is pending survives the old stored response",
      async () => {
        await click(button("add"));
        await editName("Pending custom");
        await editField("command", "/usr/bin/editor");
        await click(button("save"));
        const custom = state.values.entries.find((entry) => entry.name === "Pending custom")!;
        assert.ok(custom, "the second entry was explicitly saved before refreshing");
        currentApps = [...currentApps, customApp(custom)];
        let pending: ((value: { apps: App[] }) => void) | undefined;
        rpc = () =>
          new Promise((resolve) => {
            pending = resolve;
          });
        await click(button("reload"));
        assert.ok(pending);
        assert.ok(button("save").disabled);
        await click(button("remove"));
        assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 297);
        await act(async () => {
          pending!({ apps: currentApps });
        });
        assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 297);
        assert.equal(appRow("Pending custom"), null);
        assert.equal(
          appRow("Unsaved custom name"),
          null,
          "earlier deletions also remain excluded from later stale responses",
        );
        await click(button("save"));
        assert.ok(
          !saves
            .at(-1)!
            .entries.some((entry) => entry.id === custom.id || entry.id === "custom-stored"),
        );
        assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 297);
      },
    );

    await t.test(
      "a clean draft adopts an external revision and rebuilds the open uncontrolled fields",
      async () => {
        await click(appRow("Native 0"));
        const previous = document.querySelector<HTMLInputElement>('input[aria-label="name"]')!;
        assert.equal(previous.value, "Native 0");
        await act(async () => {
          state.revision = "external-clean";
          state.values = {
            entries: state.values.entries.map((entry) =>
              entry.id === "mac-app:0"
                ? { ...entry, name: "External native name", icon: "Rocket" }
                : entry,
            ),
          };
          render();
        });
        const updated = document.querySelector<HTMLInputElement>('input[aria-label="name"]')!;
        assert.notEqual(
          updated,
          previous,
          "host SettingsInput holds its initial text until remounted",
        );
        assert.equal(updated.value, "External native name");
        assert.equal(
          document.querySelector<HTMLInputElement>('input[aria-label="icon"]')!.value,
          "Rocket",
        );
        assert.ok(appRow("External native name"));
        await editName("Edited after external revision");
        assert.equal(
          document.querySelector('input[aria-label="name"]'),
          updated,
          "typing after the update must retain the same input",
        );
        await click(button("save"));
        assert.equal(saves.at(-1)!.revision, "external-clean");
        assert.equal(
          saves.at(-1)!.entries.find((entry) => entry.id === "mac-app:0")!.name,
          "Edited after external revision",
        );
      },
    );

    await t.test(
      "a dirty draft retains its open fields and starting revision when an external revision arrives",
      async () => {
        const startingRevision = state.revision;
        const input = document.querySelector<HTMLInputElement>('input[aria-label="name"]')!;
        await editName("Unsaved local name");
        await act(async () => {
          state.revision = "external-dirty";
          state.values = {
            entries: state.values.entries.map((entry) =>
              entry.id === "mac-app:0"
                ? { ...entry, name: "Other client name", icon: "Code" }
                : entry,
            ),
          };
          render();
        });
        assert.equal(document.querySelector('input[aria-label="name"]'), input);
        assert.equal(input.value, "Unsaved local name");
        assert.equal(
          document.querySelector<HTMLInputElement>('input[aria-label="icon"]')!.value,
          "Rocket",
        );
        assert.ok(appRow("Unsaved local name"));
        assert.equal(appRow("Other client name"), null);
        commit = false;
        await click(button("save"));
        assert.equal(saves.at(-1)!.revision, startingRevision);
        assert.equal(
          saves.at(-1)!.entries.find((entry) => entry.id === "mac-app:0")!.name,
          "Unsaved local name",
        );
        assert.match(document.body.textContent!, /Revision conflict/);
        assert.equal(document.querySelector('input[aria-label="name"]'), input);
        assert.equal(input.value, "Unsaved local name");
      },
    );
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
