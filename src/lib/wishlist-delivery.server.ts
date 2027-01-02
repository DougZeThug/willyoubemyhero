import { leagueDay, LEAGUE_TIME_ZONE } from "./league-day";

// No provider, alias mutation, worker registration or browser target. A
// production implementation must prove the entire binding on every attempt.
const destination = "/players/trade?wishlist=1";
export const update = {
  title: "Trade update",
  body: "A card on your wishlist may be available.",
  destination,
} as const;
type Binding = {
  actor: string;
  installation: string;
  session: string;
  consent: string;
  project: string;
};
export type Lease = Binding & {
  id: string;
  lease: string;
  day: string;
  started: number;
  expires: number;
};
export type Proof = Binding & {
  active: boolean;
  category: "wishlist" | "pull";
  count: number;
  until: number;
  destination: string;
};
type Adapter = {
  verify: (installation: string) => Promise<Proof | null>;
  // Atomically consume the lease, recheck unseen eligibility and mark unknown
  // before network I/O. Only a positive receipt may advance unknown to sent.
  consume: (job: Lease) => Promise<boolean>;
  deliver: (installation: string, payload: typeof update) => Promise<void>;
};
export function inWindow(job: Lease, now: number) {
  const date = new Date(now);
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: LEAGUE_TIME_ZONE,
      hourCycle: "h23",
      hour: "2-digit",
    }).format(date),
  );
  return (
    hour >= 9 &&
    hour < 21 &&
    leagueDay(date) === job.day &&
    job.started + 900000 <= now &&
    now < Math.min(job.expires, job.started + 86400000)
  );
}
function matchesProof(proof: Proof, job: Lease, now: number) {
  return !(
    !proof.active ||
    proof.category !== "wishlist" ||
    proof.count !== 1 ||
    proof.destination !== destination ||
    !Number.isFinite(proof.until) ||
    proof.until <= now ||
    proof.actor !== job.actor ||
    proof.session !== job.session ||
    proof.installation !== job.installation ||
    proof.consent !== job.consent ||
    proof.project !== job.project
  );
}
export async function dispatchWishlist(
  job: Lease,
  adapter: Adapter,
  enabled: () => boolean,
  clock = Date.now,
) {
  if (!enabled() || !inWindow(job, clock())) return "paused";
  const proof = await adapter.verify(job.installation);
  if (!proof || !matchesProof(proof, job, clock())) return "unverified";
  if (!enabled() || !inWindow(job, clock()) || !(await adapter.consume(job))) return "cancelled";
  if (!enabled() || !inWindow(job, clock()) || proof.until <= clock()) return "cancelled";
  try {
    await adapter.deliver(job.installation, update);
    return "sent";
  } catch {
    return "unknown";
  }
}
