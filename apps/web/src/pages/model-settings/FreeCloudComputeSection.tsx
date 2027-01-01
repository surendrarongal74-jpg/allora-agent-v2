import { Trans } from "@lingui/react/macro";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { ArrowUpRight, Cpu } from "lucide-react";
import type { ReactNode } from "react";

const KAGGLE_NOTEBOOK_URL =
  "https://github.com/surendrarongal74-jpg/allora-agent-v2/blob/main/kaggle/allora-deepseek-kaggle.ipynb";
const COLAB_RULES_URL = "https://research.google.com/colaboratory/faq.html";
const MODAL_GUIDE_URL = "https://modal.com/docs/guide/webhooks";
const RUNPOD_GUIDE_URL = "https://docs.runpod.io/serverless/overview";
const VAST_GUIDE_URL = "https://docs.vast.ai/documentation/serverless/overview";

/** Optional user-owned GPU runtimes. ALLORA only connects to an endpoint the user has launched. */
export function FreeCloudComputeSection({
  onConnect,
  disabled,
  panel,
}: {
  onConnect: () => void;
  disabled?: boolean;
  panel?: ReactNode;
}) {
  return (
    <section className="mb-8 space-y-3" data-testid="free-cloud-compute">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <SectionHeading className="mb-2">
            <span className="inline-flex items-center gap-2">
              <Cpu aria-hidden="true" className="size-4" />
              <Trans>Cloud GPU runtimes</Trans>
            </span>
          </SectionHeading>
          <p className="max-w-2xl text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Run an open model on a cloud GPU instead of downloading it to your phone. Launch a
              runtime with a provider, then connect its OpenAI-compatible endpoint to ALLORA.
            </Trans>
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={onConnect}>
          <Trans>Connect model endpoint</Trans>
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border p-4">
          <h3 className="text-body font-medium text-foreground">
            <Trans>Kaggle GPU · Experimental free option</Trans>
          </h3>
          <p className="mt-1 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Import the ALLORA notebook, enable an available GPU, and run its setup cells. Copy
              the temporary Server URL, API key, and Model ID into ALLORA.
            </Trans>
          </p>
          <a className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-primary underline-offset-4 hover:underline" href={KAGGLE_NOTEBOOK_URL} target="_blank" rel="noreferrer">
            <Trans>Open ALLORA Kaggle notebook</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
          <p className="mt-2 text-caption text-muted-foreground">
            <Trans>
              Sessions, GPU availability, and quotas are limited. This is not an always-on host;
              the URL can change after a restart.
            </Trans>
          </p>
        </div>

        <div className="rounded-xl border border-border p-4">
          <h3 className="text-body font-medium text-foreground">
            <Trans>Google Colab · Notebook experiments</Trans>
          </h3>
          <p className="mt-1 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Use Colab for interactive model experiments. Free runtimes are temporary and
              restricted; do not treat them as guaranteed or persistent ALLORA inference servers.
              Only expose an endpoint when your runtime and account terms permit it.
            </Trans>
          </p>
          <a className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-primary underline-offset-4 hover:underline" href={COLAB_RULES_URL} target="_blank" rel="noreferrer">
            <Trans>Read Colab usage limits</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        </div>

        <div className="rounded-xl border border-border p-4">
          <h3 className="text-body font-medium text-foreground">
            <Trans>Modal · Managed serverless GPU</Trans>
          </h3>
          <p className="mt-1 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Deploy a model endpoint that can scale down when idle. GPU compute is billed under
              the provider's current pricing and account limits.
            </Trans>
          </p>
          <a className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-primary underline-offset-4 hover:underline" href={MODAL_GUIDE_URL} target="_blank" rel="noreferrer">
            <Trans>Modal deployment guide</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        </div>

        <div className="rounded-xl border border-border p-4">
          <h3 className="text-body font-medium text-foreground">
            <Trans>RunPod · Serverless GPU</Trans>
          </h3>
          <p className="mt-1 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Deploy a serverless worker or GPU endpoint, then connect its compatible API URL and
              credentials in ALLORA.
            </Trans>
          </p>
          <a className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-primary underline-offset-4 hover:underline" href={RUNPOD_GUIDE_URL} target="_blank" rel="noreferrer">
            <Trans>RunPod serverless guide</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        </div>

        <div className="rounded-xl border border-border p-4">
          <h3 className="text-body font-medium text-foreground">
            <Trans>Vast.ai · GPU marketplace</Trans>
          </h3>
          <p className="mt-1 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Choose a GPU host and deploy your own model server. Availability, pricing, and
              reliability vary by machine and host.
            </Trans>
          </p>
          <a className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-primary underline-offset-4 hover:underline" href={VAST_GUIDE_URL} target="_blank" rel="noreferrer">
            <Trans>Vast.ai serverless guide</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        </div>
      </div>

      <p className="text-caption leading-[1.5] text-muted-foreground">
        <Trans>
          Provider sign-in and GPU provisioning are currently completed on the provider's website.
          ALLORA does not receive your provider password. Once you have an OpenAI-compatible
          endpoint, use Connect model endpoint and enter its URL, API key, and model ID. Keep
          credentials private, set provider spending limits, and keep a fallback model connected.
        </Trans>
      </p>
      {panel}
    </section>
  );
}
