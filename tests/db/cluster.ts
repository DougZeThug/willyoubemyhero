// A throwaway Postgres, not `supabase start`: no Docker, seconds in CI. bootstrap.sql recreates the
// roles, publication and storage schema; it proves the database, not the API.
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

// Fixed locations, tried after any versioned /usr/lib/postgresql/<n>/bin.
const PG_FIXED_DIRS = [
  "/usr/local/bin",
  // Nix-style images (the Lovable sandbox among them) put the postgres
  // binaries straight on PATH rather than in a versioned directory.
  "/usr/bin",
  "/bin",
];

/** Newest first. A hard-coded major version went stale the day a runner image moved on. */
export function versionedBinDirs(root = "/usr/lib/postgresql"): string[] {
  try {
    return readdirSync(root)
      .filter((v) => /^\d+(\.\d+)?$/.test(v))
      .sort((a, b) => Number(b) - Number(a))
      .map((v) => path.join(root, v, "bin"));
  } catch {
    return [];
  }
}

export const DB_NAME = "wwbh_test";
const OWNER = "wwbh_owner";

/** PG_BIN_DIR wins only if it holds initdb; CI's guess at a missing directory falls through to the
 * search. */
export function pickPgBinDir(opts: {
  fromEnv?: string;
  versioned: string[];
  fixed: string[];
  has: (dir: string) => boolean;
}): string {
  if (opts.fromEnv && opts.has(opts.fromEnv)) return opts.fromEnv;
  for (const dir of [...opts.versioned, ...opts.fixed]) {
    if (opts.has(dir)) return dir;
  }
  throw new Error(
    "No postgres binaries found. Install postgresql, or set PG_BIN_DIR to the directory holding initdb.",
  );
}

function pgBinDir(): string {
  return pickPgBinDir({
    fromEnv: process.env.PG_BIN_DIR,
    versioned: versionedBinDirs(),
    fixed: PG_FIXED_DIRS,
    has: (dir) => existsSync(path.join(dir, "initdb")),
  });
}

export type Cluster = {
  connectionString: string;
  stop: () => Promise<void>;
};

/** Postgres refuses root, which container CI often is, so binaries run via `setpriv` as `postgres`.
 */
function privilegeDropper() {
  if (process.getuid?.() !== 0) {
    return { wrap: (cmd: string, args: string[]) => ({ cmd, args }), needsChown: false };
  }
  const user = process.env.PG_RUN_AS ?? "postgres";
  return {
    needsChown: true,
    user,
    wrap: (cmd: string, args: string[]) => ({
      cmd: "setpriv",
      args: [`--reuid=${user}`, `--regid=${user}`, "--clear-groups", cmd, ...args],
    }),
  };
}

/** initdb, start, create, then bootstrap.sql and every migration in filename order, as the Supabase
 * CLI does. */
export async function startCluster(): Promise<Cluster> {
  const bin = pgBinDir();
  const dropper = privilegeDropper();
  const root = await mkdtemp(path.join(tmpdir(), "wwbh-pg-"));
  const dataDir = path.join(root, "data");
  const socketDir = path.join(root, "sock");
  await run("mkdir", ["-p", socketDir]);
  if (dropper.needsChown) {
    // The cluster's own user has to own everything it writes to.
    await run("chmod", ["755", root]);
    await run("chown", ["-R", `${dropper.user}:${dropper.user}`, root]);
  }

  const env = { ...process.env, PGHOST: socketDir, PGUSER: OWNER, PGDATABASE: "postgres" };
  const pg = (name: string, args: string[]) => {
    const { cmd, args: full } = dropper.wrap(path.join(bin, name), args);
    return run(cmd, full, { env, maxBuffer: 32 * 1024 * 1024 });
  };

  await pg("initdb", ["-D", dataDir, "-U", OWNER, "--auth=trust", "--encoding=UTF8"]);

  // A unix socket keeps it off TCP ports. `-l` is required: without it the daemon holds our stdout
  // and execFile never returns.
  await pg("pg_ctl", [
    "-D",
    dataDir,
    "-l",
    path.join(root, "server.log"),
    "-o",
    `-k ${socketDir} -c listen_addresses=''`,
    "-w",
    "start",
  ]);

  const stop = async () => {
    try {
      await pg("pg_ctl", ["-D", dataDir, "-m", "immediate", "-w", "stop"]);
    } catch {
      /* already down */
    }
    await rm(root, { recursive: true, force: true });
  };

  try {
    await pg("createdb", [DB_NAME]);
    await applySchema(pg);
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    connectionString: `postgresql://${OWNER}@localhost/${DB_NAME}?host=${encodeURIComponent(socketDir)}`,
    stop,
  };
}

type PgRunner = (name: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;

/** The original Supabase history followed by new migrations in Drizzle journal order. */
export async function migrationFiles(): Promise<string[]> {
  const dir = path.resolve(import.meta.dirname, "../../supabase/migrations");
  // Keep the original Supabase history intact, but install the feed only from
  // the journal below so a missing production migration fails the RPC tests.
  const mirrored = new Set([
    "20270101120000_pull_activity.sql",
    "20270101120100_pull_delivery.sql",
    "20270102013000_community.sql",
  ]);
  const names = (await readdir(dir)).filter((f) => f.endsWith(".sql") && !mirrored.has(f)).sort();
  const laterDir = path.resolve(import.meta.dirname, "../../drizzle/migrations");
  // Lovable applies the journal. Reading loose SQL files here could test a function
  // that never ships. Entries through 0011 duplicate the original history.
  const journal: { entries: { idx: number; tag: string }[] } = JSON.parse(
    await readFile(path.join(laterDir, "meta/_journal.json"), "utf8"),
  );
  const later = journal.entries.filter(({ idx }) => idx >= 12).map(({ tag }) => `${tag}.sql`);
  return [...names.map((n) => path.join(dir, n)), ...later.map((n) => path.join(laterDir, n))];
}

async function applySchema(pg: PgRunner) {
  const files = [path.resolve(import.meta.dirname, "bootstrap.sql"), ...(await migrationFiles())];
  for (const file of files) {
    // ON_ERROR_STOP so a broken migration fails the run at that statement
    // rather than cascading into a hundred confusing follow-on errors.
    const { stderr } = await pg("psql", ["-v", "ON_ERROR_STOP=1", "-q", "-d", DB_NAME, "-f", file]);
    if (/^ERROR/m.test(stderr)) {
      throw new Error(`${path.basename(file)} failed:\n${stderr}`);
    }
  }
}
