# Demand Watchlist v1 implementation

This implementation turns screened Raw Items into a durable, longitudinal candidate watchlist.

## Collection rules

- The scheduled Worker runs accumulation after collection, screening, similarity review, and demand-quality scoring.
- Only real Raw Items with a screening signal of `user_problem`, `feature_request`, or `bug_report` are eligible.
- Rows marked `metadata.test_data=true` are excluded.
- An Ask HN comment signal enriches its parent story only. Comments are not separate Raw Items and never become separate evidence.
- Each Raw Item can contribute at most one evidence row. The database unique constraint on `raw_item_id` is the final idempotency guard.
- A new candidate receives a deterministic seed ID derived from its first Raw Item ID (`raw-<id>`). Its identity does not depend on a mutable similarity-cluster membership list.

## Matching policy

- Candidate matches must have the same screening category.
- Title-token Jaccard similarity must be at least 0.68 with at least three shared tokens to be considered.
- A single best match is attached only at a score of at least 0.72 and when it is not too close to another candidate.
- If the top two matches differ by less than 0.12, the Raw Item is written to the unresolved queue and is not counted as evidence for either candidate.
- If no clear match exists, the Raw Item seeds a new candidate. Matching is conservative; this may create extra candidates rather than incorrectly merging distinct problems.

## Read-only admin view

The authenticated `GET /api/admin/demand-watchlist` endpoint and admin panel show candidate evidence and unresolved matches. The endpoint does not modify data.

## Safety boundaries

- Accumulation does not modify Raw Item review status or review notes.
- It does not create or validate Needs, create Opportunities, or publish content.
- Migration 0004 is not applied automatically. Until the three watchlist tables exist, scheduled accumulation reports a schema-not-ready skip and the admin view reports that the migration is pending.
- This PR does not deploy the Worker or apply a production D1 migration. Those remain separate approval steps.
