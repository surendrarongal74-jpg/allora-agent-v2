import { Trans } from "@lingui/react/macro";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { ArrowUpRight, Cpu } from "lucide-react";
import type { ReactNode } from "react";

const KAGGLE_NOTEBOOK_URL =
  "https://github.com/surendrarongal74-jpg/allora-agent-v2/blob/main/kaggle/allora-deepseek-kaggle.ipynb";
const COLAB_RULES_URL = "https://research.google.com/colaboratory/faq.html";

/** A separate, optional path for connecting temporary user-owned GPU notebook endpoints. */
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
              <Trans>Free cloud GPU</Trans>
            </span>
          </SectionHeading>
          <p className="max-w-2xl text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Run a large open model on a temporary cloud GPU. Your phone sends requests to the
              cloud model; it does not download or run the model itself.
            </Trans>
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={onConnect}>
          <Trans>Connect a cloud model</Trans>
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border p-4">
          <h3 className="text-body font-medium text-foreground">
            <Trans>Kaggle GPU · Experimental</Trans>
          </h3>
          <p className="mt-1 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Start the ALLORA DeepSeek notebook on Kaggle, enable a GPU, and run the setup cells.
              Then copy its temporary server URL and key into the connection form.
            </Trans>
          </p>
          <a
            className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-primary underline-offset-4 hover:underline"
            href={KAGGLE_NOTEBOOK_URL}
            target="_blank"
            rel="noreferrer"
          >
            <Trans>Open Kaggle setup notebook</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
          <p className="mt-2 text-caption text-muted-foreground">
            <Trans>
              The session and endpoint are temporary. They stop when Kaggle ends the runtime, and
              the URL may change after restarting it.
            </Trans>
          </p>
        </div>

        <div className="rounded-xl border border-border p-4">
          <h3 className="text-body font-medium text-foreground">
            <Trans>Google Colab · Notebook only</Trans>
          </h3>
          <p className="mt-1 text-body-sm leading-[1.5] text-muted-foreground">
            <Trans>
              Colab's free managed runtime does not allow serving a model endpoint for another web
              app to use. Use it for interactive notebook experiments, not as a live ALLORA chat
              server.
            </Trans>
          </p>
          <a
            className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-primary underline-offset-4 hover:underline"
            href={COLAB_RULES_URL}
            target="_blank"
            rel="noreferrer"
          >
            <Trans>Read Colab runtime rules</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        </div>
      </div>

      <p className="text-caption leading-[1.5] text-muted-foreground">
        <Trans>
          Free GPU availability and quotas are not guaranteed. Other hosts can connect through
          this form when they provide an OpenAI-compatible endpoint and permit model serving. Keep
          another model connected as a backup, and only send requests while your notebook is active.
        </Trans>
      </p>
      {panel}
    </section>
  );
}
