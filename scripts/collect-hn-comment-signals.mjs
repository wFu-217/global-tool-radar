const HN_API = "https://hacker-news.firebaseio.com/v0";
const MAX_STORIES = 12;
const MAX_COMMENTS_PER_STORY = 8;

// Use word boundaries so short stems (especially "need" and "issue") do not
// match unrelated words such as "needless" or "tissue".
const SIGNALS = {
  pain_problem: /\\b(?:can't|cannot|unable|struggl\\w*|problems?|issues?|broken|fail\\w*|frustrat\\w*|annoy\\w*|wishes|wish|needs?|needed|needing|looking for|how do you|anyone know)\\b/i,
  tool_request: /\\b(?:recommend\\w*|alternatives?|what do you use|any tool|good tool|is there a tool|looking for)\\b/i,
  workaround: /\\b(?:workarounds?|manual|hacks?|scripts?|temporary fix|takes too long)\\b/i,
};

export function classifyCommentText(rawText) {
  const text = String(rawText || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&#\d+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return {
    pain_problem: SIGNALS.pain_problem.test(text),
    tool_request: SIGNALS.tool_request.test(text),
    workaround: SIGNALS.workaround.test(text),
  };
}

export function buildD1Update(records) {
  if (!records.length) return null;
  const cases = records.map(() => "WHEN ? THEN ?").join(" ");
  const ids = records.map(() => "?").join(", ");
  const sql = `UPDATE raw_items
SET metadata = json_set(
  CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,
  '$.hn_comment_signals',
  json(CASE id ${cases} ELSE '{}' END)
)
WHERE id IN (${ids})`;
  const params = [
    ...records.flatMap(record => [record.rawItemId, JSON.stringify(record.signals)]),
    ...records.map(record => record.rawItemId),
  ];
  return { sql, params };
}

async function cloudflareD1(accountId, token, databaseId, sql, params = []) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sql, params }),
    },
  );
  const data = await response.json();
  if (!response.ok || data.success !== true) {
    const message = (data.errors || []).map(error => error.message).join("; ");
    throw new Error(`Cloudflare D1 query failed (HTTP ${response.status}): ${message}`);
  }
  return data.result || [];
}

async function fetchHnItem(id) {
  const response = await fetch(`${HN_API}/item/${id}.json`);
  if (!response.ok) return null;
  return response.json();
}

async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !token) throw new Error("Missing Cloudflare credentials.");

  const databasesResponse = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database?per_page=100`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const databases = await databasesResponse.json();
  if (!databasesResponse.ok || databases.success !== true) {
    throw new Error("Unable to list Cloudflare D1 databases.");
  }
  const databaseId = databases.result?.find(item => item.name === "global-tool-radar-db")?.uuid;
  if (!databaseId) throw new Error("Production D1 database was not found.");

  const rowsResult = await cloudflareD1(
    accountId,
    token,
    databaseId,
    `SELECT r.id AS raw_item_id,
            json_extract(r.metadata, '$.story_id') AS story_id
       FROM raw_items r
       JOIN sources s ON s.id = r.source_id
      WHERE LOWER(s.platform) LIKE '%hacker%'
        AND LOWER(json_extract(r.metadata, '$.story_type')) = 'ask'
        AND COALESCE(json_extract(r.metadata, '$.test_data'), 0) <> 1
        AND json_extract(r.metadata, '$.story_id') IS NOT NULL
      ORDER BY r.id DESC
      LIMIT ?`,
    [MAX_STORIES],
  );
  const rows = rowsResult.flatMap(result => result.results || []);
  const records = [];
  let storiesInspected = 0;
  let commentsInspected = 0;

  for (const row of rows) {
    const storyId = Number(row.story_id);
    if (!Number.isSafeInteger(storyId) || storyId <= 0) continue;
    const story = await fetchHnItem(storyId);
    if (!story || story.deleted || story.dead) continue;
    storiesInspected += 1;

    let painHits = 0;
    let requestHits = 0;
    let workaroundHits = 0;
    let commentsWithText = 0;
    const commentIds = Array.isArray(story.kids)
      ? story.kids.slice(0, MAX_COMMENTS_PER_STORY)
      : [];

    for (const commentId of commentIds) {
      if (!Number.isSafeInteger(commentId)) continue;
      let comment;
      try {
        comment = await fetchHnItem(commentId);
      } catch {
        continue;
      }
      if (!comment || comment.deleted || comment.dead || typeof comment.text !== "string") continue;
      const signals = classifyCommentText(comment.text);
      if (!signals) continue;
      commentsInspected += 1;
      commentsWithText += 1;
      if (signals.pain_problem) painHits += 1;
      if (signals.tool_request) requestHits += 1;
      if (signals.workaround) workaroundHits += 1;
    }

    records.push({
      rawItemId: Number(row.raw_item_id),
      signals: {
        version: "v1",
        sampled_at: new Date().toISOString(),
        comments_sampled: commentsWithText,
        pain_problem_comment_hits: painHits,
        tool_request_comment_hits: requestHits,
        workaround_comment_hits: workaroundHits,
        sampling: "up_to_8_top_level_comments_from_12_latest_ask_hn_stories",
        privacy: "comment_text_and_author_not_stored",
        interpretation: "Keyword-derived research signals only; not validated demand.",
      },
    });
  }

  const update = buildD1Update(records);
  let recordsVerified = 0;
  if (update) {
    await cloudflareD1(accountId, token, databaseId, update.sql, update.params);
    const placeholders = records.map(() => "?").join(", ");
    const verificationResults = await cloudflareD1(
      accountId,
      token,
      databaseId,
      `SELECT COUNT(*) AS verified_count
         FROM raw_items
        WHERE id IN (${placeholders})
          AND json_valid(metadata)
          AND json_type(metadata, '$.hn_comment_signals') = 'object'
          AND json_extract(metadata, '$.hn_comment_signals.version') = 'v1'`,
      records.map(record => record.rawItemId),
    );
    const verificationRows = verificationResults.flatMap(result => result.results || []);
    recordsVerified = Number(verificationRows[0]?.verified_count || 0);
    if (recordsVerified !== records.length) {
      throw new Error(`Ask HN comment enrichment verification failed: expected ${records.length}, found ${recordsVerified}.`);
    }
  }

  console.log(
    `Ask HN comment enrichment: stories=${storiesInspected} comments=${commentsInspected} records_updated=${records.length} records_verified=${recordsVerified}`,
  );
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
