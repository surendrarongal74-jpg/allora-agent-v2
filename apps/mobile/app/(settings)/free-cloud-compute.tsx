import { useLingui } from "@lingui/react/macro";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { Linking, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { NativeActionButton } from "../../components/native/native-action-button";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { openModelConnection } from "../../lib/models/model-connection-request";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { settingsTarget } from "../../lib/query/settings-target";

const KAGGLE_NOTEBOOK_URL =
  "https://github.com/surendrarongal74-jpg/allora-agent-v2/blob/main/kaggle/allora-deepseek-kaggle.ipynb";
const COLAB_RULES_URL = "https://research.google.com/colaboratory/faq.html";

export default function FreeCloudCompute() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { spaceId } = useLocalSearchParams<{ spaceId?: string }>();
  const target = useMemo(() => settingsTarget(spaceId), [spaceId]);

  useScreenHeader({ title: t`Free cloud GPU` });

  function connectEndpoint() {
    const requestId = openModelConnection({
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      credentialId: null,
      makeDefault: false,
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
          {t`Use a free notebook GPU to run a large model in the cloud. ALLORA connects to the model endpoint; your phone does not need to download the model.`}
        </Text>

        <SettingsGroup
          label={t`Kaggle GPU · Experimental`}
          footer={t`This is temporary compute, not 24/7 hosting. Sessions can end, free quotas are limited, and the URL can change after a restart.`}
        >
          <SettingsRow
            title={t`Open the ALLORA DeepSeek notebook`}
            detail={t`Import the notebook into Kaggle, enable a GPU accelerator, turn Internet on, and run the setup cells.`}
            chevron="right"
            onPress={() => void Linking.openURL(KAGGLE_NOTEBOOK_URL)}
          />
        </SettingsGroup>

        <SettingsGroup
          label={t`Google Colab · Notebook only`}
          footer={t`Colab's free managed runtime does not permit serving a model endpoint for another web app to use. It cannot be connected as a live ALLORA chat server.`}
        >
          <SettingsRow
            title={t`Read Colab runtime rules`}
            detail={t`Use the free managed runtime for interactive notebook work, not as a web-service backend.`}
            chevron="right"
            onPress={() => void Linking.openURL(COLAB_RULES_URL)}
          />
        </SettingsGroup>

        <SettingsGroup
          label={t`Connect to ALLORA`}
          footer={t`After the notebook prints its Server URL, API key, and model ID, add them in the next screen. Keep another model connected as a backup because notebook sessions are temporary.`}
        >
          <SettingsRow
            title={t`Add a cloud model endpoint`}
            detail={t`Paste the server URL, API key, and model ID from a compatible cloud runtime.`}
            chevron="right"
            onPress={connectEndpoint}
          />
        </SettingsGroup>

        <NativeActionButton
          label={t`Open Kaggle setup notebook`}
          onPress={() => void Linking.openURL(KAGGLE_NOTEBOOK_URL)}
          prominence="secondary"
          fill="stretch"
        />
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
