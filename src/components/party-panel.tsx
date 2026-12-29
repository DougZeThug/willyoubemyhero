import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, PartyPopper, Trash2 } from "lucide-react";
import { AdminSection } from "@/components/admin-section";
import { plural } from "@/components/plural";
import { Button } from "@/components/ui/button";
import { useAdminAction } from "@/hooks/use-admin-action";
import { isOut, launchLabel } from "@/lib/card-launch";
import { partyLink, type Party } from "@/lib/party";
import { addPartyGuest, getParties, keepPartyOpen, removePartyGuest } from "@/lib/party.functions";
import { partiesKey } from "@/lib/query-keys";

function OneParty({ party }: { party: Party }) {
  const qc = useQueryClient();
  const addFn = useServerFn(addPartyGuest);
  const removeFn = useServerFn(removePartyGuest);
  const openFn = useServerFn(keepPartyOpen);
  const { busy, run } = useAdminAction();
  const [who, setWho] = useState("");
  const over = isOut(party.closesAt);
  const refresh = () => qc.invalidateQueries({ queryKey: partiesKey() });
  const chosen = party.others.find((p) => p.id === who);

  const onCopy = () =>
    run("Could not copy the link", async () => {
      await navigator.clipboard.writeText(partyLink(window.location.origin, party.code));
      return "Link copied. Whoever has it can get on the list";
    });

  const onOpen = () =>
    run("Change failed", async () => {
      const { closesAt } = await openFn({ data: { set: party.set } });
      await refresh();
      return `The code works until ${launchLabel(closesAt)}`;
    });

  const onAdd = () =>
    chosen &&
    run("Could not add them", async () => {
      await addFn({ data: { set: party.set, participantId: chosen.id } });
      await refresh();
      setWho("");
      return `${chosen.name} is on the list`;
    });

  function onRemove(guest: Party["guests"][number]) {
    const again = over ? "" : " The code still works, so they can scan it again.";
    if (!confirm(`Take ${guest.name} off the list? Cards they have stay theirs.${again}`)) return;
    return run("Could not remove them", async () => {
      await removeFn({ data: { id: guest.id } });
      await refresh();
      return `${guest.name} is off the list`;
    });
  }

  return (
    <div>
      <p className="text-sm font-semibold text-foreground">{party.label}</p>
      <p className="mt-1 text-meta leading-snug text-muted-foreground">
        Only the people on this list find its cards in packs. Anybody can still trade for one or buy
        one.
      </p>
      <p className="mt-1 text-meta leading-snug text-muted-foreground">
        {over ? "The printed code stopped working on" : "The printed code works until"}{" "}
        {launchLabel(party.closesAt)}, New York time.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void onCopy()}
          disabled={busy}
          className="min-h-11 sm:min-h-0"
        >
          <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy its link
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void onOpen()}
          disabled={busy}
          className="min-h-11 sm:min-h-0"
        >
          {over ? "Open it for 24 hours" : "24 hours longer"}
        </Button>
      </div>

      <ul className="mt-3 divide-y divide-white/10">
        {party.guests.map((guest) => (
          <li key={guest.id} className="flex items-center justify-between gap-2 py-1">
            <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
              {guest.name}
              {guest.byHand && <span className="text-muted-foreground"> · added by hand</span>}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void onRemove(guest)}
              disabled={busy}
              aria-label={`Take ${guest.name} off the list`}
              className="min-h-11 min-w-11 shrink-0 sm:min-h-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </li>
        ))}
      </ul>
      {party.nameless > 0 && (
        <p className="mt-1 text-meta leading-snug text-muted-foreground">
          And {plural(party.nameless, "phone")} without a name yet. They turn up here by name once
          they sign in.
        </p>
      )}

      <div className="mt-3 flex gap-2">
        <select
          aria-label="Add somebody who was there"
          value={chosen ? who : ""}
          onChange={(e) => setWho(e.target.value)}
          className="min-h-11 w-full min-w-0 rounded-md border border-border-strong bg-background px-2 text-base text-foreground pointer-fine:min-h-0 pointer-fine:text-xs"
        >
          <option value="">Add somebody who was there…</option>
          {party.others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          onClick={() => void onAdd()}
          disabled={busy || !chosen}
          className="min-h-11 shrink-0 sm:min-h-9"
        >
          Add
        </Button>
      </div>
    </div>
  );
}

/** Who a guests-only set is for. Not there at all while no set is one. */
export function PartyPanel() {
  const partiesFn = useServerFn(getParties);
  const parties = useQuery({ queryKey: partiesKey(), queryFn: () => partiesFn() });
  if (parties.isError && !parties.data) {
    return (
      <p role="status" className="text-meta text-warn">
        Couldn&apos;t check who is on the party&apos;s list. Reload the page.
      </p>
    );
  }
  if (!parties.data?.length) return null;
  const there = parties.data.reduce((n, p) => n + p.guests.length + p.nameless, 0);
  return (
    <AdminSection
      icon={<PartyPopper className="h-4 w-4 shrink-0" />}
      title="Party Guests"
      meta={`${there} on the list`}
      defaultOpen
    >
      <div className="space-y-6">
        {parties.data.map((party) => (
          <OneParty key={party.set} party={party} />
        ))}
      </div>
    </AdminSection>
  );
}
