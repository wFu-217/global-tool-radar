const SOURCE_NAME = "Stack Overflow - Official API";
const SOURCE_PLATFORM = "Stack Exchange";
const DEFAULT_TAGS = ["api", "automation", "browser-extension", "excel", "google-sheets"];
const DAILY_INSERT_LIMIT = 100;
const PER_TAG_PAGE_SIZE = 20;

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * Collects a small, topic-filtered sample of public Stack Overflow question metadata.
 * Each tag has its own cursor so one tag cannot advance another tag's collection window.
 */
export async function collectStackExchange(env, {
  scheduled = false,
  fetchImpl = fetch,
  now = Date.now(),
  tags = DEFAULT_TAGS,
  dailyLimit = null,
} = {}) {
  try {
    let source = await env.DB.prepare(
      "SELECT id,config FROM sources WHERE name=? AND platform=? LIMIT 1"
    ).bind(SOURCE_NAME, SOURCE_PLATFORM).first();

    if (!source) {
      const inserted = await env.DB.prepare(
        "INSERT INTO sources (name,platform,source_url,source_type,is_active,config) VALUES (?,?,?,?,?,?)"
      ).bind(SOURCE_NAME, SOURCE_PLATFORM, "https://api.stackexchange.com/2.3/questions", "api", 1,
        JSON.stringify({ site: "stackoverflow", tags: DEFAULT_TAGS, daily_limit: DAILY_INSERT_LIMIT })).run();
      source = await env.DB.prepare("SELECT id,config FROM sources WHERE id=?")
        .bind(inserted.meta.last_row_id).first();
    }
    if (!source) return response({ success: false, error: "Unable to initialize Stack Overflow source" }, 500);

    let config = {};
    try { config = JSON.parse(source.config || "{}"); } catch { config = {}; }
    const nowSeconds = Math.floor(now / 1000);
    if (Number(config.backoff_until) > nowSeconds) {
      return response({
        success: true, skipped: true, reason: "api_backoff",
        backoff_until: new Date(Number(config.backoff_until) * 1000).toISOString(),
        inserted: 0, source_id: source.id,
      });
    }

    const utcDate = new Date(now).toISOString().slice(0, 10);
    const dailyInserted = config.daily_date === utcDate ? Number(config.daily_inserted || 0) : 0;
    const limit = Math.max(1, Math.min(DAILY_INSERT_LIMIT, Number(dailyLimit ?? config.daily_limit ?? DAILY_INSERT_LIMIT) || DAILY_INSERT_LIMIT));
    const remaining = Math.max(0, limit - dailyInserted);
    if (remaining === 0) {
      return response({ success: true, skipped: true, reason: "daily_limit_reached", daily_limit: limit, inserted: 0, source_id: source.id });
    }

    const selectedTags = [...new Set((Array.isArray(tags) ? tags : DEFAULT_TAGS)
      .filter(tag => typeof tag === "string" && /^[a-z0-9-]{2,35}$/.test(tag)))].slice(0, 5);
    if (selectedTags.length === 0) return response({ success: false, error: "No valid Stack Overflow tags configured" }, 400);

    const cursors = config.tag_cursors && typeof config.tag_cursors === "object" ? { ...config.tag_cursors } : {};
    const tagPages = config.tag_pages && typeof config.tag_pages === "object" ? { ...config.tag_pages } : {};
    const tagWindowMax = config.tag_window_max && typeof config.tag_window_max === "object" ? { ...config.tag_window_max } : {};
    let insertedCount = 0;
    let duplicates = 0;
    let found = 0;
    let quotaRemaining = null;
    let hasMore = false;
    let backoffUntil = null;
    const tagResults = [];

    for (const tag of selectedTags) {
      if (insertedCount >= remaining) break;
      const fromdate = Number.isInteger(cursors[tag]) ? cursors[tag] : nowSeconds - 6 * 3600;
      const page = Number.isInteger(tagPages[tag]) && tagPages[tag] > 0 ? tagPages[tag] : 1;
      const apiUrl = new URL("https://api.stackexchange.com/2.3/questions");
      apiUrl.searchParams.set("site", "stackoverflow");
      apiUrl.searchParams.set("order", "asc");
      apiUrl.searchParams.set("sort", "creation");
      apiUrl.searchParams.set("pagesize", String(PER_TAG_PAGE_SIZE));
      apiUrl.searchParams.set("page", String(page));
      apiUrl.searchParams.set("fromdate", String(fromdate));
      apiUrl.searchParams.set("tagged", tag);

      const apiResponse = await fetchImpl(apiUrl.toString(), {
        headers: { "Accept": "application/json", "User-Agent": "GlobalToolRadar/1.0 (public question metadata collector)" },
      });
      if (!apiResponse.ok) {
        return response({ success: false, error: "Stack Exchange API returned HTTP " + apiResponse.status, inserted: insertedCount }, 502);
      }
      const payload = await apiResponse.json();
      if (payload.error_id) {
        return response({ success: false, error: "Stack Exchange API error: " + String(payload.error_name || payload.error_message || payload.error_id), inserted: insertedCount }, 502);
      }
      quotaRemaining = Number.isFinite(Number(payload.quota_remaining)) ? Number(payload.quota_remaining) : quotaRemaining;
      if (Number(payload.backoff) > 0) {
        backoffUntil = nowSeconds + Number(payload.backoff);
        break;
      }

      const items = Array.isArray(payload.items) ? payload.items : [];
      found += items.length;
      hasMore = hasMore || Boolean(payload.has_more);
      let maxCreation = Math.max(fromdate, Number(tagWindowMax[tag]) || fromdate);
      let processedItems = 0;
      for (const item of items) {
        if (insertedCount >= remaining) break;
        processedItems++;
        if (!Number.isInteger(item.question_id) || !item.title || !item.link) continue;
        const created = Number(item.creation_date) || nowSeconds;
        maxCreation = Math.max(maxCreation, created);
        const externalId = "stackoverflow:" + item.question_id;
        const exists = await env.DB.prepare(
          "SELECT id FROM raw_items WHERE source_id=? AND external_id=? LIMIT 1"
        ).bind(source.id, externalId).first();
        if (exists) { duplicates++; continue; }

        const license = created >= 1525219200 ? "CC BY-SA 4.0" : (created >= 1302220800 ? "CC BY-SA 3.0" : "CC BY-SA 2.5");
        const owner = item.owner || {};
        const itemTags = Array.isArray(item.tags) ? item.tags : [];
        const content = [
          "Tags: " + itemTags.join(", "),
          "Score: " + Number(item.score || 0),
          "Answers: " + Number(item.answer_count || 0),
          "Answered: " + (item.is_answered ? "yes" : "no"),
        ].join("\n");
        const metadata = {
          test_data: false, platform: "Stack Exchange", site: "stackoverflow",
          question_id: item.question_id, question_url: item.link,
          author_name: owner.display_name || "Unknown", author_profile_url: owner.link || null,
          tags: itemTags, score: Number(item.score || 0), answer_count: Number(item.answer_count || 0),
          is_answered: Boolean(item.is_answered), license, attribution_required: true,
          attribution_text: "Content from Stack Overflow; question by " + (owner.display_name || "Unknown") + ", licensed under " + license + ".",
          api: "Stack Exchange API v2.3",
        };
        await env.DB.prepare(
          "INSERT INTO raw_items (source_id,external_id,title,content,item_url,author,published_at,collected_at,metadata,processing_status) VALUES (?,?,?,?,?,?,?,?,?,?)"
        ).bind(
          source.id, externalId, String(item.title).slice(0, 1000), content, item.link,
          String(owner.display_name || "").slice(0, 250), new Date(created * 1000).toISOString(),
          new Date(now).toISOString(), JSON.stringify(metadata), "pending"
        ).run();
        insertedCount++;
      }
      tagWindowMax[tag] = maxCreation;
      if (processedItems < items.length) {
        tagPages[tag] = page;
      } else if (payload.has_more && page < 25) {
        tagPages[tag] = page + 1;
      } else {
        cursors[tag] = maxCreation;
        tagPages[tag] = 1;
        delete tagWindowMax[tag];
      }
      tagResults.push({ tag, page, found: items.length, has_more: Boolean(payload.has_more), page_deferred: processedItems < items.length });
    }

    config.site = "stackoverflow";
    config.tags = selectedTags;
    config.daily_limit = limit;
    config.daily_date = utcDate;
    config.daily_inserted = dailyInserted + insertedCount;
    config.tag_cursors = cursors;
    config.tag_pages = tagPages;
    config.tag_window_max = tagWindowMax;
    config.last_collected_at = Math.max(0, ...Object.values(cursors).filter(Number.isInteger));
    config.last_collection_finished_at = nowSeconds;
    config.last_quota_remaining = quotaRemaining;
    if (backoffUntil) config.backoff_until = backoffUntil;
    else delete config.backoff_until;
    await env.DB.prepare("UPDATE sources SET config=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(JSON.stringify(config), source.id).run();

    return response({
      success: true, scheduled, found, inserted: insertedCount, duplicates,
      daily_inserted: config.daily_inserted, daily_limit: limit,
      quota_remaining: quotaRemaining, has_more: hasMore,
      backoff_until: backoffUntil ? new Date(backoffUntil * 1000).toISOString() : null,
      tags: tagResults, source_id: source.id,
    });
  } catch (error) {
    console.error("Stack Exchange collection error:", error);
    return response({ success: false, error: "Unable to collect Stack Overflow questions" }, 500);
  }
}

export const STACK_EXCHANGE_DEFAULT_TAGS = DEFAULT_TAGS;
export const STACK_EXCHANGE_DAILY_LIMIT = DAILY_INSERT_LIMIT;
