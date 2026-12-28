import type { ComponentProps } from "react";
import { HeldCardViewer } from "@/components/held-card-viewer";
import { QuietDisplay } from "@/components/quiet-stage";
import { useDisplayPin } from "@/hooks/use-display-pin";
import { useStage } from "@/hooks/use-stage";
import { useVaultFavourites } from "@/lib/vault-favourites";

type StageProps = Omit<ComponentProps<typeof QuietDisplay>, "details">;

/**
 * A finished pack's prints, held up one after the other over the recap that lists them.
 *
 * Mounted while one is up: what is on display matters to the details and to nothing else on the
 * pack's own page.
 */
export function RecapStage({
  display,
  ...props
}: StageProps & {
  /** What the Showcase is made of, for the way into it from a card's details. */
  display: Omit<Parameters<typeof useStage>[0], "suggested">;
}) {
  const { ids } = useVaultFavourites();
  const pin = useDisplayPin(useStage({ ...display, suggested: ids }));
  return (
    <QuietDisplay
      {...props}
      details={(viewer) => (
        <HeldCardViewer {...viewer} display={pin} mine={display.secrets.data?.cards ?? []} />
      )}
    />
  );
}
