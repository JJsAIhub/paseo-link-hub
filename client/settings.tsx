import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Pressable, Switch, Text, View } from "react-native";
import {
  useRpc,
  useSettings,
  useTranslation,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  Icon,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
} from "@getpaseo/plugin/client/ui";
import {
  appsRpc,
  mergeAppEntries,
  openWithSettings,
  type App,
  type Entry,
} from "../shared/open-with";
import { messages } from "./messages";

type Props = PluginSurfaceProps & { onSaved?(): void | Promise<void> };

export function SettingsScreen(props: Props) {
  const state = useSettings(openWithSettings);
  const { t } = useTranslation(messages);
  const c = props.theme.colors;
  if (state.status !== "ready") {
    return (
      <View style={{ padding: 24, gap: 12 }}>
        <Text style={{ color: state.status === "loading" ? c.foregroundMuted : c.statusDanger }}>
          {state.status === "loading" ? t("loading") : state.error}
        </Text>
        {state.status !== "loading" && (
          <SettingsCard>
            <SettingsAction
              label={t("reload")}
              actionLabel={t("reload")}
              onPress={() => void state.reload()}
            />
            {state.status === "invalid" && (
              <SettingsAction
                label={t("restoreDefaults")}
                actionLabel={t("reset")}
                onPress={() => void state.reset()}
              />
            )}
          </SettingsCard>
        )}
      </View>
    );
  }
  return (
    <Editor
      {...props}
      stored={state.values.entries}
      revision={state.revision}
      saving={state.saving}
      saveError={state.saveError}
      save={(entries, revision) => state.save({ entries }, revision)}
    />
  );
}

function Editor({
  theme,
  stored,
  revision,
  saving,
  saveError,
  save,
  onSaved,
}: Props & {
  stored: Entry[];
  revision: string;
  saving: boolean;
  saveError: string | null;
  save(entries: Entry[], revision: string): Promise<boolean>;
}) {
  const { t } = useTranslation(messages);
  const c = theme.colors;
  const listApps = useRpc(appsRpc);
  const [draft, setDraft] = useState(stored);
  const [baseRevision, setBaseRevision] = useState(revision);
  const [dirty, setDirty] = useState(false);
  const [apps, setApps] = useState<Map<string, App>>(new Map());
  const [editing, setEditing] = useState<string | null>(null);
  const [fieldVersion, setFieldVersion] = useState(0);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const deletedIds = useRef(new Set<string>());

  useEffect(() => {
    if (dirty) return;
    setBaseRevision(revision);
    setDraft(mergeAppEntries(stored, [...apps.values()], deletedIds.current));
  }, [revision, stored, dirty, apps]);

  const loadApps = useCallback(() => {
    const version = ++request.current;
    setLoading(true);
    setError("");
    void listApps({})
      .then((result) => {
        if (version !== request.current) return;
        setApps(new Map(result.apps.map((app) => [app.id, app])));
        setDraft((current) => mergeAppEntries(current, result.apps, deletedIds.current));
      })
      .catch((error: unknown) => {
        if (version === request.current)
          setError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (version === request.current) setLoading(false);
      });
  }, [listApps]);
  useEffect(() => {
    loadApps();
    return () => {
      request.current++;
    };
  }, [loadApps]);

  const change = (next: Entry[]) => {
    setDraft(next);
    setDirty(true);
    setSaved(false);
    setError("");
  };
  const patch = (id: string, fields: Partial<Entry>) =>
    change(draft.map((entry) => (entry.id === id ? { ...entry, ...fields } : entry)));
  const move = (index: number, by: number) => {
    const next = [...draft];
    const [entry] = next.splice(index, 1);
    next.splice(index + by, 0, entry!);
    change(next);
  };
  const add = () => {
    const id = `custom-${Date.now().toString(36)}`;
    change([
      ...draft,
      { id, preset: "", name: "", icon: "", command: "", args: "", enabled: true },
    ]);
    setEditing(id);
  };

  const saveNow = async () => {
    if (
      draft.some(
        (entry) => !entry.preset && !entry.id.startsWith("mac-app:") && !entry.command.trim(),
      )
    ) {
      setError(t("commandRequired"));
      return;
    }
    const entries = draft.map((entry) =>
      entry.id.startsWith("mac-app:") && !entry.name
        ? { ...entry, name: apps.get(entry.id)?.defaults.name ?? "" }
        : entry,
    );
    if (await save(entries, baseRevision)) {
      setDirty(false);
      try {
        await onSaved?.();
        setSaved(true);
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
      }
    }
  };

  const iconButton = (name: string, label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{ padding: 6, opacity: disabled ? 0.3 : 1 }}
    >
      <Icon name={name} size={16} color={c.foregroundMuted} />
    </Pressable>
  );

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection
        title={t("apps")}
        info={
          <Text style={{ color: c.foregroundMuted }}>
            {loading ? t("loading") : t("appCount", { count: apps.size })}
          </Text>
        }
      >
        <SettingsCard>
          {draft.map((entry, index) => {
            const app = apps.get(entry.id);
            const name =
              entry.name || app?.defaults.name || entry.command || app?.name || t("newApp");
            const open = editing === entry.id;
            return (
              <View key={entry.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={name}
                  disabled={saving}
                  onPress={() => setEditing(open ? null : entry.id)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                  }}
                >
                  {app?.image ? (
                    <Image source={{ uri: app.image }} style={{ width: 20, height: 20 }} />
                  ) : (
                    <Icon
                      name={entry.icon || app?.icon || "AppWindow"}
                      size={20}
                      color={c.foreground}
                    />
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: c.foreground, fontWeight: "500" }} numberOfLines={1}>
                      {name}
                    </Text>
                    {app && (
                      <Text style={{ color: c.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                        {app.command ?? t("notFound")}
                      </Text>
                    )}
                  </View>
                  {iconButton(
                    "ChevronUp",
                    t("moveUp"),
                    () => move(index, -1),
                    saving || index === 0,
                  )}
                  {iconButton(
                    "ChevronDown",
                    t("moveDown"),
                    () => move(index, 1),
                    saving || index === draft.length - 1,
                  )}
                  <Switch
                    value={entry.enabled}
                    disabled={saving}
                    onValueChange={(enabled) => patch(entry.id, { enabled })}
                  />
                </Pressable>
                {open && (
                  <EntryFields
                    key={`${entry.id}:${baseRevision}:${fieldVersion}`}
                    entry={entry}
                    app={app}
                    disabled={saving}
                    patch={(fields) => patch(entry.id, fields)}
                    reset={() => {
                      patch(entry.id, { name: "", command: "", args: "", icon: "" });
                      setFieldVersion((version) => version + 1);
                    }}
                    remove={() => {
                      deletedIds.current.add(entry.id);
                      change(draft.filter((e) => e.id !== entry.id));
                      setEditing(null);
                    }}
                  />
                )}
              </View>
            );
          })}
          <SettingsAction label="" actionLabel={t("add")} onPress={add} disabled={saving} />
          <SettingsAction
            label=""
            actionLabel={t("reload")}
            onPress={loadApps}
            disabled={loading || saving}
          />
        </SettingsCard>
      </SettingsSection>
      {(error || saveError) && <Text style={{ color: c.statusDanger }}>{error || saveError}</Text>}
      <SettingsCard>
        <SettingsAction
          label={saved ? t("saved") : ""}
          actionLabel={t("save")}
          disabled={saving || loading}
          onPress={() => void saveNow()}
        />
      </SettingsCard>
    </View>
  );
}

function EntryFields({
  entry,
  app,
  disabled,
  patch,
  reset,
  remove,
}: {
  entry: Entry;
  app: App | undefined;
  disabled: boolean;
  patch(fields: Partial<Entry>): void;
  reset(): void;
  remove(): void;
}) {
  const { t } = useTranslation(messages);
  const defaults = app?.defaults;
  const native = entry.id.startsWith("mac-app:");
  return (
    <View>
      <SettingsInput
        label={t("name")}
        disabled={disabled}
        initialValue={entry.name}
        placeholder={defaults?.name}
        onChangeText={(name) => patch({ name })}
      />
      <SettingsInput
        label={t("command")}
        disabled={disabled || native}
        initialValue={entry.command}
        placeholder={
          defaults?.command ??
          (entry.preset || native ? t("notFound") : "C:\\Program Files\\App\\App.exe")
        }
        onChangeText={(command) => patch({ command })}
      />
      {!native && (
        <SettingsInput
          label={t("args")}
          disabled={disabled}
          hint={t("argsHint")}
          initialValue={entry.args}
          placeholder={defaults?.args ?? '"{path}"'}
          onChangeText={(args) => patch({ args })}
        />
      )}
      <SettingsInput
        label={t("icon")}
        disabled={disabled}
        hint={t("iconHint")}
        initialValue={entry.icon}
        placeholder={defaults?.icon ?? "AppWindow"}
        onChangeText={(icon) => patch({ icon })}
      />
      <SettingsRow label="">
        {entry.preset || native ? (
          <SettingsAction label="" actionLabel={t("reset")} disabled={disabled} onPress={reset} />
        ) : (
          <SettingsAction label="" actionLabel={t("remove")} onPress={remove} disabled={disabled} />
        )}
      </SettingsRow>
    </View>
  );
}
