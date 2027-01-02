import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ManagedPrint, ManagementCommand, ManagementState } from "@/lib/wishlist-management";

export type Review = {
  title: string;
  description: string;
  action: string;
  summary?: ReactNode;
  command: ManagementCommand;
};
type Props = { state: ManagementState; preview: (review: Review) => void; close: () => void };

function Editor({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <Button variant="ghost" className="px-0 text-primary" onClick={close}>
        <ArrowLeft aria-hidden />
        Back to features
      </Button>
      <h3 ref={heading} tabIndex={-1} className="nf-heading">
        {title}
      </h3>
      {children}
    </Card>
  );
}

function memberName(state: ManagementState, member: ManagementState["members"][number]) {
  return state.members.some((other) => other.name === member.name && other.id !== member.id)
    ? `${member.name} · ${member.id.slice(-8)}`
    : member.name;
}
function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

export function PilotEditor({ state, preview, close }: Props) {
  const [filter, search] = useState("");
  const [selected, select] = useState(state.pilot);
  const members = state.members.filter((member) => selected.includes(member.id));
  const locked = state.core || state.matching || state.notices || state.delivery;
  const changed =
    members.length !== state.pilot.length ||
    members.some((member) => !state.pilot.includes(member.id));
  const visible = state.members.filter((m) =>
    m.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const missing = selected.length - members.length;
  return (
    <Editor title="Pilot members" close={close}>
      <p>
        Choose volunteers who agreed to take part. Members still decide whether to turn on matching.
      </p>
      {locked && <p className="text-warn">Pause all Stage 3 features before changing the pilot.</p>}
      <Input
        aria-label="Find a member"
        placeholder="Find a member"
        type="search"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      <ul className="max-h-[45dvh] divide-y divide-line overflow-auto p-1">
        {visible.map((m) => (
          <li key={m.id}>
            <label className="flex min-h-12 items-center gap-4 px-3">
              <Checkbox
                disabled={locked}
                checked={selected.includes(m.id)}
                onCheckedChange={() => select(toggle(selected, m.id))}
              />
              {memberName(state, m)}
            </label>
          </li>
        ))}
      </ul>
      {!visible.length && <p>No eligible members found.</p>}
      {missing > 0 && (
        <p className="text-warn">{missing} no longer eligible. Saving will remove them.</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="nf-mark">{members.length} selected</span>
        <Button
          disabled={locked || !changed || members.length > 500}
          onClick={() =>
            preview({
              action: "Save pilot",
              title: "Replace the pilot?",
              description:
                "Changing this group resets matching consent for everyone. Current approvals expire and wishes that depend on them will be removed. Review labels again before opening the pilot.",
              summary: (
                <div>
                  <strong>New pilot · {members.length}</strong>
                  <p>{members.map((m) => memberName(state, m)).join(", ") || "Nobody selected"}</p>
                </div>
              ),
              command: { action: "pilot", revision: state.revision, members },
            })
          }
        >
          Review pilot
        </Button>
      </div>
    </Editor>
  );
}

function printName(print: ManagedPrint) {
  return [print.name, print.setName ?? "No set", print.id.slice(-8)].join(" · ");
}
function Published({ state, preview }: Pick<Props, "state" | "preview">) {
  const byId = new Map(state.prints.map((p) => [p.id, p]));
  return (
    <section>
      <h4 className="font-bold">Published labels · {state.labels.length}</h4>
      {state.labels.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No names or set links have been approved for this group.
        </p>
      )}
      <ul className="mt-2 max-h-[40dvh] divide-y divide-line overflow-auto">
        {state.labels.map((label) => (
          <li key={label.id} className="flex items-start gap-3 py-2">
            <details className="min-w-0 flex-1">
              <summary className="min-h-11 cursor-pointer">
                {label.label}
                <span className="block text-meta text-muted-foreground">
                  {label.effect === "set" ? "Set matching" : "Searchable name"} ·{" "}
                  {label.prints.length} eligible
                </span>
              </summary>
              {label.prints.map((id) => {
                const print = byId.get(id);
                return print ? (
                  <p key={id} className="py-1 text-sm">
                    {printName(print)}
                  </p>
                ) : null;
              })}
            </details>
            <Button
              variant="outline"
              aria-label={`Revoke ${label.label}`}
              onClick={() =>
                preview({
                  title: `Revoke “${label.label}”?`,
                  action: "Revoke",
                  description:
                    "This removes the label for the current pilot and deletes wishes saved through this approval. Restoring the label won’t restore those wishes.",
                  command: { action: "revoke", revision: state.revision, id: label.id },
                })
              }
            >
              Revoke
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PrintPicker({
  prints,
  selected,
  select,
}: {
  prints: ManagedPrint[];
  selected: string[];
  select: (next: string[]) => void;
}) {
  const [filter, search] = useState("");
  const visible = prints.filter((p) =>
    printName(p).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const all = visible.every((p) => selected.includes(p.id));
  function selectVisible() {
    const ids = visible.map((p) => p.id);
    select(all ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
  }
  return (
    <div className="space-y-2">
      <Input
        type="search"
        aria-label="Find released prints"
        placeholder="Find a print or collection"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="nf-mark">{selected.length} selected</span>
        <Button
          variant="ghost"
          className="text-primary"
          disabled={!visible.length}
          onClick={selectVisible}
        >
          {all && visible.length ? "Clear results" : "Select results"}
        </Button>
      </div>
      <ul className="max-h-[35dvh] divide-y divide-line overflow-auto rounded-xl border border-line px-1">
        {visible.map((p) => (
          <li key={p.id}>
            <label className="flex min-h-12 items-center gap-4 px-3 py-2">
              <Checkbox
                checked={selected.includes(p.id)}
                onCheckedChange={() => select(toggle(selected, p.id))}
              />
              <span>
                {p.name}
                <span className="block text-meta text-muted-foreground">
                  {p.setName ?? "No set"} · {p.id.slice(-8)}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {!visible.length && <p>No eligible prints found.</p>}
    </div>
  );
}

const disclosure = {
  search:
    "Pilot members can search for each approved name even when no spare exists. A set name in a label also reveals that link.",
  set: "Members can follow this set. A live match can reveal that a print belongs to it. This doesn’t publish individual names in search.",
};
function Selection({
  state,
  preview,
  prints,
  effect,
}: Pick<Props, "state" | "preview"> & { prints: ManagedPrint[]; effect: "set" | "search" }) {
  const [names, rename] = useState<Record<string, string>>({});
  const [title, setTitle] = useState("");
  const search = prints.map((p) => ({ ...p, label: (names[p.id] ?? p.name).trim() }));
  const labels = effect === "set" ? [title.trim()] : search.map((p) => p.label);
  const used = new Set(
    state.labels.filter((l) => l.effect === effect).map((l) => l.label.toLowerCase()),
  );
  const duplicate =
    labels.some((value) => used.has(value.toLowerCase())) ||
    new Set(labels.map((v) => v.toLowerCase())).size !== labels.length;
  function review() {
    const revision = state.revision;
    preview({
      title: effect === "set" ? `Publish “${title.trim()}”?` : "Publish these names?",
      description: disclosure[effect],
      summary: (
        <div className="space-y-2 text-sm">
          <strong>Current pilot · {state.pilot.length} selected</strong>
          <p>
            {state.members
              .filter((m) => state.pilot.includes(m.id))
              .map((m) => memberName(state, m))
              .join(", ")}
          </p>
          <ul className="divide-y divide-line">
            {search.map((p) => (
              <li className="py-2" key={p.id}>
                {effect === "search" && <strong className="block text-mint">{p.label}</strong>}
                {printName(p)}
              </li>
            ))}
          </ul>
        </div>
      ),
      action: "Publish",
      command:
        effect === "set"
          ? { action: "publish", revision, effect, label: title.trim(), prints }
          : { action: "publish", revision, effect, prints: search },
    });
  }
  return (
    <div className="space-y-3">
      {effect === "set" ? (
        <label className="block font-semibold">
          Set label
          <Input
            placeholder="Hero Art"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
      ) : (
        <div className="max-h-[40dvh] space-y-3 overflow-auto p-1">
          {prints.map((p) => (
            <label key={p.id} className="block text-sm">
              {printName(p)}
              <Input
                maxLength={120}
                value={names[p.id] ?? p.name}
                onChange={(e) => rename({ ...names, [p.id]: e.target.value })}
              />
            </label>
          ))}
        </div>
      )}
      {duplicate && (
        <p className="text-warn">
          Use a different display label for each print or revoke the old label first.
        </p>
      )}
      {prints.length > 500 && <p>Review up to 500 prints at a time.</p>}
      <Button
        disabled={
          duplicate || prints.length > 500 || labels.some((value) => !value || value.length > 120)
        }
        onClick={review}
      >
        Review approval
      </Button>
    </div>
  );
}

export function LabelEditor({ state, preview, close }: Props) {
  const [effect, setEffect] = useState<"set" | "search">("search");
  const [selected, select] = useState<string[]>([]);
  const prints = state.prints.filter((p) => selected.includes(p.id));
  return (
    <Editor title="Print & set approvals" close={close}>
      <Published state={state} preview={preview} />
      {!state.pilot.length ? (
        <p>Choose pilot members before publishing labels.</p>
      ) : (
        <>
          <h4 className="border-t border-line pt-4 font-bold">Approve released prints</h4>
          <div className="flex flex-wrap gap-2">
            {(["search", "set"] as const).map((mode) => (
              <Button
                key={mode}
                aria-pressed={mode === effect}
                variant={mode === effect ? "default" : "outline"}
                onClick={() => setEffect(mode)}
              >
                {mode === "search" ? "Searchable names" : "Set matching"}
              </Button>
            ))}
          </div>
          <p className="text-sm">{disclosure[effect]}</p>
          <p className="text-sm text-muted-foreground">
            Choose only the prints you reviewed, even when Hero Art spans several collections.
            Future releases stay private.
          </p>
          <PrintPicker prints={state.prints} selected={selected} select={select} />
          {prints.length > 0 && (
            <Selection state={state} preview={preview} effect={effect} prints={prints} />
          )}
        </>
      )}
    </Editor>
  );
}
