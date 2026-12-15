# Admin API contract

Source of truth: `apps/api/src` (Express 5, Kysely/MySQL, Zod 4). This file documents every route under
`/api/v1/admin`. Field names below are the exact JSON keys the server sends and accepts.

---

## 0. Conventions (read first)

### 0.1 Transport

| Item | Rule |
|---|---|
| Base path | `/api/v1/admin` |
| Auth | Cookie `adl_sid` (httpOnly, SameSite=Lax, path `/`, max-age = `SESSION_IDLE_HOURS`, default 12 h, sliding). Use `fetch(..., { credentials: 'include' })`. |
| CORS | Only `ADMIN_ORIGIN` (default `http://localhost:5174`), `credentials: true`. Exposed response headers: `ETag`, `X-Request-Id`. |
| CSRF | **Every non-GET/HEAD/OPTIONS request** (including `/auth/login`) must send header `X-Requested-With: adlouni-admin`, or the server returns 403 `csrf`. |
| Body | JSON (`Content-Type: application/json`, max 1 MB), except the two multipart upload routes (product photos, home slides). |
| Unknown body keys | Silently dropped (Zod `z.object` strips them). |
| Every response | Has header `X-Request-Id` (26-char ULID-style id). Shown in 500 messages as "Reference". |
| Express ETag | Disabled globally. `ETag` appears only on the routes marked so below. |

### 0.2 Value formats in responses

| Kind | Format |
|---|---|
| Money | Integer **cents**, keys end in `_cents` / `Cents` (e.g. `price_cents: 4000` = $40.00). Currency is always USD. Only exceptions: `cashToCollect` (slips) and WhatsApp `message` text, which are pre-formatted strings like `"$40.00"`. |
| Timestamps | ISO 8601 UTC with milliseconds: `"2026-11-26T09:14:03.120Z"` (MySQL DATETIME(3) → JS Date → JSON). Nullable timestamps are `null`. |
| Report days | `"YYYY-MM-DD"` in the store time zone (`settings.store.timeZone`, default `Asia/Beirut`). |
| Ids | Positive integers. |
| Phones | E.164 strings: `"+96170123456"`. |
| Booleans | **Mostly real booleans, but some routes return raw MySQL TINYINT `0`/`1`.** Each route below says which. Treat both `1`/`true` as true in the client (`Boolean(x)`). |
| JSON columns | (`table_json`, `filter_json`, `before_json`, `after_json`) are returned already parsed as objects/arrays (mysql2 default), not strings. |
| Keys | Database rows use `snake_case`; computed/aggregate objects built in code use `camelCase` (`nextCursor`, `allowedMoves`, `rewardCodes`, `issuedCodes`, report fields…). Request bodies are always `camelCase`. |

### 0.3 Pagination

Cursor lists return:

```json
{ "items": [ ... ], "nextCursor": "eyJpZCI6MTIzfQ" }
```

`nextCursor` is an opaque base64url string, or `null` when there are no more rows. Pass it back as `?cursor=`. An invalid cursor is ignored (first page). Non-cursor lists return `{ "items": [...] }` with no `nextCursor`. A few endpoints return a bare object (noted).

### 0.4 Images (`src/lib/images.ts`)

Uploads are re-encoded to WebP at widths 400/800/1600 (never upscaled), EXIF stripped. Stored under a base key
like `products/12/lz3k9a-AbC123xYz0`. URLs are built as:

```json
{
  "small":  "<MEDIA_PUBLIC_URL>/<baseKey>-400.webp",
  "medium": "<MEDIA_PUBLIC_URL>/<baseKey>-800.webp",
  "large":  "<MEDIA_PUBLIC_URL>/<baseKey>-1600.webp"
}
```

`MEDIA_PUBLIC_URL` defaults to `/media` (served by the API itself in local mode, so a relative URL like
`/media/products/12/lz3k9a-AbC123xYz0-400.webp`); in production it is an absolute CDN/bucket URL. Upload limits:
15 MB per file; accepted formats JPEG, PNG, WebP, HEIC/HEIF, AVIF, TIFF; minimum 200×200 px.

### 0.5 ETag / optimistic concurrency (`src/lib/etag.ts`)

- ETag value: `W/"<updated_at in epoch ms>"`, e.g. `W/"1764148443120"`. Because it is derived from `updated_at`,
  the client can rebuild it from any response body: `` `W/"${Date.parse(row.updated_at)}"` ``.
- Send it back as `If-Match` on edits. Missing header or `*` = no check.
- Generic check (`checkIfMatch`): mismatch → **412 `stale_record`**. Used by: `PATCH /staff/:id`, `PATCH /categories/:id`, `PATCH /products/:id`, `PATCH /promotions/:id`.
- Orders (`POST /orders/:id/status`, `PATCH /orders/:id`) parse If-Match themselves: a header that is not exactly `W/"<digits>"` → **412 `stale_record`**; a well-formed but outdated version → **409 `stale_record`** (same code, different status). Treat both as "reload".
- Routes that **send** an `ETag` header: `GET /staff/:id`, `PATCH /staff/:id`, `PATCH /categories/:id`, `GET /products/:id`, `POST /products`, `PATCH /products/:id`, `GET /orders/:id`, `POST /orders/:id/status`, `PATCH /orders/:id`, `GET /customers/:id`, `GET /promotions/:id`, `POST /promotions`, `PATCH /promotions/:id`.
- No other route checks If-Match.

### 0.6 Errors (`src/lib/errors.ts`, `src/middleware/core.ts`)

Every error body:

```json
{ "error": { "code": "string", "message": "Human-readable sentence.", "details": "optional, any shape" } }
```

`details` is omitted when absent.

**Validation (400 `validation_failed`)** — any Zod failure on body, query or path param:

```json
{
  "error": {
    "code": "validation_failed",
    "message": "Some fields are not valid.",
    "details": [
      { "path": "items.0.qty", "message": "Too small: expected number to be >=1" },
      { "path": "email", "message": "Invalid email address" }
    ]
  }
}
```

(The `message` texts above are illustrative; exact wording is Zod's.) `path` is the Zod issue path joined with `.` (array indexes included). For a bad path parameter (e.g. `/products/abc`) or a bad top-level value the `path` is `""`. Messages are Zod 4 default English unless a custom one is noted (e.g. password `"Use at least 10 characters."`, colour `"Use a colour like #D8C9B0"`).

**Generic codes produced by middleware/handler:**

| Status | code | When |
|---|---|---|
| 400 | `validation_failed` | Zod schema failed (details array above) |
| 400 | `bad_json` | Body is not valid JSON |
| 400 | `bad_request` | Image unreadable / wrong format / < 200 px (messages: "This file is not an image we can read.", "Use a JPEG, PNG, WebP or HEIC photo.", "The photo is too small; use at least 200 px on each side.") |
| 401 | `unauthorized` | No/expired session, or staff deactivated ("Please sign in.") |
| 403 | `forbidden_area` | Signed in but lacks the permission ("You don't have access to this.") |
| 403 | `csrf` | Missing `X-Requested-With: adlouni-admin` on a write ("Missing request header.") |
| 404 | `not_found` | Record missing (`"<Thing> not found."`) or unknown route (`"Not found."`) |
| 409 | `conflict` / specific code | Business conflict (codes listed per route) |
| 409 | `in_use` | FK prevents delete ("This is in use and cannot be deleted. Hide it instead.") |
| 412 | `stale_record` | If-Match mismatch: "This was changed by someone else. Reload to see the latest version." |
| 413 | `too_large` | JSON body > 1 MB or an upload file > 15 MB |
| 422 | specific code | Business rule (codes per route) |
| 422 | `invalid_data` | DB CHECK constraint refused the data |
| 429 | `too_many_attempts` | Login rate limit (5 failed per 15 min per email+IP) |
| 500 | `server_error` | Unhandled: "Something went wrong. Reference: <requestId>" |
| 503 | `busy` | DB unavailable/too many connections. Header `Retry-After: 2`. "We are busy right now. Please try again in a moment." Client should retry. |

Note: `POST /auth/forgot` has its own rate limit (5 per 15 min per IP) using express-rate-limit's **default** handler: status 429 with a plain-text body (not the JSON error shape).

### 0.7 Permissions (`src/types.ts`)

Areas (exact strings):

```
orders, products, catalog, content, promotions, codes_loyalty, customers, delivery, reports, assistant
```

Levels: `view` | `edit` (`edit` implies `view`). Roles: `owner` | `staff`. **Owners pass every check.** Staff have a
`permissions` map `{ [area]: "view" | "edit" }`; an absent area = no access.

`can(staff, area, level)`: owner → true; area `'owner'` → only owners; else `perm === 'edit' || (perm === 'view' && level === 'view')`.

Middleware used in the tables below:
- `requireArea(A)` — `view` for GET/HEAD, `edit` for any other method.
- `requirePermission(A, L)` — fixed level.
- `owner` — `requirePermission('owner')`: owners only, any method.

All routes except `/auth/*` first require a signed-in staff member (401 otherwise), then the permission (403).
The `assistant` area exists in the enum but no admin route uses it yet (see `flags.assistant` in `/auth/me`).

---

## 1. Auth — `/api/v1/admin/auth` (`modules/auth.ts`)

No session needed except `/me`. CSRF header still required on POSTs.

### Me object (shared by `/login` and `/me`)

```ts
{
  id: number;
  name: string;
  email: string;
  role: 'owner' | 'staff';
  permissions: Partial<Record<Area, 'view' | 'edit'>>; // only areas the staff member has; {} for most owners
  flags: { assistant: false; email: boolean };         // assistant: always false for now; email: the store can email customers now (Gmail or server mail)
}
```

### POST /auth/login
- Permission: none. Rate limit: 5 failed attempts / 15 min per (lower-cased email + IP); successful logins don't count.
- Body: `email` string (required, trimmed, lower-cased, max 190), `password` string (required, max 200).
- 200: Me object + sets `adl_sid` cookie. Updates `last_login_at`.
- Errors: 401 `bad_credentials` ("Email or password is not correct.") — also for inactive staff; 429 `too_many_attempts`.

```json
{ "id": 1, "name": "Rami", "email": "rami@example.com", "role": "owner", "permissions": {}, "flags": { "assistant": false } }
```

### POST /auth/logout
- Permission: none. No body. Deletes the session (if cookie present) and clears cookie.
- 204, empty body.

### GET /auth/me
- Permission: signed in (`requireStaff`). 401 `unauthorized` otherwise — use this to detect "not signed in".
- 200: Me object.

```json
{ "id": 4, "name": "Maya", "email": "maya@example.com", "role": "staff",
  "permissions": { "orders": "edit", "products": "view", "reports": "view" },
  "flags": { "assistant": false } }
```

### POST /auth/forgot
- Permission: none. Rate limit 5 / 15 min per IP (plain-text 429).
- Body: `email` string (required, trimmed, lower-cased, max 190).
- 200 `{ "ok": true }` always (whether or not the email exists). Emails a link `<ADMIN_ORIGIN>/reset/<token>` valid 30 min.

### POST /auth/reset
- Permission: none.
- Body: `token` string (required, 10–200; the `<token>` path segment of the reset/invite link), `password` string (required, 10–200, message "Use at least 10 characters.").
- 200 `{ "ok": true }`. Signs the user out everywhere (does **not** sign in; call `/auth/login` next).
- Errors: 400 `bad_token` ("This link has expired. Ask for a new one.") — unknown, used or expired token.
- Note: staff invites (`POST /staff`) use the same link format (`/reset/<token>`, valid 7 days), so the dashboard's reset page also serves as "set your first password".

### POST /auth/password
- Permission: signed in (any staff member, for their own account). Rate limit 5 wrong tries / 15 min per staff member (JSON 429 `too_many_attempts`).
- Body: `currentPassword` string (required, max 200), `newPassword` string (required, 10–200, message "Use at least 10 characters.").
- 200 `{ "ok": true, "assistantConnectionsEnded": number }`. This session stays signed in; the person's other sessions are signed out, and every assistant connection they approved (OAuth: claude.ai and other apps) is revoked with its tokens. The server token (`MCP_DEV_TOKEN`) is not affected.
- Errors: 400 `wrong_password` ("Your current password is not correct."), 400 `same_password` ("Choose a password different from the current one."), 400 validation for a short password.
- Activity log: `staff` / `password_change` (after: `{ assistantConnectionsEnded }`), plus `assistant_connection` / `revoke` (after: `{ why: "password changed" }`) per connection ended.
- Dashboard: account menu → Change password (`features/auth/ChangePasswordDialog.tsx`).

---

## 2. Staff — `/api/v1/admin/staff` (`modules/staff.ts`)

Permission for every route: **owner**.

### Staff detail object (`loadStaff`)

```ts
{
  id: number; name: string; email: string; role: 'owner'|'staff';
  is_active: boolean;               // real boolean
  last_login_at: string | null;
  created_at: string; updated_at: string;
  permissions: Partial<Record<Area,'view'|'edit'>>;
}
```

### GET /staff
- 200 `{ items: [{ id, name, email, role, is_active (boolean), last_login_at }] }`, ordered by name. No pagination.

```json
{ "items": [ { "id": 4, "name": "Maya", "email": "maya@example.com", "role": "staff", "is_active": true, "last_login_at": "2026-11-25T08:00:00.000Z" } ] }
```

### GET /staff/:id
- 200 Staff detail. **Sets ETag.** 404 `not_found` ("Staff member not found.").

```json
{ "id": 4, "name": "Maya", "email": "maya@example.com", "role": "staff", "is_active": true,
  "last_login_at": null, "created_at": "2026-10-01T10:00:00.000Z", "updated_at": "2026-11-20T12:00:00.000Z",
  "permissions": { "orders": "edit", "reports": "view" } }
```

### POST /staff
- Body:
  - `name` string, required, trimmed, 1–120
  - `email` string, required, trimmed, lower-cased, valid email, max 190
  - `role` `'owner'|'staff'`, optional, default `'staff'`
  - `permissions` object `{ [Area]: 'view'|'edit'|null }`, optional, default `{}` (null entries ignored)
- Creates the account with an unusable password and emails an invite link (`/reset/<token>`, 7 days).
- 201: Staff detail (no ETag header).
- Errors: 409 `email_taken`.

### PATCH /staff/:id
- **If-Match checked (412).** Sets ETag.
- Body (all optional): `name` string trimmed 1–120; `role` `'owner'|'staff'`; `isActive` boolean; `permissions` `{ [Area]: 'view'|'edit'|null }` — **merge**: listed areas are set, `null` removes that area, unlisted areas are unchanged. Email cannot be changed.
- Always bumps `updated_at`. `isActive: false` also deletes all that staff member's sessions (signs them out).
- 200: Staff detail.
- Errors: 404; 409 `last_owner` ("The store needs at least one active owner.") when demoting/deactivating the last active owner; 412.

---

## 3. Catalog — categories, size sets, size charts (`modules/catalog.ts`)

Permission: `requireArea('catalog')` on all three routers (view for GET, edit otherwise).

### 3.1 Categories — `/api/v1/admin/categories`

Category row (full, from POST/PATCH):

```ts
{ id, parent_id: number|null, name, slug, image_key: string|null, sort_order: number,
  is_visible: 0|1,           // RAW TINYINT in POST/PATCH responses
  created_at, updated_at }
```

#### GET /categories
- 200 `{ items: [{ id, parent_id, name, slug, image_key, sort_order, is_visible (boolean), updated_at, product_count (number) }] }` ordered by `sort_order`, `id`. Flat list; build the tree from `parent_id`. No `created_at` here.

```json
{ "items": [ { "id": 3, "parent_id": null, "name": "Hoodies", "slug": "hoodies", "image_key": null, "sort_order": 1, "is_visible": true, "updated_at": "2026-11-20T12:00:00.000Z", "product_count": 12 } ] }
```

#### POST /categories
- Body: `name` string trimmed 1–120 (required); `slug` string trimmed max 140 (optional; slugified; default = slugified name); `parentId` int>0 | null (optional); `imageKey` string max 255 | null (optional — a raw storage key; there is **no category image upload endpoint**); `isVisible` boolean (optional, default true). New category goes to the end of the order.
- 201: Category row (`is_visible` 0/1). No ETag header.
- Errors: 409 `slug_taken`.

```json
{ "id": 9, "parent_id": null, "name": "Scarves", "slug": "scarves", "image_key": null, "sort_order": 7, "is_visible": 1, "created_at": "2026-11-26T09:00:00.000Z", "updated_at": "2026-11-26T09:00:00.000Z" }
```

#### PATCH /categories/:id
- **If-Match checked (412).** Sets ETag.
- Body: `patchOf(CategoryBody)` — same fields as POST, all optional, no defaults: `name`, `slug`, `parentId`, `imageKey`, `isVisible`.
- 200: Category row (`is_visible` 0/1).
- Errors: 404; 409 `conflict` ("A category cannot be its own parent."); 422 `parent_not_found`; 422 `parent_not_top_level` (the parent is itself inside another category: two levels only); 422 `category_has_children` (a category with sub-categories cannot go under another one); 409 `slug_taken`; 412. POST checks the same parent rules.

#### PUT /categories/order
- Body: `ids` int[] (1–500), the new order; position i gets `sort_order = i+1`. Unknown ids ignored.
- 204, empty body.

#### DELETE /categories/:id
- Deletes a category nothing uses; the picture files go with it. 204, empty body. Logged as `category` / `delete`.
- Errors: 404; 409 `category_in_use` (products are in it, or a promotion or code is aimed at it; `details` has the counts); 409 `category_has_children`.

### 3.2 Size sets — `/api/v1/admin/size-sets`

Size set object:

```ts
{ id, name, updated_at, sizes: [{ id, size_set_id, label, sort_order }] } // sizes ordered by sort_order
```

#### GET /size-sets
- 200 `{ items: SizeSet[] }`, ordered by name.

```json
{ "items": [ { "id": 1, "name": "Letters", "updated_at": "2026-11-01T10:00:00.000Z",
  "sizes": [ { "id": 1, "size_set_id": 1, "label": "S", "sort_order": 1 }, { "id": 2, "size_set_id": 1, "label": "M", "sort_order": 2 } ] } ] }
```

#### POST /size-sets
- Body: `name` string trimmed 1–80 (required); `sizes` string[] (1–40 items, each trimmed 1–20), in display order. Case-insensitive duplicates refused.
- 201: SizeSet.
- Errors: 409 `duplicate_size` ("Each size can appear only once."), 409 `name_taken`.

#### POST /size-sets/:id/sizes
- Body: `label` string trimmed 1–20. Appended at the end.
- 201: SizeSet. Errors: 404 ("Size set not found."); 409 `duplicate_size`.

#### PATCH /size-sets/:id
- Body: `name` string trimmed 1–80 (**required**). Rename only. Does not bump `updated_at`.
- 200: SizeSet. Errors: 404. (A duplicate name is not caught explicitly → likely 500 `server_error`.)

#### PATCH /size-sets/:id/sizes/:sizeId
- Body: `label` string trimmed 1–20 (required).
- 200: SizeSet. Errors: 404 ("Size not found."); 409 `duplicate_size`.

#### PUT /size-sets/:id/order
- Body: `ids` int[] (1–500) size ids in new order (ids not in this set ignored).
- 200: SizeSet (unlike categories, returns the object, not 204).

#### DELETE /size-sets/:id
- Deletes a set nothing uses, with its sizes. 204. Errors: 404; 409 `size_set_in_use` (products use it); 409 `size_in_use` (a size is still referenced by stock, a product or an order line).

#### DELETE /size-sets/:id/sizes/:sizeId
- 200: the SizeSet. Errors: 404; 409 `size_in_use` (a product offers it, stock is kept for it or an order line names it; `details` = `{ products, stock, orders }`); 409 `last_size` (a set keeps at least one size).

### 3.3 Size charts — `/api/v1/admin/size-charts`

Size chart row:

```ts
{ id, name, table_json: { columns: string[]; rows: { size: string; values: string[] }[] }, notes: string|null, created_at, updated_at }
```

Note request key is `table`, response key is `table_json`.

#### GET /size-charts
- 200 `{ items: SizeChart[] }` ordered by name.

```json
{ "items": [ { "id": 2, "name": "Hoodies", "table_json": { "columns": ["Chest cm", "Length cm"], "rows": [ { "size": "M", "values": ["104", "70"] } ] }, "notes": null, "created_at": "2026-11-01T10:00:00.000Z", "updated_at": "2026-11-01T10:00:00.000Z" } ] }
```

#### DELETE /size-charts/:id
- 204. Errors: 404; 409 `size_chart_in_use` (products show it).

#### POST /size-charts
- Body: `name` string trimmed 1–120 (required); `table` object (required): `columns` string[] 1–10 (each max 40), `rows` array 1–40 of `{ size: string max 20, values: string[] (each max 20) }`; `notes` string max 2000 | null (optional). (Values array length is not checked against columns.)
- 201: SizeChart. Errors: 409 `name_taken`.

#### PATCH /size-charts/:id
- Body: `patchOf(ChartBody)` — `name`, `table` (whole table replaces), `notes`; all optional.
- 200: SizeChart. Errors: 404.

---

## 4. Products — `/api/v1/admin/products` (`modules/products.ts`)

Permission: `requireArea('products')` for every route.

### Product detail object (`loadProduct`) — returned by GET/:id and by every write route on a product

```ts
{
  id: number; title: string; slug: string;
  description: string|null; fabric_care: string|null;
  category_id: number; size_set_id: number;
  price_cents: number; cost_cents: number|null;
  status: 'draft'|'published'|'hidden';
  is_featured: boolean; size_guide_on: boolean;      // real booleans
  size_chart_id: number|null;
  published_at: string|null;                         // set the first time it is published, never cleared
  search_text: string;                               // internal (category + colour names)
  created_at: string; updated_at: string;
  sizes:   { id: number; label: string; sort_order: number }[];          // offered sizes, by sort_order
  colours: { id: number; name: string; hex: string; sort_order: number }[];
  photos:  { id: number; colour_id: number|null; storage_key: string; width: number; height: number;
             sort_order: number; is_cover: boolean; urls: { small: string; medium: string; large: string } }[];
  stock:   { id: number; colour_id: number; size_id: number; on_hand: number; reserved: number; available: number }[];
}
```

`stock` has one row per colour × offered size (created automatically at 0). `available = on_hand - reserved` (DB generated column). `width/height` are of the 1600 rendition.

### GET /products
- Query:
  - `q` string trimmed max 100 — LIKE match on title or slug
  - `category` int>0 — category id
  - `status` `'draft'|'published'|'hidden'`
  - `featured` `'true'|'false'`
  - `lowStock` `'true'` only — products with any stock row whose `available <= settings.lowStockThreshold` (default 3)
  - `cursor` string
  - `limit` int 1–100, default 50
- Order: `id` desc.
- 200 `{ items, nextCursor }`, item:

```ts
{ id, title, slug, price_cents, status, is_featured: boolean, updated_at, category: string /* category name */,
  stock_available: number /* sum of available over all variants */, cover_key: string|null, cover: string|null /* small (400) URL */ }
```

```json
{ "items": [ { "id": 41, "title": "Oversized hoodie", "slug": "oversized-hoodie", "price_cents": 4000, "status": "published", "is_featured": false, "updated_at": "2026-11-25T10:00:00.000Z", "category": "Hoodies", "stock_available": 17, "cover_key": "products/41/lz3k9a-AbC123xYz0", "cover": "/media/products/41/lz3k9a-AbC123xYz0-400.webp" } ], "nextCursor": null }
```

### GET /products/:id
- 200 Product detail. **Sets ETag.** 404.

```json
{ "id": 41, "title": "Oversized hoodie", "slug": "oversized-hoodie", "description": "Heavy cotton.", "fabric_care": null,
  "category_id": 3, "size_set_id": 1, "price_cents": 4000, "cost_cents": 1500, "status": "published",
  "is_featured": false, "size_guide_on": true, "size_chart_id": 2, "published_at": "2026-11-01T10:00:00.000Z",
  "search_text": "Hoodies Black Sand", "created_at": "2026-10-30T10:00:00.000Z", "updated_at": "2026-11-25T10:00:00.000Z",
  "sizes": [ { "id": 1, "label": "S", "sort_order": 1 } ],
  "colours": [ { "id": 7, "name": "Black", "hex": "#111111", "sort_order": 1 } ],
  "photos": [ { "id": 90, "colour_id": 7, "storage_key": "products/41/lz3k9a-AbC123xYz0", "width": 1600, "height": 2000, "sort_order": 1, "is_cover": true,
    "urls": { "small": "/media/products/41/lz3k9a-AbC123xYz0-400.webp", "medium": "/media/products/41/lz3k9a-AbC123xYz0-800.webp", "large": "/media/products/41/lz3k9a-AbC123xYz0-1600.webp" } } ],
  "stock": [ { "id": 300, "colour_id": 7, "size_id": 1, "on_hand": 5, "reserved": 1, "available": 4 } ] }
```

### POST /products
- Body (`ProductBody`):
  - `title` string trimmed 1–200 (required)
  - `slug` string trimmed max 220 (optional; default from title; made unique by appending `-2`, `-3`…)
  - `description` string max 10 000 | null (optional)
  - `fabricCare` string max 5 000 | null (optional)
  - `categoryId` int>0 (required)
  - `sizeSetId` int>0 (required)
  - `priceCents` int, 1–10 000 000 (required)
  - `costCents` int 0–10 000 000 | null (optional)
  - `status` `'draft'|'published'|'hidden'`, default `'draft'`
  - `isFeatured` boolean, default false
  - `sizeGuideOn` boolean, default false
  - `sizeChartId` int>0 | null (optional)
  - `sizeIds` int[] max 40, default `[]` — must all belong to `sizeSetId`
  - `colours` `{ name: string trimmed 1–60, hex: "#RRGGBB" }[]` max 30, default `[]`
- 201: Product detail. **Sets ETag.**
- Errors: 422 `size_chart_required` (sizeGuideOn without sizeChartId), 422 `bad_sizes` ("Some sizes are not part of the chosen size set."). A nonexistent categoryId/sizeSetId here is not caught (→ 500).

### PATCH /products/:id
- **If-Match checked (412).** Sets ETag.
- A new title changes the slug; the old slug is kept in `product_slugs` and the store redirects it (301; the JSON endpoint answers the product itself, whose `slug` is the current one). Changing `sizeSetId` is refused with 409 `stock_exists` (stock above 0 or held) or 409 `size_set_ordered` (an order names the product); allowed otherwise, and it offers every size of the new set. Product detail has `size_set_lock`: `'stock' | 'orders' | null`.
- Body: `patchOf(ProductBody without sizeIds, colours)` — `title, slug, description, fabricCare, categoryId, sizeSetId, priceCents, costCents, status, isFeatured, sizeGuideOn, sizeChartId`, **all optional, no defaults**. Sizes/colours/stock/photos have their own endpoints.
- Changing `sizeSetId` deletes all offered sizes and stock rows (then re-add sizes via PUT `/sizes`); refused if any stock has on_hand or reserved > 0.
- Setting `status: 'published'` sets `published_at` the first time.
- 200: Product detail.
- Errors: 404; 409 `stock_exists` ("Set stock to 0 in every size before changing the size set."); 412; 422 `size_chart_required`; 422 `bad_reference` ("The category, size set or chart does not exist.").

### PUT /products/:id/sizes
- Body: `sizeIds` int[] max 40 (required; may be `[]`) — full replacement of offered sizes; all must belong to the product's size set.
- Removed sizes' stock rows are deleted; refused if any of them has stock. New sizes get stock rows at 0.
- 200: Product detail (no ETag header).
- Errors: 404; 409 `stock_exists` ("A size you removed still has stock. Set it to 0 first."); 422 `bad_sizes`.

### POST /products/:id/colours
- Body: `name` string trimmed 1–60, `hex` `/^#[0-9A-Fa-f]{6}$/` (both required). Appended at the end; stock rows created.
- 201: Product detail plus `movedStock: { colour, pieces }`: the first colour of an uncoloured product takes over its "No colour" stock (`pieces` > 0 says how many moved). A product with colours never has no-colour stock rows. Errors: 404; 409 `duplicate_colour`.

### PATCH /products/:id/colours/:colourId
- Body (all optional): `name` string trimmed 1–60; `hex` `#RRGGBB`; `sortOrder` int 0–1000.
- 200: Product detail. Errors: 404 ("Colour not found."); 409 `duplicate_colour`.

### DELETE /products/:id/colours/:colourId
- Deletes the colour. (The handler does not delete stock rows itself; whether they cascade or the delete fails with 409 `in_use` depends on the DB foreign key, which was not found in the API source.)
- 200: Product detail (not 204). Removing the last colour is allowed: the no-colour stock rows (0 on hand) come back so stock can still be saved.
- Errors: 404; 409 `stock_reserved` ("Open orders are holding this colour. Ship or cancel them first.").

### PUT /products/:id/stock
- Body: `items` array (1–400) of `{ colourId: int>0, sizeId: int>0, set?: int 0–100000, add?: int −100000…100000 }`. Per item: if `set` given it replaces `on_hand`; otherwise `on_hand += add` (`add` missing = no change). Items not listed are untouched.
- 200: Product detail.
- Errors: 422 `bad_variant` ("That colour and size is not offered for this product."); 409 `below_reserved` with `details: { colourId, sizeId, reserved }` ("Open orders hold N of this size; stock cannot go below that."); also 409 `below_reserved` without details if the DB check trips.

```json
{ "items": [ { "colourId": 7, "sizeId": 1, "set": 10 }, { "colourId": 7, "sizeId": 2, "add": 5 } ] }
```

### POST /products/:id/duplicate
- Body (optional): `sizeSetId` int>0: the copy uses that size set and offers all its sizes. Copies product fields, sizes and colours (stock at 0, **no photos**). Title `"<title> (copy)"`, status `draft`, not featured.
- 201: Product detail of the **new** product. 404 if source missing.

### POST /products/bulk
- Body: `ids` int[] (1–500, de-duplicated); `action` `'publish'|'hide'|'draft'|'feature'|'unfeature'|'setCategory'`; `categoryId` int>0 (required only for `setCategory`).
  - `publish` → status published (+ published_at if first time); `hide` → hidden; `draft` → draft; `feature`/`unfeature` → is_featured; `setCategory` → category_id.
- 200 `{ "updated": <number of rows changed> }`.
- Errors: 422 `category_required`.

### POST /products/:id/photos (multipart)
- `Content-Type: multipart/form-data`. Fields:
  - `files` — file field, 1–10 files (field name **`files`**, repeated), ≤ 15 MB each
  - `colourId` — optional text field, positive integer (link photos to a colour)
- If the product had no photos, the first uploaded becomes cover. Appended at the end of the order.
- 201: Product detail.
- Errors: 422 `no_files` ("Choose at least one photo."); 404 (product or colour); 400 `bad_request` (image errors); 413 `too_large`. More than 10 files / wrong field name raise a multer error that is not mapped (→ 500).

### PUT /products/:id/photos/order
- Body: `ids` int[] (1–100) photo ids in new order.
- 200: Product detail.

### PATCH /products/:id/photos/:photoId
- Body (all optional): `isCover` literal `true` only (makes this the single cover); `colourId` int>0 | null (link/unlink colour); `kind` `'product'|'lifestyle'`.
- The cover must be a product shot: `isCover` on a worn (`lifestyle`) photo is 422 `cover_not_product_shot`. Marking the cover itself as worn passes the cover to the next product shot. A worn photo is never made the cover by an upload; deleting the cover hands it to the next product shot.
- 200: Product detail. Errors: 404 (photo or colour); 422.

### DELETE /products/:id/photos/:photoId
- Deletes the photo and its files; if it was the cover, the next by sort_order becomes cover.
- 200: Product detail. Errors: 404.

No DELETE for products (hide instead).

---

## 5. Orders — `/api/v1/admin/orders` (`modules/orders-admin.ts`, `services/orders.ts`)

Permission: `requireArea('orders')` on the router (view for GET; edit for POST/PATCH; write routes additionally declare `requirePermission('orders','edit')`).

Statuses: `new, confirmed, shipped, delivered, cancelled, refused, returned`.

### Allowed transitions (`TRANSITIONS`)

| from | allowed `to` |
|---|---|
| `new` | `confirmed`, `cancelled` |
| `confirmed` | `shipped`, `cancelled` |
| `shipped` | `delivered`, `refused` |
| `delivered` | `returned` |
| `cancelled`, `refused`, `returned` | — (final) |

Side effects: `confirmed` sets `confirmed_at`. `cancelled` releases reserved stock, gives back a used promo code, sets `closed_at`. `shipped` takes stock off hand, sets `shipped_at` and optional courier fields. `delivered` sets `delivered_at`, updates customer `delivered_count`/`total_spent_cents`, and **issues loyalty codes** (returned as `issuedCodes`). `refused` puts stock back on hand, increments customer `refused_count`, and sets `suggestBlock` when the count reaches `settings.refusalLimit` and the customer is not already blocked. `returned` puts stock back, disables unused reward codes from this order, reverses customer counters. `cancelled` and `refused` **require `reason`**.

### Order detail object (`loadOrder`)

All `orders` columns, plus joins and children:

```ts
{
  id, number /* "ADL-1042" */, tracking_token, idempotency_key,
  customer_id, phone, name, area_id, address, note: string|null,
  subtotal_cents, promo_savings_cents, order_offer_id: number|null, order_offer_cents,
  code_id: number|null, code_discount_cents, delivery_fee_cents, total_cents,
  status, courier_name: string|null, courier_note: string|null,
  exchange_of_order_id: number|null,
  placed_at, confirmed_at|null, shipped_at|null, delivered_at|null, closed_at|null, created_at, updated_at,
  area_name: string,                 // delivery area name
  code: string|null,                 // promo code text used
  items: { id, order_id, product_id, colour_id: number|null, size_id, title_snapshot, colour_snapshot, size_snapshot,
           qty, unit_price_cents, original_price_cents, line_total_cents, promotion_id: number|null, created_at }[],
  history: { from_status: Status|null, to_status: Status, reason: string|null,
             actor_type: 'staff'|'assistant'|'system'|'customer', actor_name: string|null, created_at }[],   // oldest first
  customer: { id, name, phone, order_count, delivered_count, refused_count, is_blocked: boolean } | null,
  rewardCodes: { id, code, kind: 'percent'|'fixed'|'free_delivery', value, expires_at|null, sent_at|null, used_count,
                 status: 'active'|'disabled'|'expired' }[],   // loyalty codes earned by this order
  returns: { id, order_id, kind: 'return'|'exchange', reason|null, replacement_order_id|null, created_by_staff_id|null, created_at }[],
  allowedMoves: Status[]             // TRANSITIONS[status]
}
```

Money relationship: `total_cents = subtotal_cents - order_offer_cents - code_discount_cents + delivery_fee_cents` (subtotal is after item promotions; `promo_savings_cents` is the item-promotion saving).

### GET /orders/count
- Query: `status` (Status enum, default `new`).
- 200 `{ "status": "new", "count": 4 }`. Header `Cache-Control: no-store`. Intended for 30 s badge polling.

### GET /orders/counts
- 200 bare object with every status key: `{ "new": 4, "confirmed": 2, "shipped": 7, "delivered": 120, "cancelled": 3, "refused": 1, "returned": 0 }`.

### GET /orders
- Query:
  - `status` Status enum (optional)
  - `q` string trimmed max 100 — matches: exact order number (upper-cased), `ADL-<digits of q>`, name LIKE, and phone LIKE digits (only if q has ≥ 4 digits)
  - `from`, `to` — any `Date`-parsable value (ISO recommended); `placed_at >= from` and `placed_at < to` (to is exclusive, UTC instant)
  - `cursor` string max 200
  - `limit` int 1–100, default 50
- Order: `placed_at` desc, `id` desc.
- 200 `{ items, nextCursor }`, item `{ id, number, name, phone, status, total_cents, placed_at, item_count /* sum of qty */ }`.

```json
{ "items": [ { "id": 1042, "number": "ADL-1042", "name": "Lea Haddad", "phone": "+96170123456", "status": "new", "total_cents": 4400, "placed_at": "2026-11-26T08:30:00.000Z", "item_count": 2 } ], "nextCursor": "eyJhdCI6Ii4uLiIsImlkIjoxMDQyfQ" }
```

### GET /orders/:id
- 200 Order detail. **Sets ETag.** 404.

```json
{ "id": 1042, "number": "ADL-1042", "tracking_token": "x9...", "idempotency_key": "6f1c...", "customer_id": 77, "phone": "+96170123456",
  "name": "Lea Haddad", "area_id": 2, "address": "Hamra, Bliss St, bldg 4", "note": null,
  "subtotal_cents": 4000, "promo_savings_cents": 0, "order_offer_id": null, "order_offer_cents": 0,
  "code_id": null, "code_discount_cents": 0, "delivery_fee_cents": 400, "total_cents": 4400,
  "status": "new", "courier_name": null, "courier_note": null, "exchange_of_order_id": null,
  "placed_at": "2026-11-26T08:30:00.000Z", "confirmed_at": null, "shipped_at": null, "delivered_at": null, "closed_at": null,
  "created_at": "2026-11-26T08:30:00.000Z", "updated_at": "2026-11-26T08:30:00.000Z",
  "area_name": "Beirut", "code": null,
  "items": [ { "id": 5001, "order_id": 1042, "product_id": 41, "colour_id": 7, "size_id": 2, "title_snapshot": "Oversized hoodie", "colour_snapshot": "Black", "size_snapshot": "M", "qty": 1, "unit_price_cents": 4000, "original_price_cents": 4000, "line_total_cents": 4000, "promotion_id": null, "created_at": "2026-11-26T08:30:00.000Z" } ],
  "history": [ { "from_status": null, "to_status": "new", "reason": null, "actor_type": "customer", "actor_name": null, "created_at": "2026-11-26T08:30:00.000Z" } ],
  "customer": { "id": 77, "name": "Lea Haddad", "phone": "+96170123456", "order_count": 1, "delivered_count": 0, "refused_count": 0, "is_blocked": false },
  "rewardCodes": [], "returns": [], "allowedMoves": ["confirmed", "cancelled"] }
```

### POST /orders/:id/status
- Permission: orders edit. **If-Match honoured** (409/412 `stale_record`, see 0.5). Sets ETag.
- Body: `to` Status (required); `reason` string trimmed max 255 (required when `to` is `cancelled` or `refused`); `courierName` string trimmed max 120 (optional, stored when `to = shipped`); `courierNote` string trimmed max 255 (same).
- 200:

```ts
{ order: OrderDetail,
  issuedCodes: { id: number; code: string; kind: 'percent'|'fixed'|'free_delivery'; value: number; expiresAt: string; ruleId: number }[],  // only on delivered
  suggestBlock: boolean }   // true only on refused when refusal limit reached
```

```json
{ "order": { "id": 1042, "status": "delivered", "...": "..." },
  "issuedCodes": [ { "id": 310, "code": "THANKS-7KQ2MZ", "kind": "percent", "value": 10, "expiresAt": "2026-12-26T09:00:00.000Z", "ruleId": 1 } ],
  "suggestBlock": false }
```

- Errors: 404; 409 `invalid_transition` with `details: { from, to, allowed: Status[] }`; 409/412 `stale_record`; 422 `reason_required` ("Give a reason.").
- After a `suggestBlock: true`, the UI should offer `POST /customers/:id/block`.

### POST /orders/bulk-status
- Permission: orders edit. No If-Match.
- Body: `ids` int[] (1–200, de-duplicated); `to` **`'confirmed'|'cancelled'` only**; `reason` string max 255 (optional, but every cancel fails with `reason_required` without it).
- Each order is moved independently; failures don't stop the rest.
- 200 `{ results: [{ id, ok: true } | { id, ok: false, error: <error code, e.g. "invalid_transition", "not_found", "reason_required"> }] }`.

```json
{ "results": [ { "id": 1042, "ok": true }, { "id": 1039, "ok": false, "error": "invalid_transition" } ] }
```

### PATCH /orders/:id
- Permission: orders edit. **If-Match honoured** (409/412 `stale_record`). Sets ETag. Only for status `new` or `confirmed`.
- Body (all optional):
  - `address` string trimmed 5–500
  - `areaId` int>0 — changes delivery fee (re-computed; free if a free-delivery code or the free-delivery threshold applies)
  - `note` string trimmed max 500 | null
  - `items` array 1–50 of `{ productId, colourId, sizeId: int>0, qty: int 1–100 }` — **replaces all lines**; duplicates merged; stock re-reserved; whole order **re-priced at today's prices and promotions**; the promo code is kept if it still qualifies, otherwise removed and its use given back.
- 200: Order detail.
- Errors: 404; 409 `not_editable` ("Only orders that have not shipped can be edited."); 409/412 `stale_record`; 422 `bad_area`; 409 `unavailable` ("Some items are not available in that colour and size."); 409 `sold_out` with `details: [{ productId, colourId, sizeId, title, size }]`.

### POST /orders/:id/returns
- Permission: orders edit. Only for `delivered` orders.
- Body:
  - `kind` `'return'|'exchange'` (required)
  - `reason` string trimmed max 255 (optional)
  - `items` array 1–50 of `{ orderItemId: int>0, qty: int 1–100, restock: boolean (default true) }` — restocked units go back on hand
  - `replacement` array max 50 of `{ productId, colourId, sizeId, qty 1–100 }` — required (non-empty) for `exchange`; creates a new linked order (status `confirmed`, all prices 0, `exchange_of_order_id` = this order, note `"Exchange for ADL-…"`) that reserves the replacement stock.
- When `kind = return` and every unit of every line has now been returned (cumulative), the order moves to `returned`.
- 201:

```json
{ "returnId": 12, "replacementOrderId": null, "orderStatus": "delivered", "order": { "id": 1042, "...": "OrderDetail" } }
```

`orderStatus` is `'returned'` after a full return, otherwise the current status.
- Errors: 404; 409 `not_delivered`; 422 `bad_line` ("That item is not part of this order."); 422 `too_many` ("You cannot return more than was ordered."); 422 `replacement_required`; 409 `unavailable`; 409 `sold_out` ("<title> in <colour>, <size> is sold out.").

### GET /orders/slips/print
- Permission: orders view.
- Query: `ids` — comma-separated order ids, 1–100, regex `^\d+(,\d+){0,99}$` (e.g. `?ids=1042,1043`).
- Returns **JSON data, not HTML** — the dashboard renders and prints the slips.
- 200:

```ts
{ store: string /* settings.store.name */,
  slips: { id, number, name, phone, address, note: string|null, total_cents, placed_at, area: string,
           cashToCollect: string /* "$44.00" */,
           items: { order_id, title_snapshot, colour_snapshot, size_snapshot, qty }[] }[] }
```

Unknown ids are silently skipped; slip order is not guaranteed to match `ids` (sort client-side).

```json
{ "store": "Adlouni", "slips": [ { "id": 1042, "number": "ADL-1042", "name": "Lea Haddad", "phone": "+96170123456", "address": "Hamra, Bliss St, bldg 4", "note": null, "total_cents": 4400, "placed_at": "2026-11-26T08:30:00.000Z", "area": "Beirut", "cashToCollect": "$44.00", "items": [ { "order_id": 1042, "title_snapshot": "Oversized hoodie", "colour_snapshot": "Black", "size_snapshot": "M", "qty": 1 } ] } ] }
```

### GET /orders/:id/whatsapp
- Permission: orders view.
- Query: `template` `'confirmOrder'|'shipped'`, default `confirmOrder`.
- Fills `settings.templates[template]` with `{name}` (first name), `{order}` (number), `{total}` ("$44.00"), `{address}`.
- 200 `{ url, message }` — `url` is `https://wa.me/<phone without +>?text=<urlencoded message>`; open it in a new tab. Nothing is sent by the server and nothing is recorded.

```json
{ "url": "https://wa.me/96170123456?text=Hello%20Lea%2C%20thank%20you...", "message": "Hello Lea, thank you for your order ADL-1042 ($44.00). Please reply YES to confirm delivery to: Hamra, Bliss St, bldg 4." }
```

### POST /orders/:id/email
- Permission: orders edit.
- Body: `template` `'confirmOrder'|'shipped'`, default `confirmOrder`. Same words as `/orders/:id/whatsapp`, emailed to the customer's email with a "See your order" button (`PUBLIC_STORE_URL/order/<tracking token>`). A service message: also sent to customers who stopped offers by email.
- **Sends at once** from the connected Gmail. Logged in the activity log (`order`, `email_sent`).
- 200 `{ to, subject, message }`.
- Errors: 404; 422 `no_email` (customer has no email), `email_off` (no Gmail connected), `email_failed` (the mail server refused; message says why).

---

## 6. Customers — `/api/v1/admin/customers` (`modules/orders-admin.ts`)

Permission: `requireArea('customers')`.

### GET /customers
- Query: `q` string trimmed max 100 (name LIKE; phone LIKE digits if ≥ 4 digits); `filter` `'returning'` (delivered_count ≥ 2) | `'blocked'` | `'inactive'` (last order > 60 days ago); `cursor` string max 200; `limit` int 1–100 default 50.
- Order: `id` desc.
- 200 `{ items, nextCursor }`, item `{ id, name, phone, order_count, delivered_count, refused_count, total_spent_cents, last_order_at|null, is_blocked: boolean }`.

```json
{ "items": [ { "id": 77, "name": "Lea Haddad", "phone": "+96170123456", "order_count": 3, "delivered_count": 2, "refused_count": 0, "total_spent_cents": 9600, "last_order_at": "2026-11-26T08:30:00.000Z", "is_blocked": false } ], "nextCursor": null }
```

### GET /customers/:id
- 200, **sets ETag** (no route checks it). 404.

```ts
{ id, name, phone, order_count, delivered_count, refused_count, total_spent_cents,
  first_order_at|null, last_order_at|null, is_blocked: boolean, block_reason: string|null, blocked_at|null,
  created_at, updated_at,
  addresses: { id, address, note|null, area: string, last_used_at }[],          // newest used first
  orders: { id, number, status, total_cents, placed_at }[],                     // newest first, max 100
  codes: { id, code, kind, value, status, used_count, expires_at|null, sent_at|null, source }[] }  // newest first
```

### POST /customers/:id/block
- Body: `reason` string trimmed 2–255 (required). Blocked customers cannot order and are excluded from campaigns.
- 200 `{ "ok": true }`. 404.

### POST /customers/:id/unblock
- No body. Clears block and **resets `refused_count` to 0**.
- 200 `{ "ok": true }`. 404.

### POST /customers/:id/email
- Permission: customers edit.
- Body: `subject` 1–150, `text` 1–5000 (plain text; blank lines make paragraphs). Emailed at once in the store layout; replies go to the store Gmail.
- 200 `{ to, subject }`. Errors: 404; 422 `no_email`, `email_off`, `email_failed`.

---

## 7. Marketing (`modules/marketing.ts`)

### 7.1 Promotions — `/api/v1/admin/promotions`

Permission: `requireArea('promotions')`.

Kinds: `percent` (value 1–100, % off items), `fixed` (value = cents off **per item unit**, floored at 0), `order_amount` (value = cents off the order when goods ≥ `min_order_cents`; target must be `store`).
Targets: `store`, `products`, `categories`.
Computed `status`: `'paused'` if is_paused, else `'scheduled'` if starts_at > now, else `'ended'` if ends_at ≤ now, else `'running'`.

Promotion row: `{ id, name, kind, value, min_order_cents|null, target, starts_at, ends_at|null, is_paused (see per route), created_by_staff_id|null, created_at, updated_at, status }`.

#### GET /promotions
- 200 `{ items }` ordered by `starts_at` desc. Item = promotion row with `is_paused: boolean` + `orders: number` (non-cancelled/refused orders it drove) + `sales_cents: number`.

```json
{ "items": [ { "id": 5, "name": "Winter 20%", "kind": "percent", "value": 20, "min_order_cents": null, "target": "categories", "starts_at": "2026-11-20T00:00:00.000Z", "ends_at": null, "is_paused": false, "created_by_staff_id": 1, "created_at": "2026-11-19T10:00:00.000Z", "updated_at": "2026-11-19T10:00:00.000Z", "status": "running", "orders": 14, "sales_cents": 51200 } ] }
```

#### GET /promotions/:id
- 200 promotion row (`is_paused: boolean`) + `products: { id, title }[]` + `categories: { id, name }[]`. **Sets ETag.** 404.

#### POST /promotions/preview
- Body: same as POST /promotions (validated and rule-checked identically).
- 200 `{ productCount: number|null, example: { title, priceCents, originalPriceCents, sentence } | null }`. For `order_amount` both are null. `example` uses the most expensive published product in scope.

```json
{ "productCount": 9, "example": { "title": "Wool coat", "priceCents": 9600, "originalPriceCents": 12000, "sentence": "Customers pay $96.00 instead of $120.00 on Wool coat" } }
```

#### POST /promotions
- Body (`PromotionBase`):
  - `name` string trimmed 1–120 (required)
  - `kind` `'percent'|'fixed'|'order_amount'` (required)
  - `value` int > 0 (required)
  - `minOrderCents` int>0 | null (optional; required for `order_amount`)
  - `target` `'products'|'categories'|'store'`, default `'store'`
  - `productIds` int[] max 1000, default `[]` (required non-empty for target products)
  - `categoryIds` int[] max 200, default `[]` (required non-empty for target categories)
  - `startsAt` date (required; ISO string or epoch ms — `z.coerce.date()`)
  - `endsAt` date | null (optional; must be after startsAt)
- 201: detail (as GET /:id). **Sets ETag.**
- Errors (422): `bad_value` (percent > 100), `bad_window`, `min_required`, `bad_target`, `targets_required`.

#### PATCH /promotions/:id
- **If-Match checked (412).** Sets ETag.
- Body: `patchOf(PromotionBase)` — all fields optional, no defaults; merged with current values then re-checked. Sending `productIds`/`categoryIds` replaces that list; target lists are re-saved on every PATCH.
- 200: detail. Errors: 404; 412; same 422 codes.

#### POST /promotions/:id/pause · /:id/resume · /:id/end
- No body. `pause`/`resume` toggle `is_paused`. `end` sets `ends_at` to now (or to starts_at + 1 ms for a scheduled one, so it never runs).
- 200: detail (`is_paused: boolean`; no ETag header).
- Errors: 404; 409 `already_ended` (end only).

No DELETE.

### 7.2 Promo codes — `/api/v1/admin/codes`

Permission: `requireArea('codes_loyalty')`.

Full code row (POST/PATCH responses):

```ts
{ id, code, kind: 'percent'|'fixed'|'free_delivery', value /* % or cents; 0 for free_delivery */,
  min_order_cents|null, applies_to: 'order'|'categories', starts_at|null, expires_at|null,
  max_uses|null, max_uses_per_phone|null, used_count, phone|null, customer_id|null,
  source: 'manual'|'loyalty'|'campaign'|'welcome', status: 'active'|'disabled'|'expired',
  loyalty_rule_id|null, campaign_id|null, source_order_id|null, sent_at|null,
  created_by_staff_id|null, created_at, updated_at }
```

(The code's category list is not returned by any route.)

#### GET /codes
- Query: `q` string trimmed max 40 (code LIKE, upper-cased); `status` `'active'|'disabled'|'expired'`; `source` `'manual'|'loyalty'|'campaign'|'welcome'`; `sent` `'true'` (sent_at set) | `'false'` (personal codes — phone set — not yet sent); `cursor` string max 200; `limit` int 1–**500**, default 50.
- Order: id desc.
- 200 `{ items, nextCursor }`, item `{ id, code, kind, value, min_order_cents, used_count, max_uses, expires_at, phone, source, status, sent_at, created_at, customer_name: string|null }`.

```json
{ "items": [ { "id": 310, "code": "THANKS-7KQ2MZ", "kind": "percent", "value": 10, "min_order_cents": null, "used_count": 0, "max_uses": 1, "expires_at": "2026-12-26T09:00:00.000Z", "phone": "+96170123456", "source": "loyalty", "status": "active", "sent_at": null, "created_at": "2026-11-26T09:00:00.000Z", "customer_name": "Lea Haddad" } ], "nextCursor": null }
```

#### POST /codes
- Body (`CodeBase` + `code`):
  - `code` string, optional, trimmed, upper-cased, `^[A-Z0-9-]{4,40}$` ("Use 4-40 letters, digits or dashes."); default `ADL-XXXXXX`
  - `kind` `'percent'|'fixed'|'free_delivery'` (required)
  - `value` int ≥ 0, default 0 (percent 1–100; fixed ≥ 1 cent; ignored for free_delivery)
  - `minOrderCents` int>0 | null (optional)
  - `appliesTo` `'order'|'categories'`, default `'order'`
  - `categoryIds` int[] max 100, default `[]` (required non-empty for categories)
  - `startsAt`, `expiresAt` date | null (optional; expiresAt must be after startsAt)
  - `maxUses`, `maxUsesPerPhone` int>0 | null (optional)
  - `phone` string trimmed max 30 | null (optional; makes it personal; normalized to E.164 with the store country code)
- 201: full code row. `source` is `manual`.
- Errors: 422 `bad_value`, `targets_required`, `bad_window`, `bad_phone`; 409 `code_taken`.

#### POST /codes/bulk
- Body: `CodeBase` fields (minus `phone`, which is ignored) + `prefix` string trimmed upper-cased `^[A-Z0-9]{2,12}$` (required) + `count` int 1–500 (required). Codes are `<PREFIX>-XXXXXX` (alphabet without look-alikes).
- 201 `{ codes: string[], csv: "code\nPFX-AAAAAA\n..." }` — `csv` is a ready-to-download string (header `code`).

```json
{ "codes": ["EID-7KQ2MZ", "EID-H3NPXA"], "csv": "code\nEID-7KQ2MZ\nEID-H3NPXA" }
```

#### PATCH /codes/:id
- Body (optional): `status` `'active'|'disabled'`; `expiresAt` date | null.
- 200: full code row. 404.

#### POST /codes/:id/send
- No body. Only personal codes (with phone). Builds the WhatsApp message from `templates.campaignCode` (source campaign) or `templates.loyaltyCode` (others), placeholders `{name}`, `{code}`, `{discount}` (`"10%"`, `"$5.00"`, or `"free delivery"`), `{expiry}` (`YYYY-MM-DD` UTC or `"no expiry"`).
- **Marks the code as sent (`sent_at = now`) when called**, before the user actually sends.
- 200 `{ url, message }` (wa.me link as in orders).
- Errors: 404; 422 `not_personal`.

#### POST /codes/:id/email
- No body. The same message as `/codes/:id/send`, emailed at once to the code's customer (by `customer_id`, or the customer with the code's phone) with the code large, a Shop now button and an unsubscribe link. Marks the code as sent.
- 200 `{ to, subject, message }`.
- Errors: 404; 422 `not_personal`, `code_inactive`, `no_email`, `email_opted_out` (customer stopped offers by email), `email_off`, `email_failed`.
- The codes list (`GET /codes`) rows also carry `customer_email` and `email_opt_out_at` (null when the code has no customer).

### 7.3 Loyalty rules and campaigns — `/api/v1/admin/loyalty`

Permission: `requireArea('codes_loyalty')`.

Loyalty rule row: `{ id, name, kind: 'next_order'|'milestone', order_number|null, reward_kind, reward_value, min_order_cents|null, valid_days, is_active, created_at, updated_at }`.
`next_order` rules fire on every delivered order; `milestone` fires when the customer's delivered count equals `order_number`. Codes are personal, single-use, prefix `THANKS-` / `VIP-`.

#### GET /loyalty/rules
- 200 `{ items }` with `is_active: boolean`, ordered by kind then order_number.

```json
{ "items": [ { "id": 1, "name": "Thank-you 10%", "kind": "next_order", "order_number": null, "reward_kind": "percent", "reward_value": 10, "min_order_cents": null, "valid_days": 30, "is_active": true, "created_at": "2026-10-01T10:00:00.000Z", "updated_at": "2026-10-01T10:00:00.000Z" } ] }
```

#### POST /loyalty/rules
- Body (`RuleBody`): `name` string trimmed 1–120 (required); `kind` `'next_order'|'milestone'` (required); `orderNumber` int 1–1000 | null (optional; required for milestone; stored null for next_order); `rewardKind` `'percent'|'fixed'|'free_delivery'` (required); `rewardValue` int ≥ 0 default 0; `minOrderCents` int>0 | null (optional); `validDays` int 1–365 default 30; `isActive` boolean default true.
- 201: rule row with **`is_active` as raw 0/1**.
- Errors: 422 `order_number_required`, `bad_value`.

#### PUT /loyalty/rules/:id
- Body: full `RuleBody` (**PUT replaces; omitted fields take their defaults**, e.g. omitting `isActive` re-activates).
- 200: rule row (`is_active` 0/1). 404; same 422 codes.

No DELETE (deactivate instead).

#### POST /loyalty/campaigns/preview
- Body: `{ filter: CampaignFilter }` **or** the filter object itself at top level.
  - `minDeliveredOrders` int 0–1000, default 0
  - `minSpentCents` int ≥ 0, default 0
  - `inactiveDays` int 1–3650 (optional) — last order older than N days
  - `areaId` int>0 (optional) — has an address in that delivery area
  - Blocked customers are always excluded.
- 200 `{ "customers": 132 }`.

#### GET /loyalty/campaigns
- 200 `{ items: Campaign[] }`, id desc. Campaign row: `{ id, name, filter_json: CampaignFilter (with defaults applied), reward_kind, reward_value, min_order_cents|null, valid_days, issued_count, created_by_staff_id|null, created_at, updated_at }`.

#### POST /loyalty/campaigns
- Body: `name` string trimmed 1–120 (required); `filter` CampaignFilter (required object; fields as above); `rewardKind` (required); `rewardValue` int ≥ 0 default 0; `minOrderCents` int>0 | null (optional); `validDays` int 1–365 default 30.
- **Synchronous**: issues one personal single-use `GIFT-XXXXXX` code per matching customer (batches of 500) before responding; can be slow for large segments. Codes then appear in `GET /codes?source=campaign&sent=false` to send via `/codes/:id/send`.
- 201: campaign row (with final `issued_count`).
- Errors: 422 `bad_value`.

```json
{ "id": 3, "name": "Win-back November", "filter_json": { "minDeliveredOrders": 1, "minSpentCents": 0, "inactiveDays": 60 }, "reward_kind": "percent", "reward_value": 15, "min_order_cents": null, "valid_days": 30, "issued_count": 41, "created_by_staff_id": 1, "created_at": "2026-11-26T09:00:00.000Z", "updated_at": "2026-11-26T09:00:00.000Z" }
```

#### Campaign customers on the WhatsApp list, by email
Customers land on a campaign's WhatsApp list when they had no email, had stopped offers by email, or the campaign ran without email (Gmail not connected, or email switched off). `GET /loyalty/campaigns/:id` recipients also carry `customer_email` and `email_opt_out_at` (the customer as they are now), and the campaign carries `whatsapp_emailable`: WhatsApp-list customers not sent yet who have an email now.

- `POST /loyalty/campaigns/:id/recipients/:rid/email` — emails that customer's code at once (the campaign email, with unsubscribe link); the recipient moves to the email list as sent. 200 `{ to, subject }`. Errors: 404; 422 `no_email`, `email_opted_out`, `email_off`, `email_failed`.
- `POST /loyalty/campaigns/:id/email-whatsapp-list` — moves every WhatsApp-list customer not sent yet who has an email (and did not stop offers) to the email list and sends to them in the background, like a new campaign. 202 `{ moved, campaign }`. Errors: 404; 409 `campaign_running`; 422 `email_off`, `nobody_to_email`.

---

## 8. Delivery areas — `/api/v1/admin/delivery-areas` (`modules/content.ts`)

Permission: `requireArea('delivery')`.

Area row: `{ id, name, fee_cents, is_active, sort_order, created_at, updated_at }`.

### GET /delivery-areas
- 200 `{ items }` with `is_active: boolean`, ordered by sort_order, name.

```json
{ "items": [ { "id": 2, "name": "Beirut", "fee_cents": 400, "is_active": true, "sort_order": 1, "created_at": "2026-10-01T10:00:00.000Z", "updated_at": "2026-10-01T10:00:00.000Z" } ] }
```

### POST /delivery-areas
- Body: `name` string trimmed 1–120 (required); `feeCents` int 0–1 000 000 (required); `isActive` boolean default true.
- 201: area row with **`is_active` raw 0/1**. Errors: 409 `name_taken`.

### PATCH /delivery-areas/:id
- Body: `patchOf(AreaBody)` — `name`, `feeCents`, `isActive` all optional.
- 200: area row (`is_active` 0/1). 404. (Duplicate name on rename is not mapped → 500.)

### PUT /delivery-areas/order
- Body: `ids` int[] 1–200.
- 204.

No DELETE (deactivate instead).

---

## 9. Content — root router (`modules/content.ts`, mounted at `/api/v1/admin/`)

### 9.1 Home slides — `/home-slides`

Permissions: GET `requireArea('content')` (view); writes `requirePermission('content','edit')`.

Slide row: `{ id, image_key, title, text|null, button_text|null, link_url|null, promotion_id|null, starts_at|null, ends_at|null, is_active, sort_order, created_at, updated_at }`.

#### GET /home-slides
- 200 `{ items }` ordered by sort_order; each row with `is_active: boolean` and `image: { small, medium, large }`.

```json
{ "items": [ { "id": 1, "image_key": "slides/lz3k9a-AbC123xYz0", "title": "Winter drop", "text": "New coats are in", "button_text": "Shop now", "link_url": "/c/coats", "promotion_id": null, "starts_at": null, "ends_at": null, "is_active": true, "sort_order": 1, "created_at": "2026-11-01T10:00:00.000Z", "updated_at": "2026-11-01T10:00:00.000Z",
  "image": { "small": "/media/slides/lz3k9a-AbC123xYz0-400.webp", "medium": "/media/slides/lz3k9a-AbC123xYz0-800.webp", "large": "/media/slides/lz3k9a-AbC123xYz0-1600.webp" } } ] }
```

#### POST /home-slides (multipart, image required)
- `multipart/form-data` fields:
  - `image` — file (**required**, single, ≤ 15 MB)
  - `title` text, trimmed 1–160 (required)
  - `text` text, max 400 (optional)
  - `buttonText` text, max 60 (optional)
  - `linkUrl` text, max 400 (optional)
  - `promotionId` text → coerced int>0 (optional)
  - `startsAt`, `endsAt` text → coerced date (optional; ISO)
  - `isActive` `"true"|"false"` (optional; default active)
  - Multipart cannot send `null`; **omit** a field rather than sending an empty string (empty `promotionId`/dates fail validation).
- 201: slide row with **`is_active` raw 0/1 and no `image` URLs** (re-fetch the list or build URLs from `image_key`).
- Errors: 422 `image_required`; 400 image errors; 400 `validation_failed`.

#### PATCH /home-slides/:id
- Either `multipart/form-data` (optionally with a new `image`, which replaces and deletes the old one) or plain JSON (no image change; JSON allows `null` to clear `text`, `buttonText`, `linkUrl`, `promotionId`, `startsAt`, `endsAt`; `isActive` may be boolean).
- Body: `patchOf(SlideBody)` — same fields, all optional.
- 200: slide row (`is_active` 0/1, no `image`). 404 ("Slide not found.").

#### DELETE /home-slides/:id
- 204. Deletes the image files too. 404.

#### PUT /home-slides/order
- Body: `ids` int[] 1–50. 204.

### 9.2 Info pages — `/pages`

Permissions: GET `requireArea('content')`; writes `requirePermission('content','edit')`.

Page row: `{ id, slug, title, body_markdown, created_at, updated_at }`.

#### GET /pages
- 200 `{ items: [{ id, slug, title, updated_at }] }` ordered by title.

#### GET /pages/:id
- 200 page row. 404 ("Page not found.").

```json
{ "id": 1, "slug": "delivery", "title": "Delivery", "body_markdown": "# Delivery\nWe deliver across Lebanon...", "created_at": "2026-10-01T10:00:00.000Z", "updated_at": "2026-11-02T10:00:00.000Z" }
```

#### POST /pages
- Body: `slug` `^[a-z0-9-]{2,80}$` (required); `title` string trimmed 1–160 (required); `bodyMarkdown` string max 200 000 (required).
- 201: page row. Errors: 409 `slug_taken`.

#### PATCH /pages/:id
- Body: `patchOf(PageBody)` — `slug`, `title`, `bodyMarkdown` optional.
- 200: page row. 404; 409 `slug_taken`.

#### DELETE /pages/:id
- 204. 404.

### 9.3 Settings — `/settings`

Permission: **owner** (GET and PATCH).

Settings object (`src/lib/settings.ts` `SettingsSchema`, with defaults):

| Key | Type / limits | Default |
|---|---|---|
| `store` | object (all fields required when sent) | see below |
| `store.name` | string 1–80 | `"Adlouni"` |
| `store.contactEmail` | string max 190 | `""` |
| `store.whatsappNumber` | string max 20 | `""` |
| `store.currency` | literal `"USD"` | `"USD"` |
| `store.timeZone` | string 1–60 (IANA) | `"Asia/Beirut"` |
| `store.defaultCountryCode` | string `^[1-9][0-9]{0,3}$` | `"961"` |
| `topBarText` | string max 160 | `"Cash on delivery on every order · No account needed"` |
| `lowStockThreshold` | int 0–1000 | `3` |
| `refusalLimit` | int 1–20 | `2` |
| `freeDeliveryThresholdCents` | int ≥ 0 or `null` (null = off) | `null` |
| `ownerNotifyEmail` | string max 190 | `""` |
| `templates` | object (all four required when sent) | see below |
| `templates.confirmOrder` | string max 1000; placeholders `{name} {order} {total} {address}` | `"Hello {name}, thank you for your order {order} ({total}). Please reply YES to confirm delivery to: {address}."` |
| `templates.shipped` | string max 1000; same placeholders | `"Hello {name}, your order {order} is on its way. Please have {total} ready in cash."` |
| `templates.loyaltyCode` | string max 1000; `{name} {code} {discount} {expiry}` | `"Thank you {name}! Here is {discount} off your next order with code {code}, valid until {expiry}."` |
| `templates.campaignCode` | string max 1000; same | `"Hello {name}, a gift for you: {discount} off with code {code}, valid until {expiry}."` |

#### GET /settings
- 200: the full settings object (every key present, defaults filled in).

```json
{ "store": { "name": "Adlouni", "contactEmail": "", "whatsappNumber": "", "currency": "USD", "timeZone": "Asia/Beirut", "defaultCountryCode": "961" },
  "topBarText": "Cash on delivery on every order · No account needed", "lowStockThreshold": 3, "refusalLimit": 2,
  "freeDeliveryThresholdCents": null, "ownerNotifyEmail": "",
  "templates": { "confirmOrder": "Hello {name}, ...", "shipped": "Hello {name}, ...", "loyaltyCode": "Thank you {name}! ...", "campaignCode": "Hello {name}, ..." } }
```

#### PATCH /settings
- Body: `patchOf(SettingsSchema)` — each **top-level** key optional; nested objects `store` and `templates` are **not** partial: if sent, send all their fields (read-modify-write from GET). No If-Match.
- 200: full settings object after save.

### 9.4 Activity log — `/activity` (`activityRouter`)

Permission: **owner**.

#### GET /activity
- Query: `entity` string max 40 (e.g. `order`, `product`, `staff`, `category`, `size_set`, `size`, `size_chart`, `promotion`, `promo_code`, `loyalty_rule`, `campaign`, `customer`, `delivery_area`, `home_slide`, `page`, `settings`); `entityId` int>0; `actor` int>0 (staff id); `from`, `to` dates (created_at ≥ from, < to); `cursor` string max 200; `limit` int 1–200 default 50.
- Order: id desc.
- 200 `{ items, nextCursor }`, item:

```ts
{ id, actor_type: 'staff'|'assistant'|'system'|'customer', actor_staff_id|null, actor_name: string|null,
  on_behalf_of_staff_id|null, entity: string, entity_id: number|null, action: string,
  before_json: any|null, after_json: any|null, request_id: string|null, created_at }
```

`action` examples: `create`, `update`, `reorder`, `login`, `password_reset`, `status_confirmed` (… `status_<to>`), `edit_items`, `edit_details`, `return`, `exchange`, `bulk_publish` (… `bulk_<action>`), `stock`, `add_photos`, `remove_photo`, `add_colour`, `remove_colour`, `set_sizes`, `duplicate`, `pause`, `resume`, `end`, `block`, `unblock`, `bulk_create`, `rename`, `add_size`, `delete`.

```json
{ "items": [ { "id": 9001, "actor_type": "staff", "actor_staff_id": 4, "actor_name": "Maya", "on_behalf_of_staff_id": null, "entity": "order", "entity_id": 1042, "action": "status_confirmed", "before_json": { "status": "new" }, "after_json": { "status": "confirmed", "issuedCodes": [] }, "request_id": "01JDX...", "created_at": "2026-11-26T09:05:00.000Z" } ], "nextCursor": null }
```

---

## 10. Reports — `/api/v1/admin/reports` (`modules/reports.ts`, `services/reports.ts`)

Permission: `requirePermission('reports','view')` (GET only).

### Common query (all report routes)

| Param | Type | Default |
|---|---|---|
| `from` | `YYYY-MM-DD` (store-local day, inclusive) | today − 6 days |
| `to` | `YYYY-MM-DD` (store-local day, **inclusive**) | today |
| `format` | `'json'|'csv'` | `json` |

Errors: 422 `bad_range` ("The end date must be on or after the start date." / "Choose a range of one year or less." — max 366 days).
Days after today are simply omitted from daily series. Sales counted exclude cancelled/refused orders and exchange orders; past days come from a nightly roll-up (last 35 days rebuilt nightly), today is live.

**CSV** (`format=csv`, not available on `/overview`): `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="<name>.csv"`; header row = keys of the first JSON row; only `rows` are exported (extra fields like `totals` are dropped); **empty result = empty body**. Fetch as blob and download.

**JSON**: `{ ...extra, rows: [...] }`.

### GET /reports/overview
- JSON only (`format` ignored).
- 200:

```ts
{ range: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' /* inclusive */ },
  salesCents: number, orders: number, averageOrderCents: number,
  waitingConfirmation: number,                                   // current count of status=new (not range-bound)
  salesByDay: { day: string, salesCents: number, orders: number }[],
  topProducts: { productId: number, title: string, qty: number, revenue: number /* cents */ }[],  // top 5 by revenue
  lowStock: { product_id, title, colour, size, available }[],     // published variants with available <= lowStockThreshold, lowest first, max 10
  loyalty: { issued: number, used: number } }                     // loyalty+campaign codes created in range
```

```json
{ "range": { "from": "2026-11-20", "to": "2026-11-26" }, "salesCents": 184000, "orders": 41, "averageOrderCents": 4488, "waitingConfirmation": 4,
  "salesByDay": [ { "day": "2026-11-20", "salesCents": 22000, "orders": 5 } ],
  "topProducts": [ { "productId": 41, "title": "Oversized hoodie", "qty": 12, "revenue": 48000 } ],
  "lowStock": [ { "product_id": 41, "title": "Oversized hoodie", "colour": "Black", "size": "XL", "available": 0 } ],
  "loyalty": { "issued": 30, "used": 6 } }
```

### GET /reports/:name

`name` ∈ `sales | by-category | by-product | sizes-colours | promotions | codes | refusals | returning-customers | loyalty` (anything else → 400 `validation_failed`). Row shapes:

| name | extra JSON keys | row keys |
|---|---|---|
| `sales` | `totals: { orders, delivered, cancelled, refused, returned, gross, savings, codes, delivery, net, newCustomers, returningCustomers, averageOrderCents }` (money in cents) | `day, orders_placed, orders_delivered, orders_cancelled, orders_refused, orders_returned, gross_cents, promo_savings_cents, code_discount_cents, delivery_fee_cents, net_cents, new_customers, returning_customers` |
| `by-category` | — | `category, qty, revenue` (cents), sorted by revenue desc |
| `by-product` | — | `productId, title, qty, revenue` |
| `sizes-colours` | — | `size, colour, qty, revenue` |
| `promotions` | — | `id, name, orders, units, sales_cents, discount_cents` |
| `codes` | — | `source, uses, discount_cents, sales_cents` (grouped by code source; non-voided redemptions in range) |
| `refusals` | `cancelledRate, refusedRate` (0–1 fractions of orders placed) | `day, placed, cancelled, refused` |
| `returning-customers` | — | `day, new, returning` |
| `loyalty` | — | `source ('loyalty'|'campaign'), issued, sent, used` |

Notes: `gross_cents` = goods before item promotions; `promo_savings_cents` = item-promotion + order-offer savings; `net_cents` = sum of order totals (includes delivery fees). Cancelled/refused/returned counts are by the day the order was closed; delivered by delivery day; the rest by placement day.

```json
{ "totals": { "orders": 41, "delivered": 30, "cancelled": 2, "refused": 1, "returned": 0, "gross": 190000, "savings": 9000, "codes": 1500, "delivery": 16400, "net": 184000, "newCustomers": 20, "returningCustomers": 15, "averageOrderCents": 4488 },
  "rows": [ { "day": "2026-11-20", "orders_placed": 5, "orders_delivered": 4, "orders_cancelled": 0, "orders_refused": 0, "orders_returned": 0, "gross_cents": 23000, "promo_savings_cents": 1000, "code_discount_cents": 0, "delivery_fee_cents": 2000, "net_cents": 22000, "new_customers": 3, "returning_customers": 2 } ] }
```

---

## 11. Route index

| # | Method | Path (under `/api/v1/admin`) | Permission | ETag out | If-Match |
|---|---|---|---|---|---|
| 1 | POST | /auth/login | none | | |
| 2 | POST | /auth/logout | none | | |
| 3 | GET | /auth/me | signed in | | |
| 4 | POST | /auth/forgot | none | | |
| 5 | POST | /auth/reset | none | | |
| 5a | POST | /auth/password | signed in | | |
| 6 | GET | /staff | owner | | |
| 7 | GET | /staff/:id | owner | yes | |
| 8 | POST | /staff | owner | | |
| 9 | PATCH | /staff/:id | owner | yes | 412 |
| 10 | GET | /categories | catalog view | | |
| 11 | POST | /categories | catalog edit | | |
| 12 | PATCH | /categories/:id | catalog edit | yes | 412 |
| 13 | PUT | /categories/order | catalog edit | | |
| 13a | DELETE | /categories/:id | catalog edit | | |
| 19a | DELETE | /size-sets/:id, /size-sets/:id/sizes/:sizeId | catalog edit | | |
| 22a | DELETE | /size-charts/:id | catalog edit | | |
| 14 | GET | /size-sets | catalog view | | |
| 15 | POST | /size-sets | catalog edit | | |
| 16 | POST | /size-sets/:id/sizes | catalog edit | | |
| 17 | PATCH | /size-sets/:id | catalog edit | | |
| 18 | PATCH | /size-sets/:id/sizes/:sizeId | catalog edit | | |
| 19 | PUT | /size-sets/:id/order | catalog edit | | |
| 20 | GET | /size-charts | catalog view | | |
| 21 | POST | /size-charts | catalog edit | | |
| 22 | PATCH | /size-charts/:id | catalog edit | | |
| 23 | GET | /products | products view | | |
| 24 | GET | /products/:id | products view | yes | |
| 25 | POST | /products | products edit | yes | |
| 26 | PATCH | /products/:id | products edit | yes | 412 |
| 27 | PUT | /products/:id/sizes | products edit | | |
| 28 | POST | /products/:id/colours | products edit | | |
| 29 | PATCH | /products/:id/colours/:colourId | products edit | | |
| 30 | DELETE | /products/:id/colours/:colourId | products edit | | |
| 31 | PUT | /products/:id/stock | products edit | | |
| 32 | POST | /products/:id/duplicate | products edit | | |
| 33 | POST | /products/bulk | products edit | | |
| 34 | POST | /products/:id/photos (multipart) | products edit | | |
| 35 | PUT | /products/:id/photos/order | products edit | | |
| 36 | PATCH | /products/:id/photos/:photoId | products edit | | |
| 37 | DELETE | /products/:id/photos/:photoId | products edit | | |
| 38 | GET | /orders/count | orders view | | |
| 39 | GET | /orders/counts | orders view | | |
| 40 | GET | /orders | orders view | | |
| 41 | GET | /orders/:id | orders view | yes | |
| 42 | POST | /orders/:id/status | orders edit | yes | 409/412 |
| 43 | POST | /orders/bulk-status | orders edit | | |
| 44 | PATCH | /orders/:id | orders edit | yes | 409/412 |
| 45 | POST | /orders/:id/returns | orders edit | | |
| 46 | GET | /orders/slips/print | orders view | | |
| 47 | GET | /orders/:id/whatsapp | orders view | | |
| 48 | GET | /customers | customers view | | |
| 49 | GET | /customers/:id | customers view | yes | |
| 50 | POST | /customers/:id/block | customers edit | | |
| 51 | POST | /customers/:id/unblock | customers edit | | |
| 52 | GET | /promotions | promotions view | | |
| 53 | GET | /promotions/:id | promotions view | yes | |
| 54 | POST | /promotions/preview | promotions edit | | |
| 55 | POST | /promotions | promotions edit | yes | |
| 56 | PATCH | /promotions/:id | promotions edit | yes | 412 |
| 57 | POST | /promotions/:id/pause | promotions edit | | |
| 58 | POST | /promotions/:id/resume | promotions edit | | |
| 59 | POST | /promotions/:id/end | promotions edit | | |
| 60 | GET | /codes | codes_loyalty view | | |
| 61 | POST | /codes | codes_loyalty edit | | |
| 62 | POST | /codes/bulk | codes_loyalty edit | | |
| 63 | PATCH | /codes/:id | codes_loyalty edit | | |
| 64 | POST | /codes/:id/send | codes_loyalty edit | | |
| 65 | GET | /loyalty/rules | codes_loyalty view | | |
| 66 | POST | /loyalty/rules | codes_loyalty edit | | |
| 67 | PUT | /loyalty/rules/:id | codes_loyalty edit | | |
| 68 | POST | /loyalty/campaigns/preview | codes_loyalty edit | | |
| 69 | GET | /loyalty/campaigns | codes_loyalty view | | |
| 70 | POST | /loyalty/campaigns | codes_loyalty edit | | |
| 71 | GET | /delivery-areas | delivery view | | |
| 72 | POST | /delivery-areas | delivery edit | | |
| 73 | PATCH | /delivery-areas/:id | delivery edit | | |
| 74 | PUT | /delivery-areas/order | delivery edit | | |
| 75 | GET | /home-slides | content view | | |
| 76 | POST | /home-slides (multipart) | content edit | | |
| 77 | PATCH | /home-slides/:id (multipart or JSON) | content edit | | |
| 78 | DELETE | /home-slides/:id | content edit | | |
| 79 | PUT | /home-slides/order | content edit | | |
| 80 | GET | /pages | content view | | |
| 81 | GET | /pages/:id | content view | | |
| 82 | POST | /pages | content edit | | |
| 83 | PATCH | /pages/:id | content edit | | |
| 84 | DELETE | /pages/:id | content edit | | |
| 85 | GET | /settings | owner | | |
| 86 | PATCH | /settings | owner | | |
| 87 | GET | /activity | owner | | |
| 88 | GET | /reports/overview | reports view | | |
| 89 | GET | /reports/:name (9 reports) | reports view | | |
| 90 | POST | /orders/:id/email | orders edit | | |
| 91 | POST | /customers/:id/email | customers edit | | |
| 92 | POST | /codes/:id/email | codes_loyalty edit | | |
| 93 | POST | /loyalty/campaigns/:id/recipients/:rid/email | codes_loyalty edit | | |
| 94 | POST | /loyalty/campaigns/:id/email-whatsapp-list | codes_loyalty edit | | 409 |

Note: "preview" endpoints (`/promotions/preview`, `/loyalty/campaigns/preview`) are POST and therefore need **edit** permission under `requireArea`.

## 12. Known quirks to code around

1. Raw 0/1 booleans: `POST/PATCH /categories` (`is_visible`), `POST/PATCH /delivery-areas` (`is_active`), `POST/PUT /loyalty/rules` (`is_active`), `POST/PATCH /home-slides` (`is_active`, and no `image` URLs). The matching GET lists return real booleans.
2. Orders signal a stale If-Match with **409** `stale_record` (well-formed but outdated) while other routes use **412**.
3. Unmapped errors that surface as 500: duplicate name on `PATCH /size-sets/:id` and `PATCH /delivery-areas/:id`; nonexistent `categoryId`/`sizeSetId` on `POST /products`; multer limit errors other than file size (e.g. > 10 photo files, unexpected field name).
4. `POST /auth/forgot` rate-limit 429 is plain text, not the JSON error shape.
5. `POST /codes/:id/send` marks a code as sent as soon as the link is requested.
6. `GET /orders/:id` includes `tracking_token` and `idempotency_key` (internal; don't display).
7. There is no category image upload; `imageKey` must be an existing storage key.
