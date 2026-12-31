const STOP_WORDS = new Set([
  "the","and","for","with","from","that","this","when","then","does","not","are","was","were",
  "has","have","into","after","before","issue","please","would","could","should","user","users",
  "using","use","used","support","add","feature","request","problem","help","need","needs"
]);

export function demandWatchlistTokens(value) {
  return [...new Set(String(value || "").toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .match(/[a-z0-9]{3,}/g) || [])].filter(token => !STOP_WORDS.has(token));
}

export function demandWatchlistSimilarity(left, right) {
  const a = new Set(demandWatchlistTokens(left));
  const b = new Set(demandWatchlistTokens(right));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export function chooseDemandWatchlistMatch(title, category, candidates) {
  const tokens = new Set(demandWatchlistTokens(title));
  if (tokens.size < 3) return { status: "no_match", matches: [] };
  const ranked = [];
  for (const candidate of candidates || []) {
    if (String(candidate.category || "other") !== String(category || "other")) continue;
    const candidateTokens = new Set(demandWatchlistTokens(candidate.display_title));
    let shared = 0;
    for (const token of tokens) if (candidateTokens.has(token)) shared += 1;
    const score = shared / (tokens.size + candidateTokens.size - shared || 1);
    if (shared >= 3 && score >= 0.68) ranked.push({ candidate, score: Number(score.toFixed(3)), shared });
  }
  ranked.sort((a, b) => b.score - a.score || String(a.candidate.id).localeCompare(String(b.candidate.id)));
  if (!ranked.length) return { status: "no_match", matches: [] };
  if (ranked.length > 1 && ranked[0].score - ranked[1].score < 0.12) {
    return { status: "ambiguous", matches: ranked.slice(0, 3) };
  }
  if (ranked[0].score < 0.72) return { status: "no_match", matches: ranked.slice(0, 3) };
  return { status: "match", matches: ranked.slice(0, 3), best: ranked[0] };
}

export function demandWatchlistSeedId(rawItemId) {
  return "raw-" + String(Number(rawItemId));
}
