import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Rocket, Trash2 } from "lucide-react";
import { AdminSection } from "@/components/admin-section";
import { ImageDropZone } from "@/components/admin/image-drop-zone";
import { isUploadImage, MAX_IMAGE_BYTES, MAX_IMAGE_MB } from "@/components/admin/image-limits";
import { plural } from "@/components/plural";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SecretCardAdminRow } from "@/components/secret-card-tile";
import { useAdminAction } from "@/hooks/use-admin-action";
import { useCardLaunch } from "@/hooks/use-card-launch";
import {
  dayLabel,
  isOut,
  launchLabel,
  newYorkField,
  type CardLaunch,
  type SpecialPack,
} from "@/lib/card-launch";
import {
  deleteLaunchCardBack,
  dropPackPromise,
  launchCardsNow,
  setCardLaunch,
  uploadLaunchCardBack,
} from "@/lib/card-launch.functions";
import { encodeUploadImageVariants } from "@/lib/image-encode";
import { leagueTime } from "@/lib/league-day";
import { cardLaunchKey, secretCardsKey } from "@/lib/query-keys";
import { listSecretCards } from "@/lib/secret-cards.functions";

type SetNames = { id: string; label: string }[];

/** "92 cards are waiting: 92 with depth, 5 with an introduction. …" */
function waitingText(cards: SecretCardAdminRow[]): string {
  if (cards.length === 0) return "No cards are waiting yet. Every new one will.";
  const deep = cards.filter((c) => c.hasDepth).length;
  const films = cards.filter((c) => c.hasIntro).length;
  const verb = cards.length === 1 ? "is" : "are";
  return `${plural(cards.length, "card")} ${verb} waiting: ${deep} with depth, ${films} with an introduction. They go into packs by themselves.`;
}

/**
 * What a special day's pack will really be dealt from, as things stand.
 *
 * Counted over the cards there are and not over what is planned. A pack that promises a card
 * nobody can be dealt stays shut for everybody, all day, and this is where somebody can still see
 * that coming.
 */
function PackDay({
  pack,
  cards,
  sets,
  goesLiveAt,
}: {
  pack: SpecialPack;
  cards: SecretCardAdminRow[];
  sets: SetNames;
  goesLiveAt: string | null;
}) {
  const qc = useQueryClient();
  const dropFn = useServerFn(dropPackPromise);
  const { busy, run } = useAdminAction();
  const inPacks = cards.filter((c) => c.active && c.hasArt && c.weight > 0);
  const promised = inPacks.filter((c) => c.collection === pack.promisedSet).length;
  const all = inPacks.filter((c) => c.collection && pack.sets.includes(c.collection)).length;
  const name = sets.find((s) => s.id === pack.promisedSet)?.label;
  const day = dayLabel(pack.day);
  const never = pack.heldUntil === "infinity";

  function onDrop() {
    if (
      !confirm(
        `Let people open the ${day} pack without a card from ${name}? You cannot undo it here.`,
      )
    ) {
      return;
    }
    return run("Change failed", async () => {
      await dropFn({ data: { day: pack.day } });
      await qc.invalidateQueries({ queryKey: cardLaunchKey() });
      return `The ${day} pack opens without one`;
    });
  }

  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] p-3">
      <p className="text-sm font-semibold text-foreground">
        {day}: {plural(pack.cardCount, "card")} in every pack
      </p>
      <p className="mt-1 text-meta leading-snug text-muted-foreground">
        {name &&
          `At least ${pack.promisedCount === 1 ? "one" : pack.promisedCount} from ${name} (${plural(promised, "card")} there now)${pack.forGuests ? ", for the party's guests alone" : ""}. `}
        The rest from {plural(pack.sets.length, "set")} with {plural(all, "card")} between them.
        {all < pack.cardCount && " That does not fill a pack, so other cards join in."}
        {pack.heldUntil && !never && ` It opens at ${leagueTime(pack.heldUntil)}.`}
      </p>
      {/* A database that has not been taught to hold it would deal it without the card. */}
      {name && promised === 0 && !never && (
        <p className="mt-2 text-meta font-semibold leading-snug text-warn">
          {name} is still empty, and nothing holds this pack back yet. The database script
          &ldquo;keep the promise&rdquo; has not been run in Lovable.
        </p>
      )}
      {name && never && (
        <>
          <p className="mt-2 text-meta font-semibold leading-snug text-warn">
            No card from {name} can be in a pack by then. Until one can,{" "}
            {pack.forGuests ? "none of the party's guests" : "nobody"} can open the {day} pack, and
            a day{" "}
            {pack.forGuests ? "they cannot open ends their" : "nobody can open ends everybody's"}{" "}
            streak.{" "}
            {goesLiveAt
              ? "It opens by itself once the set has a card."
              : "Set a time a few minutes from now, then add the whole set: otherwise the first card alone opens it, and finishes the set for whoever pulls it."}
          </p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void onDrop()}
            disabled={busy}
            className="mt-2 min-h-11 w-full sm:min-h-0 sm:w-auto"
          >
            Open it without one
          </Button>
        </>
      )}
    </div>
  );
}

/** The card back that takes over with the cards. The one in use stays on screen until then. */
function WaitingBack({ url }: { url: string | null }) {
  const qc = useQueryClient();
  const uploadFn = useServerFn(uploadLaunchCardBack);
  const deleteFn = useServerFn(deleteLaunchCardBack);
  const { busy, run } = useAdminAction();
  const refresh = () => qc.invalidateQueries({ queryKey: cardLaunchKey() });

  async function onPick(file: File | undefined) {
    if (!file) return;
    if (!isUploadImage(file)) {
      toast.error("Card back must be a PNG, JPEG, or WebP");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(`Card back is over ${MAX_IMAGE_MB} MB`);
      return;
    }
    await run("Upload failed", async () => {
      await uploadFn({ data: { dataUrls: await encodeUploadImageVariants(file) } });
      await refresh();
      return "The new card back is waiting";
    });
  }

  function onRemove() {
    return run("Remove failed", async () => {
      await deleteFn();
      await refresh();
      return "The waiting card back is gone. The one in use stays";
    });
  }

  return (
    <div className="mt-3 flex items-start gap-3">
      {url && (
        <img
          src={url}
          alt="The card back waiting for the launch"
          className="w-16 shrink-0 rounded-md border border-white/15 object-cover"
        />
      )}
      <div className="min-w-0 flex-1">
        <ImageDropZone onFiles={(files) => void onPick(files[0])} busy={busy} className="p-3">
          <p className="text-sm font-semibold text-foreground">
            {busy ? "Uploading…" : url ? "Replace the waiting card back" : "Add a new card back"}
          </p>
          <p className="mt-1 text-meta leading-snug text-muted-foreground">
            It takes over from the universal card back at the launch. Until then nobody sees it.
          </p>
        </ImageDropZone>
        {url && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void onRemove()}
            disabled={busy}
            className="mt-2 min-h-11 sm:min-h-0"
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove
          </Button>
        )}
      </div>
    </div>
  );
}

/** When it is, and the two ways to change that: another time, or right now. */
function LaunchTime({
  goesLiveAt,
  waiting,
  films,
}: {
  goesLiveAt: string | null;
  waiting: number;
  /** Introductions for cards that are out. They start with the same press. */
  films: number;
}) {
  const qc = useQueryClient();
  const setFn = useServerFn(setCardLaunch);
  const nowFn = useServerFn(launchCardsNow);
  const { busy, run } = useAdminAction();
  const planned = goesLiveAt ? newYorkField(goesLiveAt) : "";
  // Null until it is touched, so a time saved on another phone is not hidden by this one's.
  const [typed, setTyped] = useState<string | null>(null);
  const field = typed ?? planned;

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: cardLaunchKey() }),
      qc.invalidateQueries({ queryKey: secretCardsKey() }),
    ]);

  function onSave() {
    return run("Save failed", async () => {
      await setFn({ data: { newYorkTime: field } });
      await refresh();
      setTyped(null);
      return "Launch time saved";
    });
  }

  function onNow() {
    const cards = plural(waiting, "card");
    const start = `${plural(films, "introduction")} ${films === 1 ? "starts" : "start"} to play`;
    const asks =
      waiting > 0
        ? `Put ${cards} into packs now? A card somebody has pulled cannot be taken back.${films > 0 ? ` ${start} too.` : ""}`
        : `Launch now? ${start}, and nothing goes into packs.`;
    if (!confirm(asks)) return;
    return run("Launch failed", async () => {
      const { cards: out } = await nowFn();
      await refresh();
      if (waiting === 0 && out === 0) return "The introductions play from now on";
      return `${plural(out, "card")} went into packs`;
    });
  }

  return (
    <>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-48">
          <span className="text-label text-muted-foreground">Goes live, New York time</span>
          <Input
            type="datetime-local"
            value={field}
            onChange={(e) => setTyped(e.target.value)}
            className="mt-1"
          />
        </label>
        <Button
          size="sm"
          onClick={() => void onSave()}
          disabled={busy || !field || field === planned}
          className="min-h-11 sm:min-h-9"
        >
          Save time
        </Button>
      </div>
      {goesLiveAt && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void onNow()}
          disabled={busy || waiting + films === 0}
          className="mt-3 min-h-11 w-full sm:min-h-0 sm:w-auto"
        >
          {waiting === 0 && films > 0 ? "Play them from now on" : "Put them into packs now"}
        </Button>
      )}
    </>
  );
}

function headline({ ready }: CardLaunch, goesLiveAt: string | null): string {
  if (!ready) return "The launch script has not been run in Lovable yet.";
  if (!goesLiveAt)
    return "No launch is planned. New cards go into packs as soon as they are added.";
  return `${launchLabel(goesLiveAt)}, New York time`;
}

/**
 * The switch: new cards are uploaded early, wait, and go into packs by themselves.
 *
 * Nothing on this screen has to be open when the time comes, and nobody has to press anything.
 * The button is for doing it by hand, earlier.
 */
export function CardLaunchPanel() {
  const qc = useQueryClient();
  const launch = useCardLaunch();
  const listFn = useServerFn(listSecretCards);
  // The same key and options as SecretCardsPanel, which is on the same page: one request.
  const list = useQuery({
    queryKey: secretCardsKey(),
    queryFn: () => listFn(),
    staleTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });
  const cards = (list.data?.cards ?? []) as SecretCardAdminRow[];
  const waiting = cards.filter((c) => c.waiting);
  const artless = waiting.filter((c) => !c.hasArt).length;
  const plan = launch.data;
  const films = plan ? plan.films.players.length + plan.films.secrets : 0;
  // The launch has just been, on a page that was left open: the list still has every card waiting.
  const planned = useRef(false);
  useEffect(() => {
    if (planned.current && plan && !plan.goesLiveAt) {
      void qc.invalidateQueries({ queryKey: secretCardsKey() });
    }
    planned.current = !!plan?.goesLiveAt;
  }, [qc, plan]);
  const goesLiveAt = plan && !isOut(plan.goesLiveAt) ? plan.goesLiveAt : null;

  return (
    <AdminSection
      icon={<Rocket className="h-4 w-4 shrink-0" />}
      title="Card Launch"
      meta={goesLiveAt ? `${waiting.length} waiting` : "Nothing planned"}
      defaultOpen
    >
      {!plan ? (
        <p role="status" className="text-meta text-muted-foreground">
          {launch.isError ? "Couldn't check the launch. Reload the page." : "Checking the launch…"}
        </p>
      ) : (
        <>
          <p className="text-sm font-semibold text-foreground">{headline(plan, goesLiveAt)}</p>
          {goesLiveAt && (
            <p className="mt-1 text-meta leading-snug text-muted-foreground">
              {waitingText(waiting)}
            </p>
          )}
          {films > 0 && (
            <p className="mt-1 text-meta leading-snug text-muted-foreground">
              {plural(films, "introduction")} for cards people can already have{" "}
              {films === 1 ? "waits" : "wait"} too. Nobody sees one before then.
            </p>
          )}
          {artless > 0 && (
            <p className="mt-1 text-meta font-semibold leading-snug text-warn">
              {plural(artless, "waiting card")} without art. Those stay out of packs.
            </p>
          )}
          {plan.packs.map((pack) => (
            <PackDay
              key={pack.day}
              pack={pack}
              cards={cards}
              sets={list.data?.collections ?? []}
              goesLiveAt={goesLiveAt}
            />
          ))}
          {plan.ready && (
            <LaunchTime goesLiveAt={goesLiveAt} waiting={waiting.length} films={films} />
          )}
          {goesLiveAt && <WaitingBack url={plan.backUrl} />}
        </>
      )}
    </AdminSection>
  );
}
