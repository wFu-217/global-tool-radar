# Candidate Demand Watchlist v1 — Design

## Purpose

Accumulate recurring problem evidence across collection runs without treating repetition as proof of market demand. The watchlist is a research queue, not a validation or publishing pipeline.

## Why a separate durable layer is needed

The current similarity review writes `metadata.problem_cluster` onto recent Raw Items. Its cluster ID is derived from the sorted member Raw Item IDs (for example, `candidate-16-17`). A later scan can change the membership and therefore the ID; the scan is also limited to the latest 200 items. This is useful for finding current title matches, but it is not a durable identity for a problem observed over weeks or months.

The demand-quality score is also an item-level heuristic. It should not be repurposed as a persistent problem-level demand measure.

## Proposed v1 data model

Use two additive D1 tables, introduced by a reviewed migration:

### `demand_watchlist_candidates`

- `id` — stable internal candidate ID.
- `display_title` — representative title, editable only through an explicit curation action in a later iteration.
- `category` — best available screening category; never treated as confirmed taxonomy.
- `first_seen_at`, `last_seen_at` — earliest and latest evidence timestamps.
- `evidence_count` — count of distinct Raw Items, not number of scheduled scans.
- `source_count`, `platform_count` — distinct evidence source/platform counts.
- `match_status` — `candidate`, `ambiguous`, or `needs_review`.
- `created_at`, `updated_at`.

### `demand_watchlist_evidence`

- `candidate_id`, `raw_item_id` — unique pair, preventing repeat scans from inflating evidence.
- `source_id`, `platform`, `signal_type`.
- `evidence_at` — source publication time when available, otherwise collection time.
- `match_basis`, `similarity_score` — explain why the item was associated.
- Unique constraint on `(candidate_id, raw_item_id)`.

Do not copy raw comment text, author data, or private user content into the watchlist. Keep original source URLs on the existing Raw Item record.

## Matching and accumulation rules

1. Only real Raw Items are eligible. Exclude records marked `test_data`.
2. Prefer existing confirmed human problem clusters as strong grouping hints, but do not automatically confirm them.
3. For unconfirmed candidates, compare against historical candidate representatives using the existing title-token similarity approach plus category compatibility.
4. Automatically attach evidence only when there is one clear best match above a conservative threshold and a meaningful margin over the runner-up.
5. If multiple historical candidates are similarly plausible, create an `ambiguous` review item; do not merge candidates or silently choose one.
6. A Raw Item can be counted only once per candidate. Re-running a scheduled job updates `last_seen_at` but does not increase `evidence_count`.
7. When a new item changes the candidate's representative title or category, preserve the prior values or use an explicit deterministic selection rule; never overwrite human curation.
8. Keep candidate IDs stable even when new evidence is attached.

## Evidence interpretation

The watchlist should display separate dimensions rather than one opaque "demand score":

- distinct Raw Item count;
- distinct sources and platforms;
- first-seen / last-seen dates;
- signal mix (user problem, bug report, feature request, Ask HN pain/request/workaround indicators);
- current match confidence and its basis;
- whether evidence comes from one source or multiple independent platforms.

Ask HN comment hits are aggregate keyword signals only. They can enrich the parent story's evidence, but they are not independent Raw Items and must not be counted as additional source records.

## Workflow and UI

- Run accumulation after collection, screening, and similarity review in the scheduled pipeline.
- Add a read-only admin Watchlist view with filters for category, platform count, evidence count, and match status.
- Each candidate links back to its contributing Raw Items and original sources.
- Provide explicit manual actions later for "same problem", "different problems", and "snooze"; record who made the decision and when.
- Do not create a Need automatically. A separate, explicit human action may create a Need draft only after the candidate has been reviewed and curated.

## Safety and release boundaries

- No automatic transition of Raw Item review status.
- No automatic Need creation, validation, or publishing.
- No deletion or merging of Raw Items.
- No production D1 migration or Worker deployment as part of this design-only change.
- Implement the schema, scheduled writer, read-only API, UI, and tests in separate reviewable steps. Apply the D1 migration and deploy the Worker only after the implementation PR is reviewed and explicitly approved for production.

## Acceptance tests for implementation

1. Re-running the same batch is idempotent: evidence counts remain unchanged.
2. A newly collected matching Raw Item increments the distinct evidence count exactly once.
3. A candidate keeps its ID when evidence is added.
4. Two equally plausible historical matches are marked ambiguous; neither candidate is merged.
5. Different categories do not match unless an explicit reviewed override exists.
6. Demo/test records never enter the watchlist.
7. Ask HN comment hits do not inflate distinct Raw Item counts.
8. Watchlist generation never changes `review_status`, Need status, or publication state.
9. Read-only Watchlist API responses contain source links and aggregate evidence, not raw comment text or author details.
