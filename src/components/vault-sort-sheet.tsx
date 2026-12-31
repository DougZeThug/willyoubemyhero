import type { Ref } from "react";
import { ArrowUpDown } from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { VAULT_FILTERS, VAULT_SORTS, type VaultFilter, type VaultSort } from "@/lib/vault-layout";

/**
 * Everything that used to sit above the first card.
 *
 * At 390px the vault spent six kinds of control before a single tile: Open Pack,
 * an offer pill, a claim prompt, Rearrange, four sort chips and a star apiece
 * (§3). Four of those are choices about how to READ the binder rather than
 * things to do, and choices about reading belong behind one control — which is
 * what buys the shelves the ~90px that puts the first card above the fold.
 *
 * A bottom sheet rather than a popover: this is a phone held in one hand, and
 * the bottom half of the screen is the half a thumb reaches (§26). vaul's drawer
 * is already in the tree for the trade picker and the compare sheet, so this
 * adds no dependency and no second dismissal gesture to learn.
 *
 * `aria-pressed` buttons rather than radiogroups, and that is not a shortcut —
 * see the note the sort chips carried: `role="radio"` says the same thing to a
 * screen reader and makes the controls invisible to `getByRole("button")`, which
 * is how the e2e suite reaches every one of them.
 */
export function VaultSortSheet({
  open,
  onOpenChange,
  sort,
  onSort,
  filter,
  onFilter,
  rearranging,
  onRearranging,
  someHidden,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sort: VaultSort;
  onSort: (sort: VaultSort) => void;
  filter: VaultFilter;
  onFilter: (filter: VaultFilter) => void;
  rearranging: boolean;
  onRearranging: (on: boolean) => void;
  /** A search or a filter has shelves out of sight, so there is no arranging the rest. */
  someHidden: boolean;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-h-[85dvh]">
        <DrawerHeader>
          <DrawerTitle>Binder settings</DrawerTitle>
          <DrawerDescription>How your binder reads. Kept on this device.</DrawerDescription>
        </DrawerHeader>

        <div className="overflow-y-auto px-5 pb-8">
          <Group label="Sort by">
            {VAULT_SORTS.map((s) => (
              <Choice
                key={s.key}
                label={s.label}
                // Shuffle re-deals every time it is pressed, so it is never
                // "already chosen" in the way the others are — pressing it again
                // is a new order, not a no-op.
                on={sort === s.key}
                onPress={() => onSort(s.key)}
              />
            ))}
          </Group>

          <p className="-mt-3 mb-5 text-meta text-muted-foreground">
            Newest goes by when you first got a card, whatever copies of it come later. Order and
            Pick are for the roster, and leave your sets by name.
          </p>

          <Group label="Show">
            {VAULT_FILTERS.map((f) => (
              <Choice
                key={f.key}
                label={f.label}
                on={filter === f.key}
                onPress={() => onFilter(f.key)}
              />
            ))}
          </Group>

          <Group label="Shelves">
            <Choice
              label={rearranging ? "Done rearranging" : "Rearrange shelves"}
              icon={<ArrowUpDown aria-hidden className="h-3.5 w-3.5" />}
              on={rearranging}
              disabled={someHidden}
              onPress={() => {
                onRearranging(!rearranging);
                // Turning it on closes the sheet, because the arrows it reveals
                // are behind the sheet. Turning it off is done from here too, so
                // the control is never stranded.
                onOpenChange(false);
              }}
            />
          </Group>
          {someHidden && (
            <p className="-mt-1 text-meta text-muted-foreground">
              Clear the search or the filter to move shelves. Some are out of sight right now.
            </p>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-5 last:mb-0">
      <h3 className="mb-2 font-bold tracking-tight">{label}</h3>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {children}
      </div>
    </div>
  );
}

function Choice({
  label,
  on,
  onPress,
  icon,
  disabled = false,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  disabled?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onPress}
      className="nf-chip disabled:opacity-50"
    >
      {icon}
      {label}
    </button>
  );
}

/** The control the sheet is behind, on the binder's title line. */
export function VaultSortTool({
  onOpen,
  active,
  ref,
}: {
  onOpen: () => void;
  active: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={active ? "Sort and filter, changed" : "Sort and filter"}
      className="nf-tool"
    >
      {/* Missing and Spares are in there, and nobody looked for them behind "Sort". A phone too
          narrow for both words beside the title keeps the one that has them. */}
      <span className="max-[22rem]:hidden">Sort &amp; filter</span>
      <span className="hidden max-[22rem]:inline">Filter</span>
      {/* Marked while anything is off the default, so a filtered shelf never looks like a
          shelf that has lost cards. A mark and not a colour alone. */}
      {active && <i aria-hidden className="nf-tool-mark" />}
    </button>
  );
}
