# Stack Overflow collection v1

## Scope
The scheduled pipeline collects a bounded sample of public Stack Overflow question metadata through the official Stack Exchange API v2.3. It is a discovery signal, not proof of market demand.

## Query policy
- Site: `stackoverflow`.
- Topic tags: `api`, `automation`, `browser-extension`, `excel`, `google-sheets`.
- Tags are queried separately because the `/questions` endpoint treats a semicolon-delimited tag list as an AND constraint.
- Maximum 20 results per tag request and 100 newly stored Raw Items per UTC day.
- No API key or paid service is required for the initial version.
- Each tag has an independent timestamp cursor and page cursor so one topic cannot skip another topic's questions.
- Initial collection starts with a six-hour lookback; subsequent runs continue paginated windows in ascending creation order so new questions do not shift older pages.
- API backoff is persisted and respected before the next request.

## Data and safety
- Store question title, URL, creation time, tags, score, answer count, answered state, and license/attribution metadata.
- Do not fetch or store question bodies.
- Preserve the original Stack Overflow URL and CC BY-SA attribution metadata.
- Existing Raw Item deduplication uses the source ID plus `stackoverflow:<question_id>`.
- The normal screening pipeline processes new records; collection does not create Needs, validate demand, or publish content.

## Operational behavior
- Scheduled collection runs after Hacker News collection and before screening.
- Manual collection uses the same bounded collector and limits.
- Daily limit is stored in the Stack Exchange source config and resets by UTC date.
- The daily cap is intentionally conservative and can be raised only after reviewing source quality and API quota behavior.

## Tests
`scripts/test-stackexchange-collector.mjs` covers topic-tag filtering, daily cap, duplicate handling across tags, and API backoff without making network requests.
