import { useLingui } from "@lingui/react/macro";
import { formatFileSize } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useState } from "react";
import type { AlertButton } from "react-native";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  SettingsGroup,
  SettingsRow,
  useStackedSettings,
} from "../../../components/settings/settings-group";
import { useSideInsets } from "../../../lib/layout/side-insets";
import { findModel } from "../../../lib/local-ai/catalog/catalog-lookup";
import type { ModelState } from "../../../lib/local-ai/engine/model-state";
import type { PhoneModels } from "../../../lib/local-ai/engine/phone-engine";
import { removeLocalData } from "../../../lib/local-ai/engine/phone-engine";
import type { ModelFit } from "../../../lib/local-ai/policy/model-list";
import type { BenchmarkSummary } from "../../../lib/local-ai/release/benchmark";
import { runBenchmark } from "../../../lib/local-ai/release/benchmark";
import type { ModelAction } from "../../../lib/local-ai/screens/model-actions";
import { modelActions } from "../../../lib/local-ai/screens/model-actions";
import type { PhoneModelRow } from "../../../lib/local-ai/screens/use-phone-models";
import { reopenPhoneModels, usePhoneModels } from "../../../lib/local-ai/screens/use-phone-models";
import { native, useThemedStyles } from "../../../lib/native/native";
import { createSettingsPageStyles } from "../../../lib/settings/settings-page-styles";

/** The models that can run on this phone: download, load and remove them. Nothing here syncs. */
export default function OnThisPhone() {
  const sideInsets = useSideInsets();
  const { t, i18n } = useLingui();
  const styles = useThemedStyles(createStyles);
  const stacked = useStackedSettings();
  const { phone, opening, error, rows } = usePhoneModels();
  const size = (bytes: number) => formatFileSize(bytes, i18n.locale);
  const [benchmark, setBenchmark] = useState<{
    running: boolean;
    summary: BenchmarkSummary | null;
  }>({ running: false, summary: null });
  const modelInUse = rows.some((row) => row.state.status === "ready");

  function startBenchmark(models: PhoneModels) {
    if (benchmark.running) return;
    setBenchmark({ running: true, summary: null });
    void bestEffort(
      "benchmark the local model",
      runBenchmark({ engine: models.engine, now: Date.now }).then(
        (summary) => setBenchmark({ running: false, summary }),
        (error: unknown) => {
          setBenchmark({ running: false, summary: null });
          throw error;
        },
      ),
    );
  }

  function benchmarkDetail(summary: BenchmarkSummary | null): string | undefined {
    if (!summary) return undefined;
    if (summary.runs === 0) return t`The benchmark could not finish.`;
    const parts: string[] = [];
    if (summary.loadMs !== undefined) parts.push(t`Load ${Math.round(summary.loadMs)} ms`);
    if (summary.firstTokenMs !== undefined)
      parts.push(t`First word ${Math.round(summary.firstTokenMs)} ms`);
    if (summary.tokensPerSecond !== undefined)
      parts.push(t`${summary.tokensPerSecond.toFixed(1)} tokens/s`);
    return parts.join(" · ");
  }

  const fitLabel = (fit: ModelFit) => {
    if (fit.level === "too_large") return t`Needs a ${fit.needsRamGb} GB phone`;
    return fit.level === "runs_well" ? t`Runs well` : t`May be slow`;
  };

  function stateLabel(state: ModelState, recommended: boolean): string | undefined {
    switch (state.status) {
      case "not_installed":
        return recommended ? t`Recommended` : undefined;
      case "downloading":
        return `${Math.floor(state.progress.fraction * 100)}%`;
      case "paused":
        return state.reason === "metered"
          ? t`Waiting for Wi-Fi`
          : state.reason === "offline"
            ? t`Waiting for a connection`
            : t`Paused`;
      case "verifying":
        return t`Checking`;
      case "installed":
        return t`Downloaded`;
      case "loading":
        return t`Loading`;
      case "ready":
        return state.info.degraded ? t`In use, safer settings` : t`In use`;
      case "failed":
        switch (state.reason) {
          case "storage_full":
            return t`Not enough space`;
          case "checksum_mismatch":
          case "invalid_file":
            return t`Download damaged`;
          case "out_of_memory":
            return t`Not enough memory`;
          case "file_missing":
            return t`File missing`;
          case "load_failed":
            return t`Could not load`;
          case "download_failed":
            return t`Download failed`;
        }
    }
  }

  function startDownload(models: PhoneModels, row: PhoneModelRow, allowMetered = false) {
    const id = row.model.id;
    void bestEffort(
      "download a local model",
      (async () => {
        const decision = await models.decideDownload(id, allowMetered);
        if (decision.kind === "confirm_metered") {
          Alert.alert(t`Use cellular data?`, size(decision.bytes), [
            { text: t`Cancel`, style: "cancel" },
            { text: t`Download`, onPress: () => startDownload(models, row, true) },
          ]);
          return;
        }
        if (decision.kind === "blocked") {
          if (decision.reason === "offline") Alert.alert(t`You're offline`);
          else
            Alert.alert(
              t`Not enough space`,
              t`Free up ${size(decision.neededBytes - decision.freeBytes)} to download it.`,
            );
          return;
        }
        await models.engine.download(id, { allowMetered });
        // First use is one tap: the recommended model loads as soon as it is on the phone.
        if (
          row.recommended &&
          !models.engine.loadedModelId &&
          models.engine.stateOf(id).status === "installed"
        ) {
          await models.engine.load(id, { automatic: true });
        }
      })(),
    );
  }

  function run(models: PhoneModels, row: PhoneModelRow, action: ModelAction) {
    const { engine } = models;
    const id = row.model.id;
    switch (action) {
      case "download":
      case "resume":
        return startDownload(models, row);
      case "pause":
        return engine.pause(id);
      case "cancel_download":
        return void bestEffort("cancel a local model download", engine.cancel(id));
      case "load":
        return void bestEffort(
          "load a local model",
          engine.load(id, { automatic: row.recommended }),
        );
      case "unload":
        return void bestEffort("unload the local model", engine.unload());
      case "remove":
        return void bestEffort("remove a local model", engine.remove(id));
    }
  }

  function choose(models: PhoneModels, row: PhoneModelRow) {
    const label: Record<ModelAction, string> = {
      download: t`Download`,
      pause: t`Pause`,
      resume: t`Resume`,
      cancel_download: t`Cancel download`,
      load: t`Load`,
      unload: t`Unload`,
      remove: t`Remove`,
    };
    const destructive = new Set<ModelAction>(["cancel_download", "remove"]);
    const buttons: AlertButton[] = modelActions(row.state, row.fit.level).map((action) => ({
      text: label[action],
      style: destructive.has(action) ? "destructive" : "default",
      onPress: () => run(models, row, action),
    }));
    if (buttons.length === 0) return;
    // The licence is read before anything is fetched.
    Alert.alert(
      row.model.displayName,
      `${size(row.model.weights.sizeBytes)} · ${row.model.licence.name}`,
      [...buttons, { text: t`Cancel`, style: "cancel" }],
    );
  }

  function confirmRemoveAll(models: PhoneModels) {
    Alert.alert(t`Remove local data?`, undefined, [
      { text: t`Cancel`, style: "cancel" },
      {
        text: t`Remove`,
        style: "destructive",
        onPress: () =>
          void bestEffort(
            "remove local AI data",
            removeLocalData(models).finally(() => reopenPhoneModels()),
          ),
      },
    ]);
  }

  const crashed = phone?.recovery ? findModel(phone.catalog, phone.recovery.modelId) : undefined;

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={[styles.content, stacked && styles.compactContent]}
        contentInsetAdjustmentBehavior="automatic"
      >
        {opening ? (
          <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {t`Could not read this phone`}
          </Text>
        ) : null}
        {!opening && !error && !phone ? (
          <Text style={styles.secondary}>{t`This phone can't run local models`}</Text>
        ) : null}
        {crashed && phone?.recovery ? (
          <Text accessibilityRole="alert" style={styles.secondary}>
            {phone.recovery.demoted
              ? t`${crashed.displayName} closed the app while loading, so it is no longer picked automatically.`
              : t`${crashed.displayName} closed the app while loading. It will load with safer settings next time.`}
          </Text>
        ) : null}
        {phone ? (
          <SettingsGroup>
            {rows.map((row) => (
              <SettingsRow
                key={row.model.id}
                accessibilityRole="button"
                title={row.model.displayName}
                detail={`${size(row.model.weights.sizeBytes)} · ${fitLabel(row.fit)} · ${row.model.licence.name}`}
                value={stateLabel(row.state, row.recommended)}
                dimmed={row.fit.level === "too_large" && row.state.status === "not_installed"}
                trailing={
                  row.state.status === "verifying" || row.state.status === "loading" ? (
                    <ActivityIndicator color={native.secondaryLabel} />
                  ) : undefined
                }
                onPress={() => choose(phone, row)}
              />
            ))}
          </SettingsGroup>
        ) : null}
        {phone && (modelInUse || benchmark.running || benchmark.summary) ? (
          <SettingsGroup>
            <SettingsRow
              key="benchmark"
              accessibilityRole="button"
              title={t`Run benchmark`}
              detail={benchmarkDetail(benchmark.summary)}
              trailing={
                benchmark.running ? <ActivityIndicator color={native.secondaryLabel} /> : undefined
              }
              disabled={benchmark.running}
              onPress={() => startBenchmark(phone)}
            />
          </SettingsGroup>
        ) : null}
        {phone ? (
          <SettingsGroup>
            <SettingsRow
              key="remove"
              accessibilityRole="button"
              destructive
              title={t`Remove local data`}
              onPress={() => confirmRemoveAll(phone)}
            />
          </SettingsGroup>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    ...createSettingsPageStyles(),
    secondary: { color: native.secondaryLabel, fontSize: 15, paddingHorizontal: 16 },
  });
}
