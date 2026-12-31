import assert from "node:assert/strict";
import {
  chooseDemandWatchlistMatch,
  demandWatchlistSeedId,
  demandWatchlistSimilarity,
  demandWatchlistTokens,
} from "../demand-watchlist.mjs";

const candidates = [
  {id:"raw-10",category:"developer_tools",display_title:"Roundcube fails to parse short BODYSTRUCTURE token lists"},
  {id:"raw-20",category:"email_communication",display_title:"Email inbox synchronization loses folder state"},
];

const exact = chooseDemandWatchlistMatch(
  "Roundcube fails to parse short BODYSTRUCTURE token lists",
  "developer_tools",
  candidates,
);
assert.equal(exact.status,"match");
assert.equal(exact.best.candidate.id,"raw-10");
assert.ok(exact.best.score >= 0.72);

const wrongCategory = chooseDemandWatchlistMatch(
  "Roundcube cannot parse short BODYSTRUCTURE token lists correctly",
  "document_tools",
  candidates,
);
assert.equal(wrongCategory.status,"no_match");

const ambiguous = chooseDemandWatchlistMatch(
  "Roundcube fails to parse short BODYSTRUCTURE token lists email mailbox",
  "developer_tools",
  [
    {id:"raw-10",category:"developer_tools",display_title:"Roundcube fails to parse short BODYSTRUCTURE token lists email"},
    {id:"raw-11",category:"developer_tools",display_title:"Roundcube fails to parse short BODYSTRUCTURE token lists mailbox"},
  ],
);
assert.equal(ambiguous.status,"ambiguous");
assert.equal(ambiguous.matches.length,2);

assert.equal(demandWatchlistSeedId(42),"raw-42");
assert.equal(demandWatchlistSeedId("42"),"raw-42");
assert.ok(demandWatchlistSimilarity("short BODYSTRUCTURE token lists","short BODYSTRUCTURE token lists")===1);
assert.ok(demandWatchlistTokens("The Roundcube issue with BODYSTRUCTURE").includes("roundcube"));

console.log("Demand watchlist matching tests passed.");
