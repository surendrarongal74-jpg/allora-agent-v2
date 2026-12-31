import { useLingui } from "@lingui/react/macro";
import { OPENAI_COMPATIBLE_PROVIDER_ID, type ThinkingLevel } from "@rakazo/contracts";
import { botModelPick, botModelState, modelOptionKey } from "@rakazo/core";
import { localizeModelEntry } from "@rakazo/i18n/model-provider";
import { thinkingLevelLabel } from "@rakazo/i18n/thinking-level";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, View } from "react-native";
import { ModelPickerList } from "../components/models/model-picker-list";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { MenuPicker } from "../components/ui/menu-picker";
import { Checkmark } from "../components/ui/row-accessories";
import { errorText } from "../lib/api/user-error";
import { executionModeChoice, localChatModelChoice } from "../lib/local-ai/chat/chat-preferences";
import type { ExecutionMode } from "../lib/local-ai/chat/execution-mode";
import { useExecutionMode, useLocalChatModel } from "../lib/local-ai/chat/use-local-chat";
import { isInstalled } from "../lib/local-ai/engine/model-state";
import { localAiEnabled } from "../lib/local-ai/release/feature-flag";
import { usePhoneModels } from "../lib/local-ai/screens/use-phone-models";
import { rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

/** A chat's model and thinking, opened from the composer; each change saves at once. */
export default function ChatModelScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const botRead = rpcQuery("bots/get", { botId });
  const bot = useScreenQuery(botRead);
  const me = useScreenQuery(rpcQuery("me"));
  const catalog = useScreenQuery(rpcQuery("models/list"));
  const credentials = useScreenQuery(rpcQuery("models/credentials"));
  const save = useSave({
    // A model pick also resets thinking; a thinking pick sends only the level.
    save: (patch: { modelKey?: string; thinkingLevel: ThinkingLevel | null }, send) =>
      send("bots/update", {
        botId,
        ...(patch.modelKey === undefined
          ? { thinkingLevel: patch.thinkingLevel }
          : botModelPick(patch.modelKey)),
      }),
    // The chat's chip and the bot's settings read the bot again.
    stale: [botRead.queryKey],
    onFailed: (error) => Alert.alert(errorText(error, t`Could not change the model`)),
  });

  const ready = bot.data && me.data && catalog.data && credentials.data;
  const savedKey =
    bot.data?.modelProvider && bot.data.modelId
      ? modelOptionKey(bot.data.modelProvider, bot.data.modelId)
      : "";
  const pendingKey = save.pending ? save.input?.modelKey : undefined;
  const state = ready
    ? botModelState({
        credentials: credentials.data,
        catalog: catalog.data.map(localizeModelEntry),
        me: me.data,
        modelKey: pendingKey ?? savedKey,
      })
    : null;
  const choices = state?.choices ?? null;
  // The level in use: the saved one, or the model's default while none is saved.
  const thinking =
    (save.pending ? save.input?.thinkingLevel : bot.data?.thinkingLevel) ??
    state?.defaultThinkingLevel;
  const failure = bot.error ?? me.error ?? catalog.error ?? credentials.error;
  // With no provider connected there is nothing to switch to, so the sheet offers a connection.
  const connectable = Boolean(state?.nothingConnected);
  const publikConnected = Boolean(credentials.data?.some((credential) => credential.provider === OPENAI_COMPATIBLE_PROVIDER_ID && credential.baseUrl === "https://publikhq.com/api/v1"));
  const local = useLocalModelSection();

  return (
    <ModelPickerList
      latestOnly
      choices={choices}
      selectedKey={state?.shownKey ?? ""}
      error={failure && !choices ? errorText(failure, t`Could not load model settings`) : null}
      onSelect={(choice) => {
        const modelKey = state?.savedModelKey(choice.key);
        if (!state || modelKey === state.selectedModelKey) return;
        // A new model starts on its own default thinking, as it does from the bot's settings.
        save.run({ modelKey, thinkingLevel: null });
      }}
      header={
        state?.thinkingLevels.length || connectable || local ? (
          <View style={{ marginBottom: 20, gap: 20 }}>
            {local}
            <SettingsGroup label={t`Publik models`}>
              <SettingsRow
                accessibilityRole="button"
                chevron={publikConnected ? undefined : "right"}
                title={publikConnected ? t`Publik connected` : t`Sign in with publik to use Publik models`}
                detail={publikConnected ? t`Publik models are available in the Cloud model list.` : t`Connect your optional publik account to unlock its model tiers.`}
                onPress={publikConnected ? undefined : () => router.push("/models")}
              />
            </SettingsGroup>
            {state?.thinkingLevels.length ? (
              <SettingsGroup label={t`Thinking`}>
                <MenuPicker
                  label={t`Thinking`}
                  showLabel={false}
                  disabled={save.pending}
                  choices={state.thinkingLevels.map((level) => ({
                    key: level,
                    label: thinkingLevelLabel(level),
                  }))}
                  value={thinking ?? ""}
                  onChange={(level) =>
                    save.run({ thinkingLevel: state.savedThinkingLevel(level as ThinkingLevel) })
                  }
                />
              </SettingsGroup>
            ) : null}
            {connectable ? (
              <SettingsGroup>
                <SettingsRow
                  accessibilityRole="button"
                  chevron="right"
                  onPress={() => router.push("/models")}
                  title={t`Connect a model`}
                />
              </SettingsGroup>
            ) : null}
          </View>
        ) : undefined
      }
    />
  );
}

/** Where answers run, and the phone's model for local answers. Absent where local AI cannot run. */
function useLocalModelSection() {
  const { t } = useLingui();
  const router = useRouter();
  const { phone, rows } = usePhoneModels();
  const mode = useExecutionMode();
  const selected = useLocalChatModel();
  if (!phone || !localAiEnabled()) return null;
  const installed = rows.filter((row) => isInstalled(row.state));
  const modes: { key: ExecutionMode; label: string }[] = [
    { key: "cloud", label: t`Cloud` },
    { key: "local", label: t`Local` },
    { key: "hybrid", label: t`Hybrid` },
  ];
  return (
    <>
      <SettingsGroup label={t`Runs on`}>
        <MenuPicker
          label={t`Runs on`}
          showLabel={false}
          choices={modes}
          value={mode}
          onChange={(key) => {
            const next = modes.find((choice) => choice.key === key)?.key;
            if (next) void bestEffort("save the chat mode", executionModeChoice.set(next));
          }}
        />
      </SettingsGroup>
      {mode === "cloud" ? null : (
        <SettingsGroup label={t`Local models`}>
          {installed.length ? (
            installed.map((row) => (
              <SettingsRow
                key={row.model.id}
                accessibilityRole="button"
                accessibilityState={{ selected: row.model.id === selected }}
                title={row.model.displayName}
                trailing={row.model.id === selected ? <Checkmark /> : undefined}
                onPress={() =>
                  void bestEffort(
                    "save the local chat model",
                    localChatModelChoice.set(row.model.id),
                  )
                }
              />
            ))
          ) : (
            <SettingsRow
              accessibilityRole="button"
              chevron="right"
              title={t`Download a model`}
              onPress={() => router.push("/on-this-phone")}
            />
          )}
        </SettingsGroup>
      )}
    </>
  );
}
