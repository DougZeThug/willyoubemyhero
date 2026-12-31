import {
  BookOpen,
  Check,
  ChevronRight,
  GalleryHorizontalEnd,
  Grid3x3,
  Images,
  type LucideIcon,
} from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { VAULT_VIEWS, type VaultView } from "@/lib/vault-layout";

const LOOKS: Record<VaultView, { icon: LucideIcon; says: string }> = {
  binder: { icon: BookOpen, says: "Pages of clear sleeves" },
  gallery: { icon: Images, says: "One large print at a time" },
  compact: { icon: Grid3x3, says: "Small, to see them all" },
};

/**
 * How the vault is laid out: sleeves, one big print at a time, or small.
 *
 * Behind one word on the title line, because it is a choice made once in a while and the four of
 * them in a row stood between somebody and their first card on every visit.
 *
 * And the way to the Showcase that is always there. The fan has one too, but a search, Compact
 * and a vault with nothing in it all put the fan away.
 */
export function VaultViewSheet({
  open,
  onOpenChange,
  view,
  onView,
  onShowcase,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: VaultView;
  onView: (view: VaultView) => void;
  onShowcase: () => void;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-h-[85dvh]">
        <DrawerHeader>
          <DrawerTitle>View</DrawerTitle>
          <DrawerDescription>How your cards are laid out. Kept on this device.</DrawerDescription>
        </DrawerHeader>
        <div className="overflow-y-auto px-5 pb-8">
          <div role="group" aria-label="View" className="grid gap-1.5">
            {VAULT_VIEWS.map(({ key, label }) => {
              const { icon: Icon, says } = LOOKS[key];
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  className="nf-look"
                  onClick={() => {
                    onView(key);
                    // One choice, and what it does is behind the sheet.
                    onOpenChange(false);
                  }}
                >
                  <Icon aria-hidden className="h-5 w-5" />
                  <span className="min-w-0 flex-1">
                    <b>{label}</b>
                    <small>{says}</small>
                  </span>
                  {view === key && <Check aria-hidden className="h-5 w-5" />}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-haspopup="dialog"
            className="nf-look mt-5"
            onClick={() => {
              onOpenChange(false);
              onShowcase();
            }}
          >
            <GalleryHorizontalEnd aria-hidden className="h-5 w-5" />
            <span className="min-w-0 flex-1">
              <b>Showcase</b>
              <small>Your display, held up on its own</small>
            </span>
            <ChevronRight aria-hidden className="h-5 w-5" />
          </button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
