import { Trans } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { useRef } from "react";
import { useSpaceQueries } from "../../lib/query/query";

/** How often the card's still of the computer screen is taken again while someone watches it. */
export const COMPUTER_VIEW_REFRESH_MS = 1500;

/** The bot's computer screen, live, while the bot uses it, with a way to open the full screen. */
export function ComputerLiveCard({
  botId,
  step,
  onOpen,
}: {
  botId: string;
  step?: string;
  onOpen?: () => void;
}) {
  const queries = useSpaceQueries();
  const view = useQuery({
    ...queries.computer.preview.queryOptions({ input: { botId } }),
    refetchInterval: COMPUTER_VIEW_REFRESH_MS,
    retry: false,
    gcTime: 0,
  });
  // Keep the last frame on screen while a refresh is slow or comes back empty.
  const last = useRef<string | null>(null);
  if (view.data?.image) last.current = view.data.image;
  const image = last.current;
  if (!image && view.isError) return null;
  return (
    <div
      data-testid="computer-live-card"
      className="w-full max-w-[520px] rounded-[18px] border border-border bg-muted px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="relative flex size-2.5 shrink-0">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-60" />
          <span className="relative inline-flex size-2.5 rounded-full bg-red-500" />
        </span>
        <span className="text-body-sm font-semibold text-foreground">
          <Trans>Live</Trans>
        </span>
        <Monitor aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-body-sm text-muted-foreground">
          <Trans>Computer</Trans>
        </span>
      </div>
      <button
        type="button"
        className="mt-2 block w-full cursor-pointer"
        onClick={onOpen}
        disabled={!onOpen}
      >
        {image ? (
          <img
            src={image}
            alt=""
            draggable={false}
            className="block max-h-[360px] w-full rounded-lg border border-border bg-background object-contain object-top"
          />
        ) : (
          <div className="aspect-[16/10] w-full animate-pulse rounded-lg bg-foreground/5" />
        )}
      </button>
      <div className="mt-2 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-body-sm text-foreground">{step}</span>
        {onOpen ? (
          <Button type="button" size="sm" variant="outline" onClick={onOpen}>
            <Trans>Open computer</Trans>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
