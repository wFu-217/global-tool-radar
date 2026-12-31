import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { runDemandWatchlistAccumulation } from "../worker.js";

class SQLiteD1Statement {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...params) { this.params = params; return this; }
  all() { return { results: this.db.prepare(this.sql).all(...this.params) }; }
  first() { return this.db.prepare(this.sql).get(...this.params) ?? null; }
  run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid || 0) } };
  }
}

class SQLiteD1 {
  constructor(db) { this.sqlite = db; }
  prepare(sql) { return new SQLiteD1Statement(this.sqlite, sql); }
  batch(statements) {
    this.sqlite.exec("BEGIN");
    try {
      const results = statements.map(statement => statement.run());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys = ON;");
sqlite.exec(`
  CREATE TABLE raw_items (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    published_at TEXT,
    collected_at TEXT,
    source_id INTEGER,
    metadata TEXT
  );
  CREATE TABLE sources (id INTEGER PRIMARY KEY, platform TEXT);
`);
sqlite.exec(readFileSync("migrations/0004_demand_watchlist_v1.sql", "utf8"));

sqlite.prepare("INSERT INTO sources (id,platform) VALUES (1,'GitHub'),(2,'Hacker News'),(3,'GitHub')").run();
const addItem = sqlite.prepare(
  "INSERT INTO raw_items (id,title,published_at,collected_at,source_id,metadata) VALUES (?,?,?,?,?,?)"
);
const metadata = (category, signalType = "user_problem") => JSON.stringify({
  screening: { version: "v1", category, signal_type: signalType, confidence: 0.9 }
});
addItem.run(1,"Roundcube fails to parse short BODYSTRUCTURE token lists","2026-12-30T10:00:00.000Z",null,1,metadata("developer_tools"));
addItem.run(2,"Roundcube fails to parse short BODYSTRUCTURE token lists on multipart messages","2026-12-30T11:00:00.000Z",null,2,metadata("developer_tools"));
addItem.run(3,"n8n OAuth token refresh fails after reconnecting workflow","2026-12-30T12:00:00.000Z",null,3,metadata("automation_ai"));
addItem.run(4,"Mail server fails to parse short MIME body token lists","2026-12-30T13:00:00.000Z",null,1,metadata("email_communication"));

sqlite.prepare(
  "INSERT INTO demand_watchlist_candidates (id,display_title,category,first_seen_at,last_seen_at) VALUES (?,?,?,?,?)"
).run("mail-a","Mail server fails to parse short MIME body","email_communication","2026-12-29T00:00:00.000Z","2026-12-29T00:00:00.000Z");
sqlite.prepare(
  "INSERT INTO demand_watchlist_candidates (id,display_title,category,first_seen_at,last_seen_at) VALUES (?,?,?,?,?)"
).run("mail-b","Mail server fails to parse short MIME token lists","email_communication","2026-12-29T00:00:00.000Z","2026-12-29T00:00:00.000Z");

const env = { DB: new SQLiteD1(sqlite) };
const first = await runDemandWatchlistAccumulation(env, 500);
assert.equal(first.schema_ready, true);
assert.equal(first.scanned, 4);
assert.equal(first.attached, 3);
assert.equal(first.ambiguous, 1);
assert.equal(first.created_candidates, 2);
assert.equal(first.already_assigned, 0);

const roundcube = sqlite.prepare(
  "SELECT c.id,COUNT(e.id) AS evidence_count,COUNT(DISTINCT e.platform) AS platform_count " +
  "FROM demand_watchlist_candidates c JOIN demand_watchlist_evidence e ON e.candidate_id=c.id " +
  "WHERE c.id='raw-2' GROUP BY c.id"
).get();
assert.deepEqual({ ...roundcube }, { id: "raw-2", evidence_count: 2, platform_count: 2 });

const n8n = sqlite.prepare(
  "SELECT COUNT(*) AS evidence_count FROM demand_watchlist_evidence WHERE raw_item_id=3 AND candidate_id='raw-3'"
).get();
assert.equal(n8n.evidence_count, 1);

const unresolved = sqlite.prepare(
  "SELECT possible_candidate_ids_json FROM demand_watchlist_unresolved WHERE raw_item_id=4 AND resolved_at IS NULL"
).get();
assert.deepEqual(JSON.parse(unresolved.possible_candidate_ids_json), ["mail-b","mail-a"]);

const second = await runDemandWatchlistAccumulation(env, 500);
assert.equal(second.scanned, 0);
assert.equal(second.attached, 0);
assert.equal(second.ambiguous, 0);
assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM demand_watchlist_evidence").get().n, 3);
assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM demand_watchlist_unresolved WHERE resolved_at IS NULL").get().n, 1);

console.log("Demand watchlist batched accumulation and idempotency tests passed.");
sqlite.close();
