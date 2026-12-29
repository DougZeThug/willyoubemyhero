import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { SoundToggle } from "@/components/sound-toggle";
import { cn } from "@/lib/utils";

/**
 * The pack's own header: the way back, what this is, and the sound.
 *
 * It stands over the whole sequence. Only the way out leaves, for the three seconds the
 * pack is coming apart, when Skip is the one thing worth pressing. The sound switch never
 * does: the ceremony is exactly when somebody reaches for it.
 */
export function PackTop({
  title,
  opening,
  covered = false,
}: {
  title: string;
  opening: boolean;
  /** A card is being held up over the whole screen, this included. */
  covered?: boolean;
}) {
  return (
    <header className="nf-pack-top" inert={covered}>
      <Link
        to="/players"
        activeOptions={{ exact: true }}
        inert={opening}
        className={cn("nf-pack-back", opening && "opacity-0")}
        aria-label="Back to the Vault"
      >
        <ArrowLeft aria-hidden className="h-5 w-5" /> Vault
      </Link>
      <p className="nf-mark flex items-center gap-2.5 text-gold">
        <span aria-hidden>✦</span>
        <span key={title} className="animate-in fade-in duration-300">
          {title}
        </span>
        <span aria-hidden>✦</span>
      </p>
      <SoundToggle className="nf-round justify-self-end" />
    </header>
  );
}
