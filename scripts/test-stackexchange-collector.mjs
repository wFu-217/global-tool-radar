import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { collectStackExchange } from "../stackexchange-collector.mjs";

class SQLiteD1Statement {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...params) { this.params = params; return this; }
  first() { return this.db.prepare(this.sql).get(...this.params) ?? null; }
  run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid || 0) } };
  }
}
class SQLiteD1 {
  constructor(db) { this.sqlite = db; }
  prepare(sql) { return new SQLiteD1Statement(this.sqlite, sql); }
}

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(`
  CREATE TABLE sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    source_url TEXT,
    source_type TEXT,
    is_active INTEGER DEFAULT 1,
    config TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE raw_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL,
    external_id TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT,
    item_url TEXT,
    author TEXT,
    published_at TEXT,
    collected_at TEXT,
    metadata TEXT,
    processing_status TEXT
  );
`);
const env = { DB: new SQLiteD1(sqlite) };
const now = Date.parse("2027-01-02T12:00:00.000Z");
const question = (id, title, created, tags) => ({
  question_id: id, title, creation_date: Math.floor(created / 1000),
  link: "https://stackoverflow.com/questions/" + id,
  tags, score: 2, answer_count: 0, is_answered: false,
  owner: { display_name: "Test Author", link: "https://stackoverflow.com/users/1/test" },
});
const mockFetch = itemsByTag => async url => {
  const tag = new URL(url).searchParams.get("tagged");
  const items = itemsByTag[tag] || [];
  return new Response(JSON.stringify({ items, quota_remaining: 295, has_more: false }), { status: 200 });
};

const first = await collectStackExchange(env, {
  scheduled: true, now, tags: ["excel", "google-sheets"], dailyLimit: 2,
  fetchImpl: mockFetch({
    excel: [question(101, "Excel formula fails with dynamic ranges", now - 60000, ["excel"])],
    "google-sheets": [question(102, "Google Sheets automation trigger is unreliable", now - 30000, ["google-sheets"])],
  }),
});
const firstBody = await first.json();
assert.equal(first.status, 200);
assert.equal(firstBody.inserted, 2);
assert.equal(firstBody.daily_inserted, 2);
assert.equal(firstBody.tags.length, 2);
assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM raw_items").get().n, 2);

let calledAfterLimit = false;
const capped = await collectStackExchange(env, {
  now: now + 3600000, tags: ["excel"],
  fetchImpl: async () => { calledAfterLimit = true; throw new Error("API should not be called after daily cap"); },
});
assert.equal((await capped.json()).reason, "daily_limit_reached");
assert.equal(calledAfterLimit, false);

const nextDay = await collectStackExchange(env, {
  now: now + 86400000, tags: ["excel", "google-sheets"], dailyLimit: 5,
  fetchImpl: mockFetch({
    excel: [question(103, "Excel export creates broken CSV files", now + 86400000 - 10000, ["excel"])],
    "google-sheets": [question(103, "Excel export creates broken CSV files", now + 86400000 - 10000, ["excel"])],
  }),
});
const nextBody = await nextDay.json();
assert.equal(nextBody.inserted, 1);
assert.equal(nextBody.duplicates, 1);
assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM raw_items").get().n, 3);

const pageOneItems = Array.from({ length: 20 }, (_, index) =>
  question(200 + index, "Automation API question " + index, now + 86400000 + index * 1000, ["api"])
);
const pageOne = await collectStackExchange(env, {
  now: now + 86400000 + 3600000, tags: ["api"], dailyLimit: 50,
  fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.get("page"), "1");
    return new Response(JSON.stringify({ items: pageOneItems, has_more: true, quota_remaining: 180 }), { status: 200 });
  },
});
assert.equal((await pageOne.json()).inserted, 20);
const sourceAfterPageOne = JSON.parse(sqlite.prepare("SELECT config FROM sources WHERE id=1").get().config);
assert.equal(sourceAfterPageOne.tag_pages.api, 2);

const pageTwo = await collectStackExchange(env, {
  now: now + 86400000 + 7200000, tags: ["api"], dailyLimit: 50,
  fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.get("page"), "2");
    return new Response(JSON.stringify({
      items: [question(220, "Automation API page two question", now + 86400000 + 30000, ["api"])],
      has_more: false, quota_remaining: 170,
    }), { status: 200 });
  },
});
assert.equal((await pageTwo.json()).inserted, 1);
const sourceAfterPageTwo = JSON.parse(sqlite.prepare("SELECT config FROM sources WHERE id=1").get().config);
assert.equal(sourceAfterPageTwo.tag_pages.api, 1);
assert.equal(sourceAfterPageTwo.tag_cursors.api, Math.floor((now + 86400000 + 30000) / 1000));

const backoff = await collectStackExchange(env, {
  now: now + 2 * 86400000, tags: ["excel"],
  fetchImpl: async () => new Response(JSON.stringify({ items: [], backoff: 30, quota_remaining: 200 }), { status: 200 }),
});
assert.ok((await backoff.json()).backoff_until);
const blocked = await collectStackExchange(env, {
  now: now + 2 * 86400000 + 1000, tags: ["excel"],
  fetchImpl: async () => { throw new Error("API should respect backoff"); },
});
assert.equal((await blocked.json()).reason, "api_backoff");

console.log("Stack Exchange collector filtering, daily cap, deduplication, and backoff tests passed.");
sqlite.close();
