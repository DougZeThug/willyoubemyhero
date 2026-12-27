import { BookOpen, GalleryHorizontalEnd, Grid3x3, Images, type LucideIcon } from "lucide-react";
import { VAULT_VIEWS, type VaultView } from "@/lib/vault-layout";

const ICONS: Record<VaultView, LucideIcon> = {
  binder: BookOpen,
  gallery: Images,
  compact: Grid3x3,
  showcase: GalleryHorizontalEnd,
};

/** How the vault is laid out: sleeves, one big print at a time, small, or the stage alone. */
export function VaultViewSwitch({
  view,
  onView,
}: {
  view: VaultView;
  onView: (view: VaultView) => void;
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
    </div>
  );
}
