// Applies prisma/migrations/*/migration.sql to a Turso (libSQL) database.
// The Prisma CLI can't migrate a libsql:// URL, so this is the production
// path (CLAUDE.md section 11, "Migration & rollout").
//
//   TURSO_DATABASE_URL=libsql://... TURSO_AUTH_TOKEN=... npx tsx scripts/turso-migrate.ts [--dry-run]
//
// Applied migrations are recorded in `_turso_migrations`. Each migration runs
// atomically together with its record, via libSQL's migrate() (one
// transaction, foreign keys off - what Prisma's table rebuilds expect; the
// PRAGMA lines in the SQL are dropped for that reason).
//
// A database that already has the app's tables but no record (e.g. created by
// hand) is refused unless you say which migration it is already at:
//   --baseline=20260723000258_add_variant_expiry
// marks that migration and every earlier one as applied without running them.
//
// A file: URL works too, for rehearsing on a COPY of a local database.
import "dotenv/config";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";

const MIGRATIONS_DIR = path.join(__dirname, "..", "prisma", "migrations");

export function splitStatements(sql: string): string[] {
  return sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^PRAGMA\b/i.test(s));
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const baseline = args.find((a) => a.startsWith("--baseline="))?.split("=")[1];
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error("Set TURSO_DATABASE_URL (and TURSO_AUTH_TOKEN for a libsql:// URL).");

  const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  console.log(`Target: ${url.split("?")[0]}`);

  const migrations = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  if (baseline && !migrations.includes(baseline)) throw new Error(`Unknown baseline migration ${baseline}`);

  const hasTracker =
    (await client.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_turso_migrations'")).rows
      .length > 0;
  if (!hasTracker && !dryRun) {
    await client.execute("CREATE TABLE _turso_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  }
  const applied = new Set(
    hasTracker
      ? (await client.execute("SELECT name FROM _turso_migrations")).rows.map((r) => String(r.name))
      : [],
  );

  if (applied.size === 0) {
    const tables = await client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('Product', 'Sale', 'Business')",
    );
    if (tables.rows.length > 0 && !baseline) {
      throw new Error(
        "This database already has app tables but no migration record. Re-run with " +
          "--baseline=<the last migration it already has> (see prisma/migrations).",
      );
    }
    if (baseline) {
      const upTo = migrations.slice(0, migrations.indexOf(baseline) + 1);
      console.log(`Baseline: marking ${upTo.length} migration(s) as already applied.`);
      if (!dryRun) {
        const now = new Date().toISOString();
        await client.batch(
          upTo.map((name) => ({ sql: "INSERT INTO _turso_migrations (name, applied_at) VALUES (?, ?)", args: [name, now] })),
          "write",
        );
      }
      upTo.forEach((m) => applied.add(m));
    }
  } else if (baseline) {
    throw new Error("--baseline is only for a database with no migration record.");
  }

  const pending = migrations.filter((m) => !applied.has(m));
  if (pending.length === 0) {
    console.log("Up to date - nothing to apply.");
    return;
  }
  for (const name of pending) {
    const statements = splitStatements(readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf8"));
    if (dryRun) {
      console.log(`would apply ${name} (${statements.length} statements)`);
      continue;
    }
    await client.migrate([
      ...statements.map((sql) => ({ sql, args: [] })),
      { sql: "INSERT INTO _turso_migrations (name, applied_at) VALUES (?, ?)", args: [name, new Date().toISOString()] },
    ]);
    console.log(`applied ${name} (${statements.length} statements)`);
  }
  if (dryRun) return;

  const fk = await client.execute("PRAGMA foreign_key_check");
  if (fk.rows.length > 0) throw new Error(`foreign_key_check found ${fk.rows.length} problem row(s)`);
  console.log("foreign_key_check: clean");
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
