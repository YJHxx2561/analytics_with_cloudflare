[简体中文](./README.zh-CN.md) · **English**

# Web Visitor Analytics Service Based on Cloudflare + Huno + D1

[Demo Site](https://webviso.yestool.org/)

## Deployment Steps

### Install Dependencies

```bash
npm install -g wrangler
npm install hono
```

### Login

Redirect to the Cloudflare web authorization page.

```bash
npx wrangler login
```

### Create D1 Database: [web_analytics]

> The database name should be `web_analytics`, consistent with the name in `package.json`.

```bash
npx wrangler d1 create web_analytics
```

After successful creation, it will display:

```
✅ Successfully created DB web_analytics

[[d1_databases]]
binding = "DB" # available in your Worker on env.DB
database_name = "web_analytics"
database_id = "<unique-ID-for-your-database>"
```

### Configure Worker and Bind D1 Database

Write the `unique-ID-for-your-database` returned from the previous step into `wrangler.toml`.

```toml
name = "analytics_with_cloudflare"
main = "src/index.ts"
compatibility_date = "2024-06-14"

[[d1_databases]]
binding = "DB" # available in your Worker on env.DB
database_name = "web_analytics"
database_id = "<unique-ID-for-your-database>"
```

### Initialize the D1 Database Schema

```bash
npm run initSql
```

### Reduce D1 reads (important)

What changed in this release:

1. Replaced per-request full-table `COUNT(*)` / `COUNT(DISTINCT)` with `t_page_stat` counters: rows read per request drop from O(history size) to a constant 2.
2. Added a unique index on `t_website.domain`; new sites are inserted with `INSERT ... ON CONFLICT DO NOTHING` + `last_row_id`, removing an extra `SELECT last_insert_rowid()`.
3. Added `t_page_visitor` for deduplication, so UV checks no longer scan the visit log.
4. Grouped writes with `db.batch()` to reduce D1 round trips.
5. Added request validation — missing `hostname` / `url` now returns HTTP 400.
6. Added `migration.sql` for one-click migration and historical backfill, plus an optional `KEEP_VISIT_LOG=false` switch to disable raw-log writes.
7. The Worker now hosts the front-end script itself: `<script defer src="https://<your-worker-domain>/js/index.min.js"></script>`. The script automatically uses the current origin as the API address, so `data-base-url` is no longer needed.
8. The API returns pv / uv for every request, including read-only refresh calls from custom scripts. Repeated requests from the same visitor and page within 60 seconds only read counters and skip all writes, preventing inflated PV and further reducing reads/writes.

The old version ran `COUNT(*)` and `COUNT(DISTINCT visitor_ip)` on every `/api/visit` request. D1 bills by **rows scanned**: with 100,000 historical visits, each request reads 100,000 rows, so the free tier's 5 million rows/day limit is hit very quickly.

The new version keeps counters at write time:

- `t_page_stat` stores pv / uv per page; returning them costs one primary-key read.
- `t_page_visitor` deduplicates on `(website, page, IP)`; `INSERT OR IGNORE` + `changes` tells whether the visitor is new.
- Website lookup uses a unique index on `domain`, so it scans one row.

Rows read per request drop from O(history size) to a constant 2 (website + counters).

**Existing databases need a one-time migration** (create tables/indexes and backfill counters from the visit log):

```bash
npm run migrate        # remote database
npm run migrateLocal   # local database (optional)
```

For a fresh database, keep using `npm run initSql`; `schema.sql` already contains the new tables. The migration is idempotent. If the unique index fails because of duplicate domains, merge those rows in `t_website` first.

Optional: if you are also close to the write limit (100,000 rows/day on the free tier), add the text binding `KEEP_VISIT_LOG = "false"` in `wrangler.toml` to stop storing raw visit logs. Counters still work, but per-visit analysis is no longer possible.

> UV uses `CF-Connecting-IP` as the visitor identifier. Make sure this header is available if your site sits behind another proxy.

### Deployment configuration (optional)

All variables below are optional — edit or remove them in `wrangler.toml`; code defaults apply when absent:

| Variable | Default | Description |
|---|---|---|
| `ALLOWED_DOMAINS` | unrestricted | Comma-separated hostname allowlist. Supports `example.com`, `*.example.com`, and keywords like `yjhup`. Leave empty or remove to disable validation |
| `DEDUP_WINDOW_SECONDS` | `60` | Deduplication window per visitor and page, in seconds. `0` disables it |
| `KEEP_VISIT_LOG` | `true` | Set to `false` to stop writing raw visit logs; counters still work |

For local development, copy `.dev.vars.example` to `.dev.vars` (already git-ignored).

Useful commands:

```bash
npm run typecheck      # type check
npm run build:embed    # regenerate the Worker-embedded script from front/dist/index.min.js
npm run dev            # local development
npm run migrate        # upgrade / backfill the remote D1 database (idempotent)
npm run deploy         # runs typecheck + build:embed first, then deploys
```

First deployment: set the database ID in `wrangler.toml` → `npm run initSql` → `npm run deploy`.


### Deploy

```bash
npm run deploy
```

After successful deployment, it will display:

```
> analytics_with_cloudflare@0.0.0 deploy
> wrangler deploy

Proxy environment variables detected. We'll use your proxy for fetch requests.
 ⛅️ wrangler 3.18.0
-------------------
Your worker has access to the following bindings:
- D1 Databases:
  - DB: web_analytics (<unique-ID-for-your-database>)
Total Upload: 50.28 KiB / gzip: 12.23 KiB
Uploaded analytics_with_cloudflare (1.29 sec)
Published analytics_with_cloudflare (4.03 sec)
  https://analytics_with_cloudflare.xxxxx.workers.dev
Current Deployment ID: xxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

## How to Use

> - `data-base-url` default value: `https://webviso.yestool.org`
> - `data-page-pv-id` default value: `page_pv`
> - `data-page-uv-id` default value: `page_uv`

### 1. Include the Script

Add the following `<script>...</script>` segment before the closing `</body>` tag in your HTML.

- Using the online JS file:
> With the defer attribute, the browser will execute these scripts after all content is loaded.

```html
<script defer src="//webviso.yestool.org/js/index.min.js"></script>
```

- Using a local JS file:

```html
<script src="/front/dist/index.min.js"></script>
```

- If you have deployed your backend, use your service address to send requests to your own service.
> Change `your-url` to your worker address, like `https://analytics_with_cloudflare.workers.dev`, and ensure there is no trailing `/`.

```html
<script defer src="//webviso.yestool.org/js/index.min.js" data-base-url="your-url"></script>
```

### 2. Display Data

- Add tags with the ID `page_pv` or `page_uv` to show `Page Views (pv)` or `Unique Visitors (uv)` respectively.

```html
Page Views on this page:<span id="page_pv"></span>

Unique Visitors on this page:<span id="page_uv"></span>
```

- You can edit the script parameters to adjust the tag IDs.

```html
<script defer src="//webviso.yestool.org/js/index.min.js" data-base-url="your-url" data-page-pv-id="page_pv" data-page-uv-id="page_uv"></script>
```
