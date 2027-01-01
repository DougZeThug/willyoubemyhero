import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { MAX_PULL_SUBJECTS } from "@/lib/pull-activity";
import { getPullSubjects, savePullSubjects } from "@/lib/pull-activity.functions";
import { pullSubjectsKey } from "@/lib/query-keys";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import type { Roster } from "./secret-card-tile";

function useSubjects(enabled = true) {
  const read = useServerFn(getPullSubjects);
  return useQuery({
    queryKey: pullSubjectsKey(),
    queryFn: () => read(),
    enabled,
    gcTime: 0,
    retry: false,
  });
}

/** Let the commissioner work through the catalogue without searching by name. */
export function UnlinkedCards({
  cards,
  onEdit,
}: {
  cards: { id: string; name: string }[];
  onEdit: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { data, isError, refetch } = useSubjects(open);
  const linked = new Set(data?.links.map((l) => l.cardId));
  const missing = cards.filter((card) => !linked.has(card.id));
  return (
    <details className="mt-3 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-3 font-semibold">
        Review cards without featured people
      </summary>
      <p className="text-muted-foreground">
        Check the art, confirm who is pictured and leave private cards or uncertain identities
        unlinked.
      </p>
      {open && !data && !isError && <p role="status">Loading cards…</p>}
      {isError ? (
        <Button onClick={() => refetch()}>Retry review</Button>
      ) : (
        data && (
          <ul className="max-h-52 overflow-y-auto divide-y divide-white/10">
            {missing.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  className="min-h-11 w-full text-left text-primary"
                  onClick={() => onEdit(card.id)}
                >
                  {card.name}
                </button>
              </li>
            ))}
            {!missing.length && <li>All cards have links.</li>}
          </ul>
        )
      )}
    </details>
  );
}

export function FeaturedPeople({ cardId, roster }: { cardId: string; roster: Roster }) {
  const { data, isError, refetch } = useSubjects();
  if (isError)
    return (
      <Button type="button" onClick={() => refetch()}>
        Retry loading featured people
      </Button>
    );
  if (!data) return <p role="status">Loading featured people…</p>;
  // Reuse the grant picker's full names and nicknames. Only the private,
  // independently verified result may add somebody to this picker.
  const labels = new Map(roster.map((p) => [p.id, p.name]));
  const links = data.links.filter((l) => l.cardId === cardId);
  const generations = links.map((l) => l.generation).sort();
  return (
    <Picker
      key={generations.join(",")}
      cardId={cardId}
      people={data.people.map((p) => ({ ...p, name: labels.get(p.id) ?? p.name }))}
      selected={links.map((l) => l.subjectId)}
      generations={generations}
    />
  );
}

type PickerProps = {
  cardId: string;
  people: (Roster[number] & { collector: boolean })[];
  selected: string[];
  generations: string[];
};
function Picker({ cardId, people, selected, generations }: PickerProps) {
  const save = useServerFn(savePullSubjects);
  const qc = useQueryClient();
  const [ids, setIds] = useState(selected);
  const [approved, setApproved] = useState(false);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const atLimit = ids.length >= MAX_PULL_SUBJECTS;
  const changed = ids.length !== selected.length || ids.some((id) => !selected.includes(id));
  const rows = people.map((p) => ({
    id: p.id,
    label: `${p.name} · ${p.collector ? "Collector" : "Player"} · ${p.id.slice(-8)}`,
  }));
  for (const id of selected)
    if (!people.some((p) => p.id === id))
      rows.push({ id, label: `No longer verified · ${id.slice(-8)}` });
  const matches = rows.filter((p) => p.label.toLowerCase().includes(search.trim().toLowerCase()));

  async function submit() {
    setFailed(false);
    setBusy(true);
    try {
      await save({ data: { cardId, ids, expected: generations, approved } });
      await qc.invalidateQueries({ queryKey: pullSubjectsKey() });
    } catch {
      setApproved(false);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset
      disabled={busy}
      className="min-w-0 space-y-2 rounded-lg border border-border p-3 text-sm"
    >
      <legend className="px-1 font-semibold">People featured</legend>
      <p className="text-muted-foreground">
        Link only the people pictured. Search words are separate. Removing a link erases its pull
        history.
      </p>
      <Input
        type="search"
        aria-label="Find a verified person"
        placeholder="Find a verified person"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="max-h-44 overflow-y-auto divide-y divide-white/10">
        {matches.map((p) => (
          <label
            className="flex min-h-11 cursor-pointer items-center gap-2 [overflow-wrap:anywhere]"
            key={p.id}
          >
            <input
              type="checkbox"
              checked={ids.includes(p.id)}
              disabled={atLimit && !ids.includes(p.id)}
              onChange={(e) => {
                setIds(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id));
                setApproved(false);
              }}
            />
            {p.label}
          </label>
        ))}
        {!matches.length && <p>No matching members</p>}
      </div>
      <p aria-live="polite">
        {changed
          ? `${ids.length} selected · Unsaved`
          : ids.length
            ? `${ids.length} links saved`
            : "No links saved"}
        {atLimit && ` · Limit of ${MAX_PULL_SUBJECTS} people reached`}
      </p>
      {changed && ids.length > 0 && (
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={approved}
            onChange={(e) => setApproved(e.target.checked)}
          />
          I verified the people pictured. It’s safe to tell them someone pulled them.
        </label>
      )}
      <Button
        type="button"
        variant="secondary"
        disabled={!changed || (ids.length > 0 && !approved)}
        onClick={submit}
        className="min-h-11"
      >
        {busy ? "Saving…" : "Save featured people"}
      </Button>
      {failed && (
        <>
          <p role="alert">
            Couldn’t save. Check that this card is public and refresh the list before trying again.
          </p>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            onClick={() => {
              setIds(selected);
              setApproved(false);
              setFailed(false);
              return qc.resetQueries({ queryKey: pullSubjectsKey(), exact: true });
            }}
          >
            Refresh featured people
          </Button>
        </>
      )}
    </fieldset>
  );
}
