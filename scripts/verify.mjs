import { readFileSync, existsSync } from "node:fs";
import { chooseDemandWatchlistMatch, demandWatchlistSeedId } from "../demand-watchlist.mjs";

let failed = false;
function fail(message) {
  console.error("FAIL: " + message);
  failed = true;
}
function pass(message) {
  console.log("PASS: " + message);
}

for (const file of ["worker.js", "index.html", ".github/workflows/deploy.yml"]) {
  if (!existsSync(file)) fail("Required project file is missing: " + file);
  else pass("Found " + file);
}

if (existsSync("worker.js")) {
  const worker = readFileSync("worker.js", "utf8");
  const checks = [
    ["Worker fetch handler", /async fetch\s*\(/],
    ["Worker scheduled handler", /async scheduled\s*\(/],
    ["Rule-based auto-review pipeline", /runRuleBasedAutoReview\s*\(/],
    ["Similarity review pipeline", /runSimilarityReview\s*\(/],
    ["Health endpoint", /path\s*===\s*["']\/api\/health["']/],
    ["Hacker News collector", /collectHackerNews\s*\(/],
    ["Scheduled Hacker News integration", /hackernews_collection/],
    ["Hacker News admin collection endpoint", /collect-hackernews/],
    ["Demand quality scoring", /runDemandQualityReview/],
  ["Cross-source corroboration", /cross_platform_candidates/],
  ["Admin quality scoring endpoint", /demand-quality-review/],
];
  for (const [label, pattern] of checks) {
    if (!pattern.test(worker)) fail("Missing expected capability: " + label);
    else pass("Detected " + label);
  }
}

if (existsSync("index.html")) {
  const html = readFileSync("index.html", "utf8");
  if (!/<html[\s>]/i.test(html)) fail("index.html has no HTML root element");
  else pass("Website HTML root is present");
  if (!/<\/html\s*>/i.test(html)) fail("index.html has no closing html tag");
  else pass("Website HTML closing tag is present");
}



if (existsSync("migrations/0003_add_automation_run_history.sql")) {
  const migration = readFileSync("migrations/0003_add_automation_run_history.sql", "utf8");
  if (!/CREATE TABLE IF NOT EXISTS automation_runs/i.test(migration)) fail("Automation run history migration is missing");
  else pass("Automation run history migration is present");
} else {
  fail("Automation run history migration is missing");
}

if (existsSync("worker.js")) {
  const worker = readFileSync("worker.js", "utf8");
  if (!/INSERT INTO automation_runs/.test(worker)) fail("Scheduled automation does not record run start");
  else pass("Scheduled automation records run start");
  if (!/UPDATE automation_runs SET status/.test(worker)) fail("Scheduled automation does not record run completion");
  else pass("Scheduled automation records run completion");
}

if (existsSync("migrations/0004_demand_watchlist_v1.sql")) {
  const migration = readFileSync("migrations/0004_demand_watchlist_v1.sql", "utf8");
  const checks = [
    ["stable candidate table", /CREATE TABLE IF NOT EXISTS demand_watchlist_candidates/i],
    ["unique Raw Item evidence", /raw_item_id INTEGER NOT NULL UNIQUE/i],
    ["evidence-to-candidate relationship", /candidate_id TEXT NOT NULL[\\s\\S]*REFERENCES demand_watchlist_candidates/i],
    ["ambiguity queue", /CREATE TABLE IF NOT EXISTS demand_watchlist_unresolved/i],
    ["bounded similarity score", /similarity_score REAL CHECK/i],
    ["no automatic migration execution", /NOT applied automatically/i],
  ];
  for (const [label, pattern] of checks) {
    if (!pattern.test(migration)) fail("Demand watchlist migration is missing " + label);
    else pass("Demand watchlist migration includes " + label);
  }
} else {
  fail("Demand watchlist migration is missing");
}


if (existsSync("worker.js")) {
  const worker = readFileSync("worker.js", "utf8");
  const checks = [
    ["scheduled demand watchlist accumulation", /runDemandWatchlistAccumulation\(env,500\)/],
    ["authenticated read-only demand watchlist API", /path===["']\/api\/admin\/demand-watchlist["']&&method===["']GET["']/],
    ["watchlist excludes demo data", /json_extract\(r\.metadata,'\$\.test_data'\)/],
    ["watchlist never creates Needs", /needs_created:0/],
    ["watchlist is integrated into admin UI", /Persistent Demand Watchlist/],
  ];
  for (const [label, pattern] of checks) {
    if (!pattern.test(worker)) fail("Missing demand watchlist safeguard: " + label);
    else pass("Detected " + label);
  }
}

const watchlistMatchTest = chooseDemandWatchlistMatch(
  "Roundcube cannot parse short BODYSTRUCTURE token lists correctly",
  "developer_tools",
  [{id:"raw-1",category:"developer_tools",display_title:"Roundcube fails to parse short BODYSTRUCTURE token lists"}],
);
if (watchlistMatchTest.status !== "match" || watchlistMatchTest.best.candidate.id !== "raw-1")
  fail("Demand watchlist matching helper does not identify a clear same-category match");
else pass("Demand watchlist matching helper identifies clear matches");
if (demandWatchlistSeedId(123) !== "raw-123")
  fail("Demand watchlist seed IDs are not deterministic");
else pass("Demand watchlist seed IDs are deterministic");

if (failed) {
  console.error("Project integrity checks failed.");
  process.exit(1);
}
console.log("All project integrity checks passed.");
