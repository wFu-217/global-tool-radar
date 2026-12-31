-- 0004_demand_watchlist_v1.sql
-- Additive schema for a durable, idempotent candidate demand watchlist.
-- This migration is intentionally NOT applied automatically. Review and approve
-- the production D1 migration separately after Worker implementation is ready.

CREATE TABLE IF NOT EXISTS demand_watchlist_candidates (
  id TEXT PRIMARY KEY,
  display_title TEXT NOT NULL CHECK (length(display_title) BETWEEN 1 AND 500),
  category TEXT NOT NULL DEFAULT 'other',
  match_status TEXT NOT NULL DEFAULT 'candidate'
    CHECK (match_status IN ('candidate', 'ambiguous', 'needs_review')),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_demand_watchlist_candidates_status_updated
  ON demand_watchlist_candidates(match_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_demand_watchlist_candidates_category_updated
  ON demand_watchlist_candidates(category, updated_at DESC);

CREATE TABLE IF NOT EXISTS demand_watchlist_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id TEXT NOT NULL
    REFERENCES demand_watchlist_candidates(id) ON DELETE RESTRICT,
  raw_item_id INTEGER NOT NULL UNIQUE
    REFERENCES raw_items(id) ON DELETE RESTRICT,
  source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL,
  platform TEXT NOT NULL DEFAULT 'Unknown',
  signal_type TEXT NOT NULL DEFAULT 'unclassified',
  evidence_at TEXT NOT NULL,
  match_basis TEXT NOT NULL,
  similarity_score REAL CHECK (
    similarity_score IS NULL OR
    (similarity_score >= 0 AND similarity_score <= 1)
  ),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_demand_watchlist_evidence_candidate
  ON demand_watchlist_evidence(candidate_id, evidence_at DESC);

CREATE INDEX IF NOT EXISTS idx_demand_watchlist_evidence_source_platform
  ON demand_watchlist_evidence(source_id, platform);

CREATE TABLE IF NOT EXISTS demand_watchlist_unresolved (
  raw_item_id INTEGER PRIMARY KEY
    REFERENCES raw_items(id) ON DELETE RESTRICT,
  possible_candidate_ids_json TEXT NOT NULL
    CHECK (json_valid(possible_candidate_ids_json)),
  match_basis TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_demand_watchlist_unresolved_created
  ON demand_watchlist_unresolved(created_at DESC);
