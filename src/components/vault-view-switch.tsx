import { BookOpen, GalleryHorizontalEnd, Grid3x3, Images, type LucideIcon } from "lucide-react";
import { VAULT_VIEWS, type VaultView } from "@/lib/vault-layout";

const ICONS: Record<VaultView, LucideIcon> = {
  binder: BookOpen,
  gallery: Images,
  compact: Grid3x3,
};

/**
 * How the vault is laid out: sleeves, one big print at a time, or small. And the display held
 * up on its own, which is not a layout but a thing that opens over whichever one is on.
 */
export function VaultViewSwitch({
  view,
  onView,
  onShowcase,
}: {
  view: VaultView;
  onView: (view: VaultView) => void;
  onShowcase: () => void;
}) {
  return (
    <div role="group" aria-label="View" className="nf-segments">
      {VAULT_VIEWS.map(({ key, label }) => {
        const Icon = ICONS[key];
        return (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => onView(key)}>
            <Icon aria-hidden className="hidden h-4 w-4 min-[430px]:block" />
            {label}
          </button>
        );
      })}
      <button type="button" aria-haspopup="dialog" onClick={onShowcase}>
        <GalleryHorizontalEnd aria-hidden className="hidden h-4 w-4 min-[430px]:block" />
        Showcase
      </button>
    </div>
  );
}
