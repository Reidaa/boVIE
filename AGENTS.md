# AGENTS.md

## Raw responses in production

The collectors store every HTTP response that they receive in the `raw_responses` table.
They store it before they validate it, so a response that failed to parse is still there.
Read it to see what a source really sent.

- Server: the `postgres` service of the Railway project `boVIE`, environment `production`.
- Databases: `collector_business_france` and `collector_workday`. Each has its own
  `raw_responses`. The `discord` database has none.
- Columns: `id` (increases with each response), `run_id`, `fetched_at`, `method`, `url`,
  `request_body`, `status` and `body`. `body` is text, so malformed JSON is kept too.
- Retention: 30 days. Each collector run deletes older rows before it starts. See
  `packages/collector-store/src/raw-responses.ts`.
- Do not confuse it with `offers.payload` in the same databases. That column holds the
  OfferEvent as published, not the source's response.

### Access

Production has no public database proxy. Run `psql` inside the `postgres` service with the
Railway CLI:

```sh
railway link --project boVIE --environment production   # Once per checkout.
railway ssh --service postgres -- 'psql -U "$PGUSER" -d collector_workday -c "
  SELECT fetched_at, status,
    CASE WHEN body IS JSON THEN jsonb_pretty(body::jsonb) ELSE body END AS body
  FROM raw_responses
  WHERE run_id = (SELECT run_id FROM raw_responses ORDER BY id DESC LIMIT 1) AND method = '\''POST'\''"'
```

This example gives the Workday search pages of the last run. Do not cast every `body` with
`body::jsonb`: some bodies are not JSON, and one such body fails the whole query. Production
has HTML pages (the Business France offers page) and empty bodies (Workday 303 redirects).

- Only read. `$PGUSER` is the superuser of the production server, so a write changes
  production data.
- Bodies contain personal data, such as recruiter names and email addresses. Do not copy
  them out of production, and do not paste them into issues, pull requests or chats.
