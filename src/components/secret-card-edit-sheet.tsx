import { FeaturedPeople } from "./pull-subjects";
import { useState } from "react";
import { secretCardsKey } from "@/lib/query-keys";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Trash2, Undo2 } from "lucide-react";
import {
  deleteSecretCard,
  updateSecretCard,
  uploadSecretCardArt,
} from "@/lib/secret-cards.functions";
import { encodeUploadImage, snapshotFile } from "@/lib/image-encode";
import {
  MAX_CARD_TEXT,
  namesFrom,
  secretCollectionLabel,
  type SecretCollection,
} from "@/lib/secret-cards";
import { BorderFxPicker, FoilPicker } from "@/components/secret-look-picker";
import {
  SecretArtThumb,
  type Roster,
  type SecretCardAdminRow,
} from "@/components/secret-card-tile";
import { MAX_FLAVOUR } from "@/components/secret-upload-drafts";
import { useSecretSave } from "@/hooks/use-secret-save";
import type { useAdminAction } from "@/hooks/use-admin-action";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type Look = { foil?: string; borderFx?: string; collection?: string | null };

type EditProps = {
  card: SecretCardAdminRow;
  claimedMembers: number;
  roster: Roster;
  /** Every set, hidden ones included: they still name the cards filed under them. */
  sets: SecretCollection[];
  /** The sets that are an option right now. */
  pickerSets: SecretCollection[];
  busy: boolean;
  run: ReturnType<typeof useAdminAction>["run"];
  onSaveLook: (id: string, look: Look) => void;
  onClose: () => void;
};

/**
 * Naming, wording, art and removal all live here rather than as three icon taps
 * in a scrolling row — this is the editing that needs a keyboard and room, and
 * on a phone the row never had either.
 */
export function SecretCardEditSheet({
  card,
  ...rest
}: { card: SecretCardAdminRow | null } & Omit<EditProps, "card">) {
  return (
    <Sheet open={Boolean(card)} onOpenChange={(open) => !open && rest.onClose()}>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto">
        {card && <EditBody key={card.id} card={card} {...rest} />}
      </SheetContent>
    </Sheet>
  );
}

function EditBody({
  card,
  claimedMembers,
  roster,
  sets,
  pickerSets,
  busy,
  run,
  onSaveLook,
  onClose,
}: EditProps) {
  const qc = useQueryClient();
  const save = useSecretSave();
  const updateFn = useServerFn(updateSecretCard);
  const uploadFn = useServerFn(uploadSecretCardArt);
  const deleteFn = useServerFn(deleteSecretCard);
  const [name, setName] = useState(card.name);
  const [flavour, setFlavour] = useState(card.flavour ?? "");
  const namesBefore = (card.people ?? []).join(", ");
  const aliasesBefore = (card.aliases ?? []).join(", ");
  const [details, setDetails] = useState({
    names: namesBefore,
    aliases: aliasesBefore,
    text: card.cardText ?? "",
  });
  const { names, aliases, text } = details;

  const refetch = () => qc.invalidateQueries({ queryKey: secretCardsKey() });

  function saveEdit() {
    return run("Save failed", async () => {
      const ok = await save(
        updateFn({
          data: {
            id: card.id,
            name: name.trim(),
            flavour: flavour.trim() || null,
            // Only what was changed: a database that has no place for these yet would refuse
            // the whole save for their sake.
            ...(names !== namesBefore && { people: namesFrom(names) }),
            ...(aliases !== aliasesBefore && { aliases: namesFrom(aliases) }),
            ...(text !== (card.cardText ?? "") && { cardText: text.trim() || null }),
          },
        }),
        { loading: "Saving card…", success: "Card updated", failure: "Save failed" },
      );
      if (ok) onClose();
    });
  }

  function replaceArt(file: File) {
    return run("Upload failed", async () => {
      const staged = await snapshotFile(file);
      await uploadFn({ data: { id: card.id, dataUrl: await encodeUploadImage(staged) } });
      await refetch();
      return "Art replaced. Check People featured against the new art.";
    });
  }

  /** The way back from a retirement. See the Remove button below. */
  function restore() {
    return run("Could not restore that card", async () => {
      await updateFn({ data: { id: card.id, active: true } });
      await refetch();
      return `"${card.name}" is back in the set`;
    });
  }

  function remove() {
    return run("Remove failed", async () => {
      const res = await deleteFn({ data: { id: card.id } });
      await refetch();
      // The sheet is the only place Remove lives now, so it has to close itself.
      onClose();
      return res.ok
        ? "Removed from the set"
        : "Retired — it stays in the vaults of whoever pulled it";
    });
  }

  return (
    <>
      <SheetHeader className="text-left">
        <SheetTitle className="font-display uppercase tracking-wide">{card.name}</SheetTitle>
        <SheetDescription>
          Pulled by {card.ownerCount} of {claimedMembers}
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-4 px-4 pb-6">
        <CardArt card={card} replaceArt={replaceArt} />

        <label className="block">
          <span className="text-label text-muted-foreground">Name</span>
          <Input
            className="mt-1"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="block">
          <span className="text-label text-muted-foreground">Wording</span>
          <Input
            className="mt-1"
            value={flavour}
            maxLength={MAX_FLAVOUR}
            placeholder="Lit at 11am. Still going at 11pm."
            onChange={(e) => setFlavour(e.target.value)}
          />
        </label>

        <FeaturedPeople cardId={card.id} roster={roster} />

        {card.people === null ? (
          <p className="text-sm text-muted-foreground">
            The names on a card and what it says can be filled in here once the database has room
            for them. That takes one script, run once in the SQL editor.
          </p>
        ) : (
          <PrintedDetails
            value={details}
            hasAliases={card.aliases !== null}
            onChange={setDetails}
          />
        )}

        <SetPicker card={card} sets={sets} pickerSets={pickerSets} onSaveLook={onSaveLook} />

        <div className="space-y-3 rounded-lg border border-white/10 p-3">
          <FoilPicker
            value={card.foil}
            cardName={card.name}
            onChange={(foil) => onSaveLook(card.id, { foil })}
          />
          <BorderFxPicker
            value={card.borderFx}
            foil={card.foil}
            cardName={card.name}
            animate
            onChange={(borderFx) => onSaveLook(card.id, { borderFx })}
          />
        </div>

        <div className="flex gap-2">
          <Button size="sm" variant="secondary" className="min-h-11 flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" className="min-h-11 flex-1" onClick={saveEdit} disabled={busy}>
            Save
          </Button>
        </div>

        {/* A card somebody has already pulled is retired rather than
            deleted, and updateSecretCard has always accepted the field
            that would bring it back — the panel simply never sent it,
            so there was no way out of a retirement from any screen. */}
        {card.active ? (
          <RemoveCard name={card.name} busy={busy} onRemove={remove} />
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="min-h-11 w-full text-primary hover:text-primary"
            disabled={busy}
            onClick={restore}
          >
            <Undo2 className="mr-1.5 h-3.5 w-3.5" />
            Put it back in the set
          </Button>
        )}
      </div>
    </>
  );
}

function CardArt({
  card,
  replaceArt,
}: {
  card: SecretCardAdminRow;
  replaceArt: (file: File) => Promise<void>;
}) {
  return (
    <div className="flex items-start gap-3">
      <SecretArtThumb card={card} className="w-24" />
      <label className="min-w-0 flex-1">
        <span className="text-label text-muted-foreground">Card art</span>
        <span className="mt-1 flex min-h-11 cursor-pointer items-center justify-center rounded border border-border-strong px-3 text-xs font-semibold text-primary transition-colors hover:border-primary/50">
          Replace art
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) replaceArt(file);
              e.target.value = "";
            }}
          />
        </span>
      </label>
    </div>
  );
}

type Details = { names: string; aliases: string; text: string };

function PrintedDetails({
  value,
  hasAliases,
  onChange,
}: {
  value: Details;
  hasAliases: boolean;
  onChange: (details: Details) => void;
}) {
  return (
    <>
      <label className="block">
        <span className="text-label text-muted-foreground">People on the card</span>
        <Input
          className="mt-1"
          value={value.names}
          placeholder="Dana, Kit"
          onChange={(e) => onChange({ ...value, names: e.target.value })}
        />
        <span className="mt-1 block text-sm text-muted-foreground">
          As they are printed, with a comma between them. Whoever has the card can find it by them.
        </span>
      </label>
      {hasAliases && (
        <label className="block">
          <span className="text-label text-muted-foreground">Also found by</span>
          <Input
            className="mt-1"
            value={value.aliases}
            placeholder="Loose Change"
            onChange={(e) => onChange({ ...value, aliases: e.target.value })}
          />
          <span className="mt-1 block text-sm text-muted-foreground">
            The team on it, another way a name is spelled, or a full name you have checked. A first
            name on a card does not say whose it is. Only somebody who has the card can find it by
            these.
          </span>
        </label>
      )}
      <label className="block">
        <span className="text-label text-muted-foreground">What the card says</span>
        <Textarea
          className="mt-1 text-base"
          rows={5}
          value={value.text}
          maxLength={MAX_CARD_TEXT}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
        />
        <span className="mt-1 block text-sm text-muted-foreground">
          One thing to a line, as it is printed. Two or more lines in a row like “Nap Readiness 97”
          are its stats, the first line in quotes is the big one, “Scouting report: …” gets its own
          label.
        </span>
      </label>
    </>
  );
}

function SetPicker({
  card,
  sets,
  pickerSets,
  onSaveLook,
}: Pick<EditProps, "card" | "sets" | "pickerSets" | "onSaveLook">) {
  const activeIds = new Set(pickerSets.map((collection) => collection.id));
  return (
    <label className="block">
      <span className="text-label text-muted-foreground">Set</span>
      {/* Filing uses the same per-card queue as look changes and saves immediately. */}
      <select
        value={card.collection ?? ""}
        onChange={(e) => onSaveLook(card.id, { collection: e.target.value || null })}
        className="mt-1 min-h-11 w-full rounded border border-border-strong bg-background px-2 text-base text-foreground"
      >
        <option value="">Unsorted</option>
        {/* Keep a hidden set's label so the select never shows a filed card as Unsorted. */}
        {card.collection && !activeIds.has(card.collection) && (
          <option value={card.collection}>
            {secretCollectionLabel(card.collection, sets)} (hidden)
          </option>
        )}
        {pickerSets.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function RemoveCard({
  name,
  busy,
  onRemove,
}: {
  name: string;
  busy: boolean;
  onRemove: () => Promise<void>;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="min-h-11 w-full text-destructive hover:text-destructive"
          disabled={busy}
        >
          <Trash2 className="mr-1.5 h-3.5 w-3.5" />
          Remove from the set
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle className="[overflow-wrap:anywhere]">{`Remove "${name}" from the set?`}</AlertDialogTitle>
          <AlertDialogDescription>
            Anyone who already pulled it keeps it in their vault.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            disabled={busy}
            onClick={onRemove}
          >
            Remove from the set
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
