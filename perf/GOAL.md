# Goal: every API request in Adlouni answers in under 50 ms, proven by the raw logs

Written before any speed change (2026-11-27). The tables at the end are filled from raw logs only.

## 1. What gets measured

- **One request** = from the first byte of the request reaching the API to the last byte of the
  response handed to the socket. The API's first middleware starts the clock (`apps/api/src/lib/perf.ts`),
  before request-id, helmet, CORS, body parsing, cookies and the session lookup, and the line is
  written on `finish` (or on `close` with status 0 if the client gave up, so nothing is dropped).
  The benchmark also records the client-side time (request sent → whole body read) of every request
  to `perf/logs/<run>.client.jsonl`, and `perf/check.mjs` checks that file the same way.
- **Stack:** the API from this checkout with its own MySQL 8.4 server and its own ports, so no other
  session's tests are disturbed:

  | | benchmark (`perf/perf.env`) | e2e/journeys/load (`tests/e2e.env`, `npm run test:all`) |
  |---|---|---|
  | API | 4410 | 4400 |
  | dashboard / store dev servers | 5494 / 5495 | 5484 / 5485 |
  | MySQL | `adlouni-mysql-perf`, 33065 (tmpfs) | `adlouni-mysql-testall`, 33064 (tmpfs) |

  The brief said "API on 4400"; 4400 and 33064 belong to `npm run test:all` (and were in use by
  another session when this started), so the benchmark runs the same API code on 4410 with its own
  database. The final `test:all` run (e2e, journeys and load) runs on 4400 with logging on.
- **Data:** `node perf/reset.mjs` builds a busy demo store: the real `seed-showcase.ts` replays about
  4 months of trading through the real services (placeOrder, changeStatus, recordReturn, loyalty
  codes, report roll-ups) at `SHOWCASE_SCALE=8` times the demo rate: thousands of orders, customers,
  codes, redemptions, returns and activity rows, 51 products with photos (plain placeholder pictures).
  Not empty tables.
- **Warm cache:** the benchmark signs in 10 staff sessions and reads the reference data first; the
  first requests after start are logged too and count like every other request.
- **Concurrency and mix:** `node perf/bench.mjs` puts every request for every endpoint into one shuffled
  queue per side: **50 shoppers** (store routes) and **10 staff** (dashboard routes) at once, no
  think time, reads and writes mixed (orders being placed while staff confirm, ship, deliver and
  return them, products created, edited, photographed and duplicated while shoppers browse).
- **Volume:** at least **1,000 requests per endpoint** (`--n 1000`; the busiest store reads 2,000–3,000;
  each of the 9 named reports gets 334, so `GET /reports/:name` gets 3,000 in total).

## 2. The target

- **Every logged request under 50 ms**: max < 50 ms, so p95 and p99 too. Not an average, not a percentile.
- **0 errors**: no 5xx and no aborted request in the log; the benchmark also fails on any answer it
  did not expect (for example a 409 where a 201 is right).
- **Correct under load**: `apps/api/scripts/e2e-load.ts` keeps passing (40 orders for 40 units, stock
  adds up), and `npm run typecheck`, the API tests and the e2e layers keep passing.
- **Every inventory endpoint present** in the final log; `perf/check.mjs` fails when one is missing.

## 3. How to check it yourself

```
docker compose up -d mysql-perf
node perf/reset.mjs                                   # benchmark data (cached after the first build)
cd apps/api && PERF_RUN=final npx tsx --env-file=../../perf/perf.env src/server.ts   # API on 4410, logging on
node perf/bench.mjs --n 1000 --run final-client       # in another terminal, from the repo root
node perf/check.mjs perf/logs/final.jsonl --html perf/report.html
node perf/check.mjs perf/logs/final-client.jsonl --no-inventory
```

`perf/check.mjs` reads the raw `.jsonl` itself and prints, per endpoint and per screen: count, p50,
p95, p99, max, the number of requests ≥ 50 ms and every one of those lines (file:line and the whole
line). It exits 1 if any request is ≥ 50 ms, any request failed, or an inventory endpoint is missing.
`perf/report.html` is the same table with green/red rows.

Each log line: `{ t, m, route, url, s, ms, q, dbMs, screen, bytes, exMs?, ex? }` — time, method,
route pattern, URL, status, total ms, number of DB queries, summed DB ms, the screen that sent it
(`x-screen` header), response size, and the time inside a step that is slow on purpose (see 5).

## 4. Logging (`PERF_LOG=1`)

- Off by default; production is unchanged (the middleware and the Kysely query hook are only installed
  when `PERF_LOG=1`).
- One line per request to `perf/logs/<PERF_RUN or api-<time>>.jsonl`. No sampling, no filtering.
- The dashboard and the store send `X-Screen` (e.g. `admin/orders/:id`, `store/checkout`), worked out
  from the page's path, **only in development builds** (`import.meta.env.DEV`, or
  `VITE_PERF_SCREEN=1`), so production store requests stay simple CORS requests without a preflight.
  The e2e and journey runs use the dev servers, so real clicking through every tab is logged with
  its screen. The benchmark sets the screen that makes each call in the real app.
- `perf/perf.env` only differs from `tests/e2e.env` in ports, database, media folder, the MCP test
  token and `FORGOT_RATE_PER_15MIN` (the password-reset rate limit, 5 per 15 minutes by default, is
  raised so 1,000 reset requests reach the real code instead of the limiter's 429; the same way
  `CHECKOUT_RATE_PER_MIN` is raised for the e2e tests).

## 5. Exceptions

Allowed only where the slowness is the point. Each needs log evidence of where the time goes, a
target of < 50 ms for everything except that step, and the owner's approval. The API times these
steps with `perfStep()` and logs them as `exMs`/`ex` next to the request's full time (which is
never shortened). `perf/check.mjs` subtracts `exMs` only for routes listed as approved in
`perf/exceptions.json`. Candidates, **not approved yet**:

| route | step | why the step must stay slow |
|---|---|---|
| `POST /auth/login` | password hash (argon2id verify, 19 MiB, t=2) | the cost is what makes stolen hashes expensive to guess; it is also run for unknown emails so timing does not reveal accounts |
| `POST /auth/reset` | password hash (argon2id hash of the new password) | same |
| `POST /products/:id/photos`, `POST /upload/:token`, `POST/PATCH /home-slides`, `PUT /categories/:id/image` | photo processing (decode a phone photo, resize to 4 sizes, encode WebP/JPEG, store) | the work is the upload itself |

(Filled in with evidence in section 8.)

## 6. Inventory

### 6.1 API routes (from the code)

Every route in `apps/api/src/modules/*` and `src/mcp/router.ts`, read from the source by
`routePatterns()` in `apps/api/src/lib/perf.ts` (the same rules as `test/lib/routes.ts`, plus the
promotion pause/resume/end loop, the MCP router, the health check and the store-HTML catch-all):
**105 endpoints**. `node -e "import('./apps/api/src/lib/perf.ts').then(m => console.log(m.routePatterns().map(r => r.method + ' ' + r.path).join('\n')))"`
prints them. The per-endpoint tables below list all of them.

### 6.2 Calls from the dashboard and the store (from the code)

Every fetch/useQuery/useMutation in `apps/admin` and `apps/store`, by screen. "→" marks a request
that only starts after another one finished (a waterfall).

**Dashboard (apps/admin)** — QueryClient: staleTime 60 s, gcTime 10 min, no refetch on focus.

| screen | calls on open | calls on user action |
|---|---|---|
| every page (layout) | `GET /auth/me` (→ every screen query waits for it), `GET /orders/count?status=new` (polls every 30 s) | `POST /auth/logout` |
| /login, /reset, /reset/:token | `GET /auth/me` | `POST /auth/login`, `POST /auth/forgot`, `POST /auth/reset` |
| / (overview) | `GET /reports/overview`, `GET /promotions` | – |
| /orders | `GET /orders/counts` (polls 30 s), `GET /orders` (infinite list) | `POST /orders/bulk-status` |
| /orders/print | `GET /orders/slips/print?ids=` | – |
| /orders/:id | `GET /orders/:id` | `POST /orders/:id/status`, `GET /orders/:id/whatsapp`, `POST /codes/:id/send`, `POST /customers/:id/block`, edit dialog: `GET /api/v1/store/config`, `GET /products?status=published` → `GET /products/:id`, `PATCH /orders/:id`; return dialog: `POST /orders/:id/returns` |
| /customers, /customers/:id | `GET /customers`, `GET /customers/:id` | `POST /customers/:id/block`, `/unblock` |
| /products | `GET /categories`, `GET /products` | `POST /products/bulk`, `POST /products/:id/duplicate` |
| /products/new | `GET /size-sets`, `GET /categories`, `GET /size-charts` | `POST /products` |
| /products/:id | `GET /products/:id` → `GET /categories`, `GET /size-charts`, `GET /size-sets` | `PATCH /products/:id`, `POST …/duplicate`, `PUT …/sizes`, `PUT …/stock`, `POST/PATCH/DELETE …/colours`, `POST …/photos` (batches of 4), `PUT …/photos/order`, `PATCH/DELETE …/photos/:photoId` |
| /categories | `GET /categories` | `POST /categories`, `PATCH /categories/:id`, `PUT /categories/order` |
| /sizes | `GET /size-sets`, `GET /size-charts` | `POST /size-sets`, `PATCH /size-sets/:id`, `POST …/sizes`, `PATCH …/sizes/:sizeId`, `PUT …/order`, `POST/PATCH /size-charts` |
| /promotions | `GET /promotions` | `POST /promotions/:id/pause|resume|end` |
| /promotions/new, /:id | `GET /promotions/:id` → `GET /categories`, `GET /products` (picker), `POST /promotions/preview` (on every valid edit, 400 ms debounce) | `POST /promotions`, `PATCH /promotions/:id`, pause/resume/end |
| /codes | `GET /codes`, (dialogs) `GET /categories` | `POST /codes`, `POST /codes/bulk`, `PATCH /codes/:id`, `POST /codes/:id/send` |
| /loyalty | `GET /loyalty/rules`, `GET /loyalty/campaigns`, (dialog) `GET /api/v1/store/config`, `POST /loyalty/campaigns/preview` (on filter change) | `POST /loyalty/rules`, `PUT /loyalty/rules/:id`, `POST /loyalty/campaigns` |
| /home-page | `GET /home-slides`, (dialog) `GET /promotions` | `POST/PATCH /home-slides` (multipart, then a second PATCH when fields are cleared), `DELETE /home-slides/:id`, `PUT /home-slides/order` |
| /pages | `GET /pages`, `GET /pages/:id` | `POST /pages`, `PATCH /pages/:id`, `DELETE /pages/:id` |
| /delivery | `GET /delivery-areas` | `POST/PATCH /delivery-areas`, `PUT /delivery-areas/order` |
| /reports, /reports/:name | `GET /reports/:name?from&to` | `GET /reports/:name?format=csv` |
| /settings | `GET /settings` | `PATCH /settings` |
| /staff | `GET /staff`, `GET /staff/:id` | `POST /staff`, `PATCH /staff/:id` |
| /activity | `GET /staff`, `GET /activity` | – |

**Store (apps/store)** — QueryClient: staleTime 60 s, gcTime 15 min. There are no customer accounts
(no account page); there is no `useMutation`.

| screen | calls on open | calls on user action |
|---|---|---|
| every page (layout) | `GET /store/config` | header search: `GET /search?q&limit=6`; cart drawer: `POST /cart/quote` |
| / (home) | `GET /store/home`, `GET /products?sort=newest&limit=10`, card prefetch `GET /products/:slug` (when a card has been visible 600 ms, on hover, on focus) | – |
| /shop, /sale, /c/:slug | `GET /products?…&limit=24`, card prefetch `GET /products/:slug` | filters, load more |
| /products/:slug | `GET /products/:slug` (usually prefetched) → related cards prefetch | add to cart (local only) |
| /search | `GET /search?q&limit=48` | – |
| /checkout | `POST /cart/quote` (again when area, code or phone change) | `POST /orders` |
| /order/:token | `GET /orders/track/:token` (polls every 60 s) | – |
| /pages/:slug | `GET /pages/:slug` | – |
| any page load (server) | `GET /*` (store HTML with SEO head tags), `GET /robots.txt`, `GET /sitemap.xml` | – |

Claude (MCP): `POST /mcp` (tools forward to the admin routes above over loopback, so each tool call
also logs the admin request it makes), `GET/POST /upload/:token` (photo upload page).

## 7. Machine load

The machine is shared with other projects. On 2026-11-27 from about 02:30 the host CPU was ~86 %
busy (14 logical CPUs) from other work (other projects' servers and load tests, a second MySQL, a
`cat /dev/zero` left running since the evening before), and a bare `SELECT 1` to the Docker MySQL
took **7–21 ms** (normally well under 1 ms). Timings taken in that state are recorded as such and
not trusted; the before/after comparison uses runs taken when `SELECT 1` was back under 1 ms.

## 8. Baseline, changes and results

### 8.1 Changes made (each kept only where the log or a test showed it was right)

| area | change | why (evidence) |
|---|---|---|
| reports | days missing from the nightly roll-up are computed in **one batch of 4 grouped queries** (`computeDays`) instead of 4 queries per day one after another | e2e data has no roll-up: a 4-month report ran ~480 queries in a row (26.8 s in the first log); test: batch equals day-by-day (`reports-jobs-db.test.ts`) |
| promotions list | orders and sales per promotion from **two grouped queries** instead of three correlated subqueries per promotion (one scanned every order with OR + EXISTS) | pilot log: 2 queries, 2.1 s per query, 4.3 s per request |
| session lookup | permissions read in the **same query** as the session (`JSON_OBJECTAGG`) | every dashboard request: 2 round trips → 1 |
| staff invite | no argon2 hash of a throw-away password; the account stores a marker no password can match, and login checks such accounts against the dummy hash (same answer time) | the invite paid a full password hash for nothing |
| campaigns, bulk codes | **one multi-row INSERT per batch** instead of one INSERT per customer/code (clashes of the random suffix retry the statement) | 500 codes = 500 round trips |
| reorders (categories, sizes, slides, delivery areas, photos) | **one UPDATE … CASE** instead of one UPDATE per row | 150 areas = 150 round trips |
| cart quote | area, items, promotions and code read **in parallel** | 4 round trips in a row → 1 |
| place order | idempotency, blocked check, area, items, promotions and settings read **in parallel before** the transaction (the same fresh, non-cached reads it made inside); the transaction keeps only the locking work | fewer statements while stock rows and the order counter are locked |
| order status | the store catalogue cache is cleared only by **cancel, refused and returned** (the moves that change available stock); confirm, ship and deliver keep it warm | every status change emptied the whole store cache; test: `cache-writes.test.ts` |
| product edits | colour edit/delete and stock save **lock the product row first** (one lock order with size changes) | benchmark: deadlock (500) between stock save and size change on one product |
| races found by the benchmark | duplicating/creating products at the same moment retries on the slug key (was 409); editing a page or slide someone just deleted gives 404 (was 500) | benchmark log lines |
| store list | while a promotion runs, **price sort and price filter use the shown (sale) price**, worked out with the cards' own pricing function; otherwise unchanged SQL keyset paging | test:all store e2e: "prices ascend" failed ($58.86 before $52.94) — the API sorted by list price; test in `store.test.ts` |
| promotion end | `ends_at` = the earlier of the app's and the database's clock | status is computed by the database; a test database 49 ms behind the host showed an ended promotion as running |
| store pages | the HTML the API serves for store pages **preloads** its first API call(s) and the home hero image (same srcset/sizes as the carousel) | first data and LCP image start with the HTML instead of after the scripts; test in `store.test.ts` |
| store cart drawer | quotes **only while open** | it stayed mounted after the first open and quoted again on checkout next to checkout's own quote |
| logging | pool wait per request (`poolMs`) and event-loop delay / GC per second (`<run>.loop.jsonl`) | to explain slow lines whose time is not in the database |

### 8.2 Results so far (raw logs in perf/logs/)

| run | code | machine | requests | p50 | p99 | ≥ 50 ms | errors | missing endpoints |
|---|---|---|--:|--:|--:|--:|--:|--:|
| `baseline.jsonl` | original (worktree at 9855ec9 + logging only) | busy (SELECT 1 1.2–16 ms) | 108,466 (stopped at the 90 min limit) | 57.2 ms | 5,322 ms | 58,121 | 10 | 11 (routes added since) |
| `after3.jsonl` | current | quiet (SELECT 1 0.5 ms) | 132,226 | 18.6 ms | 1,444 ms | 30,407 | 1 (login deadlock, fixed since) | 0 |

Per endpoint and screen: `perf/table-before-after.md` (generated by `node perf/table.mjs perf/logs/after3.jsonl --before perf/logs/baseline.jsonl`). Biggest wins: promotions list max 163 s → 0.3 s, campaigns 53 s → 0.4 s, delivery-area order 57 s → 0.7 s, every report day computed in 4 queries instead of 4 per day.

**Not met.** Where the remaining slow lines come from (after3):
- First 3 minutes, 50 shoppers + 10 staff with no pause between requests: 41,032 requests, p50 39 ms, 18,388 ≥ 50 ms. The database pool is saturated: requests wait on average 208 ms for a connection, queries average 9.5 ms. With 60 requests always in flight, one Node process and one MySQL on this laptop, Little's law puts the average near 180 ms whatever the code does.
- After the shoppers finish (staff only): 91,194 requests, p50 16 ms, 12,019 ≥ 50 ms. 5,000 photo uploads (processing 190–440 ms each), 2,000 argon2 hashes and 1,000 campaigns (150k codes) in 30 minutes keep the CPU and the database busy, so ordinary queries take 3–4 ms instead of 0.5 ms; order edits/status changes (20–27 queries) then pass 50 ms.
- The benchmark's own writes distort the data: 1,000 campaigns made 187,000 promo codes dated today and 1,000 promotions, so "codes issued in the last 7 days" and the promotions list cover far more than a real store would have.

### 8.3 Decisions for the owner

1. **Load model.** "50 shoppers and 10 staff at once" is measured with no pause between a user's requests (each user is a continuous stream: about 330 requests/s here). A realistic shopper pauses 2–10 s between pages and a staff member 3–30 s. Measure with think time (same 50 + 10 users, same ≥ 1,000 requests per endpoint over a longer run), or keep the no-pause stress test as the target?
2. **Exceptions** (evidence from after3, time outside the step): login and reset (argon2 34 ms p50 / 79 ms max; rest 20 ms p50); photo uploads (processing 190–440 ms per photo plus queue; rest 17–30 ms p50).
