import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking } from "react-native";
import type { PublikWallet } from "../../lib/models/publik-account";
import {
  readPublikWalletForUser,
  safePublikTopUpUrl,
} from "../../lib/models/publik-account";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function resetLabel(value: unknown, locale: string): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const date = typeof value === "number" ? new Date(value < 10_000_000_000 ? value * 1000 : value) : new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** Shows only the current plan/usage percentage; never exposes wallet amounts or the API key. */
export function PublikAccountStatus({
  userId,
  refreshKey = 0,
  onReconnect,
}: {
  userId: string;
  refreshKey?: number;
  onReconnect: () => void;
}) {
  const { t, i18n } = useLingui();
  const [wallet, setWallet] = useState<PublikWallet | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(false);
    void readPublikWalletForUser(userId).then(
      (next) => {
        if (!current) return;
        setWallet(next);
        setLoading(false);
      },
      () => {
        if (!current) return;
        setError(true);
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [userId, refreshKey]);

  if (loading) {
    return (
      <SettingsGroup label={t`publik account`}>
        <SettingsRow
          title={t`Checking publik usage`}
          trailing={<ActivityIndicator />}
        />
      </SettingsGroup>
    );
  }
  if (error) {
    return (
      <SettingsGroup label={t`publik account`}>
        <SettingsRow
          accessibilityRole="button"
          title={t`Usage unavailable`}
          detail={t`Reconnect publik to refresh account status.`}
          onPress={onReconnect}
        />
      </SettingsGroup>
    );
  }
  if (!wallet || wallet.claim_state !== "claimed") return null;

  const handle = typeof wallet.account?.handle === "string" ? wallet.account.handle : null;
  const planKind = wallet.plan?.kind;
  const balance = numeric(wallet.balance_micros) ?? 0;
  const starter = numeric(wallet.starter?.remaining_micros) ?? 0;
  const budget = numeric(wallet.week?.budget_micros) ?? 0;
  const used = numeric(wallet.used_percent);
  const status =
    planKind === "plan"
      ? (typeof wallet.plan?.label === "string" ? wallet.plan.label : t`Active plan`)
      : planKind === "pack"
        ? (typeof wallet.plan?.label === "string" ? wallet.plan.label : t`Credit pack`)
        : budget > 0
          ? t`Free trial`
          : balance > 0 || starter > 0
            ? t`Free usage available`
            : t`No usage remaining`;
  const percent = used === null ? undefined : Math.max(0, Math.min(100, Math.round(used)));
  const reset = resetLabel(wallet.week?.resets_at ?? wallet.resets_at, i18n.locale);
  const topUp = safePublikTopUpUrl(wallet.top_up_url);

  return (
    <SettingsGroup label={t`publik account`}>
      <SettingsRow
        title={handle ? `@${handle}` : t`Connected account`}
        detail={status}
        value={percent === undefined ? undefined : `${percent}% used`}
      />
      {reset ? (
        <SettingsRow title={t`Usage resets`} detail={reset} />
      ) : null}
      {wallet.smart_locked === true ? (
        <SettingsRow
          title={t`Smart tier`}
          detail={t`This tier needs a computer linked to your publik account.`}
        />
      ) : null}
      {topUp ? (
        <SettingsRow
          accessibilityRole="button"
          title={t`Manage publik usage`}
          detail={t`Opens your publik account`}
          chevron="right"
          onPress={() => {
            void Linking.openURL(topUp).catch(() => Alert.alert(t`Could not open publik`));
          }}
        />
      ) : null}
    </SettingsGroup>
  );
}
