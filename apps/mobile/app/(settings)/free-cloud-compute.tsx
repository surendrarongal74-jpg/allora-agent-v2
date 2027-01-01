import { useLingui } from "@lingui/react/macro";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { Linking, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { openModelConnection } from "../../lib/models/model-connection-request";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { settingsTarget } from "../../lib/query/settings-target";

const KAGGLE_NOTEBOOK_URL =
  "https://github.com/surendrarongal74-jpg/allora-agent-v2/blob/main/kaggle/allora-deepseek-kaggle.ipynb";
const COLAB_RULES_URL = "https://research.google.com/colaboratory/faq.html";
const MODAL_GUIDE_URL = "https://modal.com/docs/guide/webhooks";
const RUNPOD_GUIDE_URL = "https://docs.runpod.io/serverless/overview";
const VAST_GUIDE_URL = "https://docs.vast.ai/documentation/serverless/overview";

export default function FreeCloudCompute() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { spaceId, makeDefault } = useLocalSearchParams<{ spaceId?: string; makeDefault?: string }>();
  const target = useMemo(() => settingsTarget(spaceId), [spaceId]);

  useScreenHeader({ title: t`Cloud GPU runtimes` });

  function connectEndpoint() {
    const requestId = openModelConnection({
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      credentialId: null,
      makeDefault: makeDefault === "true",
      target,
    });
    router.push({ pathname: "/model-connection", params: { requestId } });
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <Text style={styles.intro}>
          {t`Run models on remote GPUs. Your phone only sends requests and displays responses; model files stay on the cloud machine.`}
        </Text>

        <SettingsGroup
          label={t`Kaggle GPU · Experimental free option`}
          footer={t`Temporary sessions and limited quotas. This is not always-on hosting; the endpoint URL can change after a restart.`}
        >
          <SettingsRow
            title={t`Open the ALLORA Kaggle notebook`}
            detail={t`Import it into Kaggle, enable an available GPU, and run the setup cells.`}
            chevron="right"
            onPress={() => void Linking.openURL(KAGGLE_NOTEBOOK_URL)}
          />
        </SettingsGroup>

        <SettingsGroup
          label={t`Google Colab · Notebook experiments`}
          footer={t`Free runtimes are temporary and restricted. Do not treat them as guaranteed or persistent inference servers. Only expose an endpoint when your runtime and account terms permit it.`}
        >
          <SettingsRow
            title={t`Read Colab usage limits`}
            detail={t`Review current runtime restrictions before using Colab with a remote app.`}
            chevron="right"
            onPress={() => void Linking.openURL(COLAB_RULES_URL)}
          />
        </SettingsGroup>

        <SettingsGroup label={t`Managed and marketplace GPU providers`}>
          <SettingsRow title={t`Modal serverless GPU`} detail={t`Deploy a managed endpoint that can scale down when idle.`} chevron="right" onPress={() => void Linking.openURL(MODAL_GUIDE_URL)} />
          <SettingsRow title={t`RunPod serverless GPU`} detail={t`Deploy a serverless worker or compatible model endpoint.`} chevron="right" onPress={() => void Linking.openURL(RUNPOD_GUIDE_URL)} />
          <SettingsRow title={t`Vast.ai GPU marketplace`} detail={t`Choose a GPU host and deploy your own model server.`} chevron="right" onPress={() => void Linking.openURL(VAST_GUIDE_URL)} />
        </SettingsGroup>

        <SettingsGroup
          label={t`Connect to ALLORA`}
          footer={t`Provider sign-in and GPU provisioning happen on the provider's website. Never paste a provider password here. After you have an OpenAI-compatible endpoint, enter its URL, API key, and model ID. Keep credentials private and set spending limits.`}
        >
          <SettingsRow
            title={t`Connect model endpoint`}
            detail={t`Add the server URL, API key, and model ID from your cloud runtime.`}
            chevron="right"
            onPress={connectEndpoint}
          />
        </SettingsGroup>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: native.page,
    },
    content: {
      width: "100%",
      padding: 20,
      gap: 24,
      paddingBottom: 40,
    },
    intro: {
      color: native.secondaryLabel,
      fontSize: 14,
      lineHeight: 21,
    },
  });
}
