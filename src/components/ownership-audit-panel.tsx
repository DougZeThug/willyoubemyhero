import { useMemo, useState } from "react";
import { plural } from "@/components/plural";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ChevronDown, RefreshCw, SearchCheck, TriangleAlert } from "lucide-react";
import {
  attachDeviceToPlayer,
  getOwnershipAudit,
  resolveCardRestore,
} from "@/lib/ownership-audit.functions";
import type { CardRestore, OwnershipRow } from "@/lib/ownership-audit.functions";
import { startAdminSessionFromAccount } from "@/lib/admin.functions";
import { setAdminToken } from "@/lib/admin-token";
import { useAuthUser } from "@/hooks/use-account";
import { useAdminAction } from "@/hooks/use-admin-action";
import { AdminSection } from "@/components/admin-section";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * "Why can't I see my card in trades?", answered.
 *
 * Two failure modes, both invisible from every other screen: cards filed against
 * a DEVICE rather than a player (a pack opened before they claimed anything), and
 * players nobody can send an offer to because they never claimed a code or picked
 * a name. Both show here, and the first is repairable in one tap.
 *
 * On a phone all three lists at once is a wall of scroll, so they live behind a
 * segmented control and the attach controls stay folded until a device is tapped.
 */

type Tab = "devices" | "restores" | "unreachable" | "holdings";

const restoreKey = (row: CardRestore) => `${row.participantId}:${row.eventParticipantId}`;

function auditMeta(toRestore: number, loose: number): string {
  if (toRestore > 0) return `${toRestore} to restore`;
  return loose > 0 ? `${loose} loose` : "all filed";
}

/** Shown to a PIN unlock: how to get one that names the signed-in account. */
function AccountNeeded({ eventId }: { eventId: string }) {
  const qc = useQueryClient();
  const accountFn = useServerFn(startAdminSessionFromAccount);
  const { user } = useAuthUser();
  const { busy, run } = useAdminAction();

  async function switchToAccount(userId: string) {
    await run("Could not switch to your account", async () => {
      const res = await accountFn({ data: undefined });
      if (!res.ok) throw new Error("This account isn't on the admin list");
      setAdminToken(res.token, userId);
      await qc.invalidateQueries({ queryKey: ["ownership-audit", eventId] });
      return "Admin account confirmed";
    });
  }

  return (
    <div className="mb-3 rounded-lg border border-warn/40 bg-warn/10 p-3">
      <p className="text-xs text-foreground">
        Moving or restoring cards needs an admin account. A PIN isn&apos;t enough.
        {!user && " Sign in with that account first."}
      </p>
      {user && (
        <Button
          size="sm"
          variant="outline"
          className="mt-2 min-h-11 w-full sm:min-h-9"
          onClick={() => void switchToAccount(user.id)}
          disabled={busy}
        >
          Use my admin account
        </Button>
      )}
    </div>
  );
}

function UnreachableList({ players }: { players: OwnershipRow[] }) {
  return (
    <>
      <p className="mb-2 text-xs text-muted-foreground">
        No claimed code and no account — they never appear as a trade partner.
      </p>
      {players.length === 0 ? (
        <p className="text-xs text-muted-foreground">Everyone can receive an offer.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {players.map((p) => (
            <li
              key={p.participantId}
              className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-1 text-xs font-semibold text-foreground"
            >
              {p.name}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function RestoreList({
  rows,
  canRepair,
  busyKey,
  onSettle,
}: {
  rows: CardRestore[];
  canRepair: boolean;
  busyKey: string | null;
  onSettle: (row: CardRestore, restore: boolean) => void;
}) {
  return (
    <>
      <p className="mb-2 text-xs text-muted-foreground">
        A phone said it held these cards, but no recorded pack backs them. Restore the ones you
        believe.
      </p>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nothing waiting.</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {rows.map((row) => {
            const key = restoreKey(row);
            return (
              <li key={key} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-foreground">
                    {row.playerName}
                  </span>
                  <span className="block text-xs text-muted-foreground">{row.cardName} card</span>
                </span>
                <Button
                  size="sm"
                  className="h-10 shrink-0"
                  onClick={() => onSettle(row, true)}
                  disabled={!canRepair || busyKey === key}
                >
                  Restore
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-10 shrink-0"
                  onClick={() => onSettle(row, false)}
                  disabled={!canRepair || busyKey === key}
                >
                  Dismiss
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function OwnershipAuditPanel({ eventId }: { eventId: string }) {
  const qc = useQueryClient();
  const auditFn = useServerFn(getOwnershipAudit);
  const attachFn = useServerFn(attachDeviceToPlayer);
  const restoreFn = useServerFn(resolveCardRestore);
  const { busyKey: busy, run } = useAdminAction();
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [openDevice, setOpenDevice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("devices");
  const [showEmpty, setShowEmpty] = useState(false);

  const audit = useQuery({
    queryKey: ["ownership-audit", eventId],
    queryFn: () => auditFn({ data: { eventId } }),
    staleTime: 30_000,
  });

  const players = useMemo(() => audit.data?.players ?? [], [audit.data?.players]);
  const stranded = audit.data?.stranded ?? [];
  const restores = audit.data?.restores ?? [];
  const canRepair = audit.data?.canRepair ?? false;
  const unreachable = players.filter((p) => !p.reachable);
  const holders = players.filter((p) => p.rosterCopies > 0 || p.secrets > 0);
  const empties = players.filter((p) => p.rosterCopies === 0 && p.secrets === 0);

  async function attach(guestId: string) {
    const participantId = targets[guestId];
    if (!participantId) {
      toast.error("Pick who this device belongs to");
      return;
    }
    const name = players.find((p) => p.participantId === participantId)?.name ?? "that player";
    if (!confirm(`Move this device's cards onto ${name}? This can't be undone.`)) return;
    await run(
      "Could not move those cards",
      async () => {
        const res = await attachFn({ data: { eventId, guestId, participantId } });
        toast.success(`${res.name} now holds ${plural(res.secrets, "secret")}`);
        setOpenDevice(null);
        await qc.invalidateQueries();
      },
      guestId,
    );
  }

  async function settle(row: CardRestore, restore: boolean) {
    if (!restore && !confirm(`Remove ${row.cardName} from ${row.playerName}'s restore list?`)) {
      return;
    }
    await run(
      "Could not update that card",
      async () => {
        await restoreFn({
          data: {
            eventId,
            participantId: row.participantId,
            eventParticipantId: row.eventParticipantId,
            restore,
          },
        });
        await qc.invalidateQueries();
        return restore ? `${row.cardName} restored to ${row.playerName}` : "Removed from the list";
      },
      restoreKey(row),
    );
  }

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "devices", label: "Loose", count: stranded.length },
    { id: "restores", label: "Restore", count: restores.length },
    { id: "unreachable", label: "Can't trade", count: unreachable.length },
    { id: "holdings", label: "Holdings", count: holders.length },
  ];

  return (
    <AdminSection
      icon={<SearchCheck className="h-4 w-4 shrink-0" />}
      title="Card Ownership Audit"
      meta={auditMeta(restores.length, stranded.length)}
    >
      <div className="mb-3 flex items-center gap-2">
        <div className="grid min-w-0 flex-1 grid-cols-4 gap-1 rounded-lg border border-line bg-black/40 p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center rounded-md px-1.5 text-xs font-semibold leading-tight transition-colors sm:flex-row sm:gap-1 pointer-fine:min-h-9",
                tab === t.id
                  ? "bg-primary/20 text-primary shadow-inner"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
              <span className="tabular-nums opacity-70">{t.count}</span>
            </button>
          ))}
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 px-2"
          aria-label="Refresh audit"
          onClick={() => audit.refetch()}
          disabled={audit.isFetching}
        >
          <RefreshCw className={cn("h-4 w-4", audit.isFetching && "animate-spin")} />
        </Button>
      </div>

      {audit.data?.canRepair === false && <AccountNeeded eventId={eventId} />}

      {audit.isPending ? (
        <p className="text-xs text-muted-foreground">Counting collections…</p>
      ) : tab === "devices" ? (
        <>
          <p className="mb-2 text-xs text-muted-foreground">
            Cards filed against a phone still show in that phone&apos;s vault, but nobody can trade
            for them. Tap a device, pick who was holding it, and the cards move across for good.
          </p>
          {stranded.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Every card in the league belongs to a player.
            </p>
          ) : (
            <ul className="divide-y divide-white/5">
              {stranded.map((d) => {
                const open = openDevice === d.guestId;
                return (
                  <li key={d.guestId}>
                    <button
                      type="button"
                      onClick={() => setOpenDevice(open ? null : d.guestId)}
                      className="flex min-h-11 w-full items-center gap-2 py-2 text-left"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-mono text-xs text-foreground">
                          {d.guestId.slice(0, 8)}…
                          {d.signedIn && (
                            <span className="ml-1.5 text-meta text-warn">account</span>
                          )}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {d.firstSeen ?? "—"} → {d.lastSeen ?? "—"}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs font-semibold text-primary">
                        {plural(d.secrets, "secret")}
                        <span className="block text-meta font-semibold text-muted-foreground">
                          {plural(d.packOpens, "pack")}
                          {/* Only when there are any. A device is listed the
                              moment it holds packs or rungs as well as secrets,
                              so a row reading "0 secrets, 0 packs" with nothing
                              else on it would be the panel pointing at a device
                              and declining to say why. */}
                          {d.milestoneClaims > 0 && <> · {plural(d.milestoneClaims, "rung")}</>}
                        </span>
                      </span>
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          "h-4 w-4 shrink-0 text-primary/70 transition-transform",
                          open && "rotate-180",
                        )}
                      />
                    </button>

                    {open && (
                      <div className="pb-3">
                        {d.sample.length > 0 && (
                          <p className="mb-2 text-xs text-muted-foreground">
                            Holding: {d.sample.join(", ")}
                          </p>
                        )}
                        <div className="flex gap-2">
                          <select
                            // Every neighbouring dropdown carries one; this
                            // was the only one announcing itself as "combo box".
                            aria-label="Which player this device belongs to"
                            // 40px and 12px unconditionally, where its neighbours are
                            // touch-first with a `pointer-fine:` release. Under
                            // 16px iOS zooms the page on focus, and this is the
                            // one control that ends a "why can't I see my card"
                            // conversation.
                            className="min-h-11 w-full min-w-0 rounded-md border border-border-strong bg-background px-2 text-base text-foreground pointer-fine:min-h-0 pointer-fine:text-xs"
                            value={targets[d.guestId] ?? ""}
                            onChange={(e) =>
                              setTargets((t) => ({ ...t, [d.guestId]: e.target.value }))
                            }
                          >
                            <option value="">Belongs to…</option>
                            {players.map((p) => (
                              <option key={p.participantId} value={p.participantId}>
                                {p.name}
                                {p.isCollector ? " (collector)" : ""}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            className="h-10 shrink-0"
                            onClick={() => attach(d.guestId)}
                            disabled={!canRepair || busy === d.guestId}
                          >
                            {busy === d.guestId ? "Moving…" : "Attach"}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : tab === "restores" ? (
        <RestoreList
          rows={restores}
          canRepair={canRepair}
          busyKey={busy}
          onSettle={(row, restore) => void settle(row, restore)}
        />
      ) : tab === "unreachable" ? (
        <UnreachableList players={unreachable} />
      ) : (
        <>
          <ul className="divide-y divide-white/5">
            {holders.map((p) => (
              <HolderRow key={p.participantId} p={p} />
            ))}
            {holders.length === 0 && (
              <li className="py-2 text-xs text-muted-foreground">Nobody holds a card yet.</li>
            )}
          </ul>

          {empties.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowEmpty((v) => !v)}
                className="mt-3 flex min-h-10 w-full items-center justify-between gap-2 text-left text-xs font-semibold text-muted-foreground"
              >
                No cards yet ({empties.length})
                <ChevronDown
                  aria-hidden
                  className={cn("h-4 w-4 transition-transform", showEmpty && "rotate-180")}
                />
              </button>
              {showEmpty && (
                <ul className="flex flex-wrap gap-1.5 pb-1">
                  {empties.map((p) => (
                    <li
                      key={p.participantId}
                      className="rounded-full border border-white/10 px-2.5 py-1 text-xs text-muted-foreground"
                    >
                      {p.name}
                      {!p.reachable && (
                        <TriangleAlert
                          className="ml-1 inline h-3 w-3 align-[-1px] text-warn"
                          aria-label="unreachable"
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </AdminSection>
  );
}

/** Name on the left, three labelled stat pills on the right — survives 360px. */
function HolderRow({ p }: { p: OwnershipRow }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2">
      <span className="min-w-0 truncate text-xs font-semibold text-foreground">
        {p.name}
        {p.isCollector && <span className="ml-1 text-meta text-muted-foreground">collector</span>}
        {!p.reachable && (
          <TriangleAlert
            className="ml-1 inline h-3 w-3 align-[-1px] text-warn"
            aria-label="unreachable"
          />
        )}
      </span>
      <span className="flex shrink-0 gap-1.5">
        <Stat label="Cards" value={p.rosterCopies} />
        <Stat label="Secret" value={p.secrets} />
        <Stat label="Trade" value={`${p.tradeableRoster}+${p.tradeableSecrets}`} muted />
      </span>
    </li>
  );
}

function Stat({ label, value, muted }: { label: string; value: number | string; muted?: boolean }) {
  return (
    <span
      className={cn(
        "min-w-11 rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-center",
        muted ? "text-muted-foreground" : "text-foreground",
      )}
    >
      <span className="block text-xs font-bold tabular-nums leading-tight">{value}</span>
      <span className="block text-label text-muted-foreground">{label}</span>
    </span>
  );
}
