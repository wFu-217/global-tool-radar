import assert from "node:assert/strict";
import { buildD1Update, classifyCommentText } from "./collect-hn-comment-signals.mjs";

assert.equal(classifyCommentText("   "), null);

const signals = classifyCommentText(
  "I can't find a good tool for this. The workaround is a manual script that takes too long.",
);
assert.deepEqual(signals, {
  pain_problem: true,
  tool_request: true,
  workaround: true,
});

const neutral = classifyCommentText("I tried the new release yesterday.");
assert.deepEqual(neutral, {
  pain_problem: false,
  tool_request: false,
  workaround: false,
});

const update = buildD1Update([
  { rawItemId: 101, signals: { version: "v1", pain_problem_comment_hits: 2 } },
  { rawItemId: 102, signals: { version: "v1", pain_problem_comment_hits: 1 } },
]);
assert.match(update.sql, /UPDATE raw_items/);
assert.match(update.sql, /json_set/);
assert.equal(update.params.length, 6);
assert.deepEqual(update.params.filter((value, index) => index % 2 === 0).slice(0, 2), [101, 102]);
assert.equal(buildD1Update([]), null);

console.log("Ask HN comment signal tests passed.");
