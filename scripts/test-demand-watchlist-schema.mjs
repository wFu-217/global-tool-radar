import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("CREATE TABLE raw_items (id INTEGER PRIMARY KEY); CREATE TABLE sources (id INTEGER PRIMARY KEY);");
db.exec(readFileSync("migrations/0004_demand_watchlist_v1.sql", "utf8"));

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
assert.ok(tables.includes("demand_watchlist_candidates"));
assert.ok(tables.includes("demand_watchlist_evidence"));
assert.ok(tables.includes("demand_watchlist_unresolved"));

db.prepare("INSERT INTO raw_items (id) VALUES (1),(2)").run();
db.prepare("INSERT INTO sources (id) VALUES (7)").run();
db.prepare(
  "INSERT INTO demand_watchlist_candidates (id,display_title,category,first_seen_at,last_seen_at) VALUES (?,?,?,?,?)"
).run("raw-1","Roundcube BODYSTRUCTURE parsing","developer_tools","2026-01-01T00:00:00.000Z","2026-01-01T00:00:00.000Z");
db.prepare(
  "INSERT INTO demand_watchlist_evidence (candidate_id,raw_item_id,source_id,platform,signal_type,evidence_at,match_basis,similarity_score) VALUES (?,?,?,?,?,?,?,?)"
).run("raw-1",1,7,"GitHub","user_problem","2026-01-01T00:00:00.000Z","seed_raw_item",null);

assert.throws(() => db.prepare(
  "INSERT INTO demand_watchlist_evidence (candidate_id,raw_item_id,platform,signal_type,evidence_at,match_basis) VALUES (?,?,?,?,?,?)"
).run("raw-1",1,"GitHub","user_problem","2026-01-02T00:00:00.000Z","duplicate"));

assert.throws(() => db.prepare(
  "INSERT INTO demand_watchlist_evidence (candidate_id,raw_item_id,platform,signal_type,evidence_at,match_basis,similarity_score) VALUES (?,?,?,?,?,?,?)"
).run("raw-1",2,"GitHub","user_problem","2026-01-02T00:00:00.000Z","bad_score",1.2));

db.prepare(
  "INSERT INTO demand_watchlist_unresolved (raw_item_id,possible_candidate_ids_json,match_basis) VALUES (?,?,?)"
).run(2,'["raw-1"]',"title_similarity_ambiguous");
assert.throws(() => db.prepare(
  "INSERT INTO demand_watchlist_unresolved (raw_item_id,possible_candidate_ids_json,match_basis) VALUES (?,?,?)"
).run(1,"not-json","invalid_json"));

db.prepare("DELETE FROM sources WHERE id=7").run();
assert.equal(db.prepare("SELECT source_id FROM demand_watchlist_evidence WHERE raw_item_id=1").get().source_id,null);
assert.throws(() => db.prepare("DELETE FROM raw_items WHERE id=1").run());

console.log("Demand watchlist SQLite schema tests passed.");
db.close();
