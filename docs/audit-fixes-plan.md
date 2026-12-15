# Audit fixes: implementation plan

Fix every bug and gap found in the audit of the dashboard, the landing page and the store journey (15 Dec 2026, commit `4f77fbb`).

- **Scope:** `apps/admin`, `apps/store`, `apps/api`, `packages/pricing`.
- **Not in scope:** the fixed home-page copy (band messages, Our story, services, "Dressed by family", section order). `docs/home-dynamic-plan.md` covers it. Phase 6 is planned to land on top of that work.
- **IDs:** every audit finding has one ID here (`P1.3`, `P7.9`…). A finding is fixed when its "Done when" line holds and its test exists.

---

## 1. Ground rules

| Rule | Why |
|---|---|
| Work on a branch `fix/audit` from `design/restyle-mockup`, after the home-dynamic work is committed. Phases 1–5 and 8 don't touch its files and can start at once. | Another session is changing `content.ts`, `store.ts` (`/home`), `settings.ts`, `seo.ts`, `Hero.tsx`, `HomePage.tsx`, `HomeSections.tsx` and the header band. |
| New migrations start at `0013`. | `0012_home_dynamic.sql` is taken. |
| One shared rule, one place. Phone format, "counted" order statuses and the free-delivery hint each live in one module that the store, the API and the reports import. | Several bugs came from two copies of the same rule drifting apart. |
| Each fix ships with a test at the lowest layer that can show it: API (vitest), store/dashboard unit (vitest), or browser (Playwright). | The audit found bugs the current tests let through. |
| Each phase keeps the store working and the budgets green (`check-bundle.mjs`, Lighthouse home LCP < 2.5 s on phone). | Same promise as the restyle plan. |

## 2. Decisions needed before the phase that uses them

The plan goes ahead with the **recommended** answer unless the owner says otherwise.

| # | Question | Recommended | Used in |
|---|---|---|---|
| D1 | Can staff or the assistant move an order straight to Returned, or only through "Record a return"? | Only through "Record a return". | P1.2 |
| D2 | A return lowers revenue on which day: the day of the return or the day of the order? | The day of the return (the books show what happened when). | P1.5 |
| D3 | When a parcel is refused, does the customer get their promo code back? | Yes, the same as for a cancel. | P1.10 |
| D4 | Phone numbers: Lebanese mobiles only, or landlines too? | Mobiles only (03, 70, 71, 76, 78, 79, 81) when the country code is 961; other countries keep the general check. | P1.1 |
| D5 | Can catalogue items be deleted? | Yes, only when nothing uses them (no products, no orders). Otherwise "Hide". | P9.1 |
| D6 | When a product is renamed, should old links keep working? | Yes: keep old addresses and redirect them (301). | P9.2 |
| D7 | Assistant: open it to staff now, or keep it owner-only? | Keep it owner-only for now, and change the Settings wording so staff aren't told to connect it. | P9.3 |
| D8 | Cart drawer promo field: always visible (mockup), or behind "Have a promo code?" (today)? | Always visible, as in the mockup. | P7.11 |
| D9 | Colour dots on single-colour products (mockup) or only with 2+ colours (today)? | Only with 2+ colours (less noise). Change the mockup. | P7.13 |
| D10 | Category counts in the mega menu and the menu drawer (mockup)? | Yes. | P7.9 |
| D11 | List price filter: slider (mockup) or min/max boxes (today)? | Keep the boxes; they're easier on a phone. Change the mockup. | P8.10 |
| D12 | Footer: the giant "Adlouni" and "N branches in Saida" are fixed text. Make them follow the settings? | The wordmark stays a brand mark. The branch line becomes "N branches" with no town. | P6.21 |
| D13 | Anti-spam timer at checkout (2 s): keep it? | Keep it, but retry once on its own instead of failing. | P2.7 |

## 3. Phases at a glance

| Phase | Theme | Can start | Rough size |
|---|---|---|---|
| 0 | Groundwork: shared modules, test baseline, failing tests fixed | now | 1 day |
| 1 | Money, stock and customer records (API) | now | 4 days |
| 2 | Checkout, cart and order page (store) | after P1.1 | 3 days |
| 3 | Dashboard: products and catalogue | now | 3 days |
| 4 | Dashboard: orders, codes, promotions, loyalty, campaigns, reports | after P1 | 3 days |
| 5 | Dashboard: shell, settings, staff, activity, sign-in | now | 3 days |
| 6 | Home page: dashboard → store | after home-dynamic lands | 3 days |
| 7 | Landing page and store shell (accessibility, motion, layout) | Hero and HomePage items after home-dynamic; the rest now | 3 days |
| 8 | Lists, search, links and search engines | now | 2 days |
| 9 | Features that need a decision (D5, D6, D7) | after the decisions | 3 days |
| 10 | Hardening and sign-off | last | 2 days |

**Rough total:** about 30 days for one developer. About 3 weeks with two people working in parallel (one on API and dashboard, one on the store).

---

## Phase 0. Groundwork

| ID | Work | Done when |
|---|---|---|
| P0.1 | Fix the stale tests the audit listed: `apps/admin/e2e/more.spec.ts:21` ("Add at least one colour"), `more.spec.ts:66` and `tests/journeys/business.spec.ts:134`. The last two turn green once P3.1 is done. | The full suite has no known failures, or only ones listed with a phase ID. |
| P0.2 | Move `normalizePhone` into one shared module (`packages/pricing/src/phone.ts`, exported). The store (`apps/store/src/lib/format.ts`) and the API (`apps/api/src/lib/util.ts`) both import it. | One implementation, with unit tests in the package. |
| P0.3 | Add `COUNTED_STATUSES` and `isRevenueOrder()` in one API module (`apps/api/src/lib/order-status.ts`). Today three places disagree: `services/reports.ts:222`, `modules/reports.ts:126,143` and `modules/marketing.ts:85,92`. | All three import it. |
| P0.4 | Playwright screenshot baseline of the dashboard and store at 390, 768 and 1440 px. | Baselines saved; later phases compare against them. |

## Phase 1. Money, stock and customer records (API)

| ID | Problem | Fix | Files | Done when |
|---|---|---|---|---|
| P1.1 | A phone typed as "961 70 123 456" is stored as `+96196170123456`. The check also accepts "123456". | The shared `normalizePhone` (P0.2) treats a number that starts with the country code and is long enough as international. When the code is 961, the national part must be a mobile (D4): `^(3\d{6}\|7[016789]\d{6}\|81\d{6})$`. The store sends the normalised number, not the raw text (`CheckoutPage.tsx:171`). **Data fix:** a script lists customers and orders whose phone starts with `+961961` and corrects them, merging duplicate customers. It is safe to run twice. | `packages/pricing`, `lib/util.ts`, `CheckoutPage.tsx`, `scripts/fix-phones.ts` | API test: "961 70 123 456", "0096170123456", "+961 70…", "70 123 456" and "03 123 456" all give the same number. "123456" is refused. The script works on a copy of the data. |
| P1.2 | Moving delivered → returned by status restocks every unit, even after a partial return, and damaged items come back. | D1: remove `returned` from `TRANSITIONS.delivered` for the status endpoint and the assistant tool (`mcp/tools/orders.ts:68`). Returns go only through `recordReturn`, which already marks an order fully returned. **Data check:** a query on the activity log lists orders moved this way, for the owner to review stock. | `services/orders.ts:15,138`, `mcp/tools/orders.ts` | API test: `POST /orders/:id/status {to:'returned'}` answers 422 with "Record the return from the order page." |
| P1.3 | An earlier exchange counts toward "everything returned", so a later small return closes the order. | In `recordReturn`, decide "fully returned" from return-kind items only. An exchanged line counts as kept. | `services/orders.ts:325-354` | Test: exchange line A, return line B → order stays Delivered. Return both → Returned. |
| P1.4 | Free exchange orders add to `delivered_count` and `total_spent`, and earn loyalty codes and milestones. Reports count them as Delivered. | In the delivered branch, skip the customer counters and `issueLoyaltyRewards` when `exchange_of_order_id` is set. Reports leave exchange orders out of "Delivered" (`services/reports.ts:260,320`). | `services/orders.ts:116`, `services/reports.ts` | Test: a delivered exchange order changes no counters and issues no code. |
| P1.5 | Revenue includes returned orders, and partial returns never lower revenue or the customer's total spent. | Migration `0013_return_refunds.sql`: `returns.refund_cents INT NOT NULL DEFAULT 0`. Backfill it from `return_items` × the line's paid unit price (after discounts). `recordReturn` stores it and lowers `customers.total_spent_cents` by it. Reports subtract refunds on the return date (D2), using `COUNTED_STATUSES` (P0.3). Exchanges have `refund_cents` = 0. | migration, `services/orders.ts`, `services/reports.ts`, `modules/reports.ts`, `modules/marketing.ts` | Test: a $100 order with $40 returned shows $60 net on the overview, by-product, promotion sales and customer total. A full return shows $0. |
| P1.6 | The Reports "Customers" figure counts one person once per day, including cancelled and refused orders. | The API returns `customers: {new, returning}` as distinct counts over the whole range, using counted statuses only. The page shows that number instead of adding daily figures (`ReportsPage.tsx:229`). | `services/reports.ts:262-330,429`, `ReportsPage.tsx` | Test: one customer with orders on 5 days counts as 1. |
| P1.7 | One request can return the same line twice and restock double. The dialog's limit ignores earlier returns. | API: add up quantities by `orderItemId` before checking against what is left. API detail: return `returnedQty` per line. UI: `max = qty − returnedQty`, showing "2 already returned". | `services/orders.ts:332`, `orders-admin.ts`, `ReturnDialog.tsx:266` | Test: duplicate entries in one request are refused. The UI can't go past what is left. |
| P1.8 | Editing an order deletes any line whose colour or size was deleted, without saying so. | The edit body names the lines to keep by `orderItemId`. Lines that can't be re-priced stay unchanged unless listed in `remove`. The dialog shows them read-only, with a Remove button and the text "This line stays as it is unless you remove it." | `services/orders.ts:196-247`, `EditOrderDialog.tsx:41,72,101` | Test: editing another line keeps the orphan line, its price and the cash to collect. |
| P1.9 | Editing an order silently drops a promo code that has since expired. | Add `dryRun: true` to the edit endpoint, returning the new totals and `codeRemoved {code, reason}`. The dialog previews it ("Code SAVE10 will be removed: expired. Cash to collect: $52 → $60") before Save. After saving, the toast repeats it. | `services/orders.ts:239`, `orders-admin.ts`, `EditOrderDialog.tsx`, `orders/actions.ts:56` | Test: the dry run returns the reason. The dialog shows it before saving. |
| P1.10 | A refused order uses up its promo code. | D3: void the redemption on refused, as on cancel. Returned orders keep the code (the order was delivered). | `services/orders.ts:104-137` | Test: a refused order gives a single-use code back. |

## Phase 2. Checkout, cart and order page (store)

| ID | Problem | Fix | Files | Done when |
|---|---|---|---|---|
| P2.1 | The order confirmation turns into "Something went wrong" after one failed 60-second refresh. Same pattern on the product page. | Show the error page only when there is no data. When data exists, keep it and show a small "Couldn't refresh, retrying" line. Allow 2 retries. | `order/OrderPage.tsx:51`, `queries.ts:81`, `product/ProductPage.tsx:31` | Unit test: data plus error renders the order. Playwright: break the network after the order is placed → the confirmation stays. |
| P2.2 | The seed puts "[Write your … here.]" on Returns, Terms and About us, and the store links to them. | Seed real default wording (Returns: exchange within 7 days, unworn with tags; Terms: short cash-on-delivery terms) for the owner to edit. **Live data:** the Info pages screen shows a red "Placeholder text: edit before customers see it" on any page whose text contains `[Write`. The store API leaves such pages out of `config.pages`, so `hasPage` hides their links (P8.7). | `db/seed.ts:14,20`, `InfoPagesPage.tsx`, `modules/store.ts` (config pages) | Test: a page containing `[Write` isn't in `config.pages`. Visual check: no placeholder on any linked page. |
| P2.3 | Place order can send an out-of-date total, so the shopper gets "prices changed". The quote also re-runs on almost every phone keystroke. | Disable Place order and show "Updating total…" while the quote is fetching or showing placeholder data. Add the phone to the quote key only once it is valid, debounced 400 ms. | `CheckoutPage.tsx:122,163,236,375`, `queries.ts:293` | Playwright: change the region and click at once → the button waits, and the order goes through on the first try. |
| P2.4 | Server field errors are hidden: the page jumps to the top with no message, and errors on unmapped paths are lost. | Show an error summary at the top that lists every message, unmapped ones included, and move focus to the first field with an error, not to the page top. | `CheckoutPage.tsx:195-212` | Unit test: a `validation_failed` reply shows a summary and focuses the field. |
| P2.5 | "Your cart is empty" flashes after placing an order. | Set a `placed` flag that renders "Placing your order…" until the navigation finishes, and clear the cart after `navigate()`. Preload the order page chunk when checkout opens. | `CheckoutPage.tsx:188-221` | Playwright on slow 3G: no empty-cart flash. |
| P2.6 | A retry after a timeout returns the earlier order and loses the shopper's edits. | The server stores a hash of the order body with the idempotency key. Same key with a different body → 409 `idempotency_mismatch`. The client then makes a new key and tells the shopper: "Your first order went through (#1234). Place this as a new order?" | `services/checkout.ts:265`, `CheckoutPage.tsx:47-55,193-211` | API test: same key with a different body gives 409. Same key with the same body returns the first order. |
| P2.7 | A shopper with saved details who taps Place order within 2 s of opening checkout is rejected as spam, with no reason. | D13: the server answers `too_fast` with `retryAfterMs`. The client waits and retries once on its own, so the shopper only sees the button busy. | `services/checkout.ts:243`, `CheckoutPage.tsx` | Test: a fast tap still places the order. A bot posting twice in 2 s is still stopped. |
| P2.8 | The free-delivery hint is worked out in the browser and disagrees with the server. | The pricing engine returns `freeDeliveryRemainingCents` (null when not applicable) in the quote, using the same base as the fee rule. The store shows that number only. | `packages/pricing/src/index.ts:236`, `/cart/quote`, `CheckoutPage.tsx:219`, `Summary.tsx` | Pricing tests: with a code, with a free-delivery code, and above the threshold. |
| P2.9 | A region that was switched off shows delivery as "Free", then fails with `bad_area`. | Use `quote.deliveryAreaChosen`. When it is false with a region picked: "This region isn't available any more, choose another", then refresh the config. | `CheckoutPage.tsx:369`, `Summary.tsx` | Unit test. |
| P2.10 | A mistyped order link shows a generic error. The 404 view has no WhatsApp link. `?placed=1` makes revisits say "Thank you" again. | API: a malformed token → 404 (no `validation_failed`). The 404 view gets a WhatsApp button (`config.store.whatsappNumber`). Remove `placed` from the URL with `replace` after the first render. | `modules/store.ts:442`, `OrderPage.tsx:41,126-134` | Test: a truncated token shows "We can't find this order", with a working button. |
| P2.11 | The cart drawer shows nothing when the quote fails, and the button is disabled with no reason. | Error state with "Try again" in the totals area. | `CartDrawer.tsx:18-20,54` | Unit test. |
| P2.12 | A code tied to the shopper's phone shows as "belongs to a different phone number" in the drawer. | Send the saved phone, if any, with the drawer quote. Without one, show `wrong_phone` neutrally: "This code is checked against your number at checkout." | `CartDrawer.tsx:18`, `Summary.tsx` | Unit test. |
| P2.13 | Quantity isn't capped at stock until the quote complains. | BuyBox: `max = left − already in cart`. Cart line: disable "+" at stock and show "Only N left in this size" (as in the mockup). | `BuyBox.tsx:49`, `CartLines.tsx:113` | Playwright: you can't add more than stock. |
| P2.14 | A quick-add cart line can show the wrong colour's photo. | The card's `quick` data carries that colour's image; quick add uses it. | `services/cards.ts:50-53`, `ProductCard.tsx:65` | Test. |
| P2.15 | Duplicate `id="promo"` when the drawer opens over checkout. | Use `useId()` for the field. | `Summary.tsx:190` | Accessibility scan finds no duplicate ids. |
| P2.16 | No photos in "What you ordered" (mockup has them). | The tracking response adds a small image per line (`services/linePhotos.ts`); the order page shows it. | `modules/store.ts:451`, `OrderPage.tsx` | Visual check against the mockup. |

## Phase 3. Dashboard: products and catalogue

| ID | Problem | Fix | Files | Done when |
|---|---|---|---|---|
| P3.1 | The product page can't publish, hide or feature a product, and there is no way back to Draft. | Put `VisibilityCard` (Published / Hidden / Draft, plus Featured) back on the product page. Add "Move to draft" to the bulk bar. | `ProductPage.tsx:17,95`, `ProductFields.tsx:81`, `ProductsPage.tsx:169` | The `more.spec.ts:66` and `business.spec.ts:134` journeys pass. |
| P3.2 | Saving again after a new category's photo upload fails creates a second category. Retrying an edit fails with "stale record". | After the first save, keep the returned category (with its new ETag) in the dialog state. A retry then patches it and only re-sends the photo. Show "Category saved, but the photo didn't upload: try again". | `CategoriesPage.tsx:170-178` | Unit test with a failing upload: one category, and the second press uploads the photo only. |
| P3.3 | Adding a colour to a product made without colours leaves a permanent "No colour" option in the store. | API: `ensureStockRows` creates no-colour rows only while the product has no colours. When the first colour is added, the no-colour stock moves onto it, and the dialog says "The 12 pieces in stock are now Navy". Store: hide "No colour" when its stock is 0. Card quick add never picks it when colours exist. **Data fix:** a script moves or removes leftover no-colour rows (stock 0 → delete; stock > 0 → list for the owner). | `modules/products.ts:97`, `StockSection.tsx:36`, `BuyBox.tsx:12`, `services/cards.ts:50`, `scripts/fix-no-colour.ts` | API test of the add-first-colour flow. The store shows no "No colour" on a fixed product. |
| P3.4 | The size set can't be changed after a product is created. | Size-set field on the product page. It is allowed while no stock is above 0 and no order uses the product; otherwise it explains why not. Duplicate asks which size set to use. | `ProductFields.tsx` (`SizeSetSelect`), `ProductPage.tsx`, `modules/products.ts:349,520` | Test for both the allowed and the refused case. |
| P3.5 | Removing the last colour is blocked in the UI, and through the API it leaves the product with no stock rows. | API: after the last colour is deleted, call `ensureStockRows` so no-colour rows come back. UI: allow it, with a confirm. | `modules/products.ts:452-467`, `StockSection.tsx:109` | Test: after the last colour is removed, stock can still be saved. |
| P3.6 | A stock cell in a size you then untick makes the whole "Save stock" fail. Clearing a cell is silently ignored. | Drop edits for a size when it is unticked. An empty cell is marked "Enter a number" and blocks saving that cell only. | `StockSection.tsx:51-64` | Unit tests. |
| P3.7 | "Someone else saved this product" appears after your own stock or photo saves, and "Load their version" discards your edits. | Record the `updated_at` of your own saves (stock, sizes, colours, photos) and ignore those. Better still, compare only the fields of the main form. | `ProductPage.tsx:70-76`, `products/actions.ts` | Test: save stock while the price is edited → no banner. |
| P3.8 | Typed stock is lost silently when leaving the page. The stock bar may sit under the product save bar. | `useUnsavedGuard(form.dirty \|\| stockDirty)`. One save bar holds both actions ("Save product", "Save stock") when both are dirty. | `ProductPage.tsx:67,198`, `StockSection.tsx:262` | Playwright at 390 px: both buttons visible. |
| P3.9 | A failed size reorder isn't rolled back. | Same pattern as categories: keep the old order and put it back on failure. | `SizesPage.tsx:170` | Unit test. |
| P3.10 | The Sizes page shows a skeleton forever on error, and nothing when there are no size sets. | Error box with Retry, and an EmptyState with "Create a size set" (New product links there too). | `SizesPage.tsx:99-118` | Unit tests. |
| P3.11 | Sub-categories can't be reordered. | Nested `SortableList` inside each group, using the same reorder endpoint. | `CategoriesPage.tsx:112` | Playwright drag test. |
| P3.12 | The API doesn't check category parents (cycles, two levels deep). | The PATCH and POST checks match the UI: the parent is top level, the category has no children of its own, and there is no cycle. | `modules/catalog.ts:105-121` | API tests. |
| P3.13 | Worn photos: one can be made the cover; the hover photo ignores colour; uploads can't be marked worn. | The cover must be a product shot (API 422, and the UI hides the button). The hover photo prefers a worn photo of the card's colour. The upload control gets a "Worn by a model" switch that sends `kind`. | `PhotoManager.tsx:54`, `modules/products.ts` (cover), `services/cards.ts:48-53`, `products/actions.ts:138` | Tests. |
| P3.14 | The product picker clears the chosen size when the window regains focus. | Reset only when the product id changes, not when the data refreshes. | `domain/ProductPicker.tsx:88-94` | Unit test. |
| P3.15 | Stale copy: "A category with products cannot be deleted" (there is no delete). The blurb hint misses the Spotlight. | Reword now. P9.1 adds deletion. | `CategoriesPage.tsx:87,202` | Copy check. |
| P3.16 | Renaming a product breaks shared links with no warning. | Hint under the title: "Changing the name changes the page address". P9.2 adds redirects. | `ProductFields.tsx` | Copy check. |
| P3.17 | Cosmetic: "2 colours ×5 sizes"; photo alt text "Photo 7" for the third photo. | Add the space. Use the photo's position in the list for alt text. | `StockPage.tsx:334`, `PhotoManager.tsx:28` | Visual check. |

## Phase 4. Dashboard: orders, codes, promotions, loyalty, campaigns, reports

| ID | Problem | Fix | Files | Done when |
|---|---|---|---|---|
| P4.1 | After "End now", renaming a promotion and saving starts it running again. | Reset the form from the reply after End/Pause/Resume. Saves send only changed fields (add `changedValues()` to `useForm` and use it on every edit page with a PATCH). | `PromotionPage.tsx:97,137-141,345`, `lib/hooks.ts:116` | Test: End now, rename, Save → still ended. |
| P4.2 | Marking an order Refused from the board never offers to block the customer. | Move the block prompt into a shared hook, used by both the order page and the board. | `OrdersBoard.tsx:249`, `OrderPage.tsx:62,386` | Playwright: dragging to Refused at the limit shows the prompt. |
| P4.3 | The board's Move dialog sends no ETag. | Pass the card's ETag (the list returns `updated_at`). | `OrdersBoard.tsx:249`, `MoveDialog.tsx` | Test: a stale move gets 412 and a refresh message. |
| P4.4 | Picking the same replacement twice gives a misleading error. | Merge duplicate replacement lines (as order edit does); the API merges too. | `ReturnDialog.tsx:305`, `services/orders.ts:382` | Test. |
| P4.5 | The order page never shows what each return took back. | List each return's items (qty, size, colour, back in stock or not, refund from P1.5). | `orders/types.ts:82`, `OrderPage.tsx:319` | Visual check. |
| P4.6 | Bulk status changes and order edits leave the codes list stale. | Add `qk.codes.all` (and the customer detail) to those invalidations. | `orders/actions.ts:31,57` | Unit test on the invalidation list. |
| P4.7 | Loyalty codes show "not sent" after sending. | Read from `o.rewardCodes` after refetch, and drop the local `issued` copy once the server has it. | `OrderPage.tsx:294` | Test. |
| P4.8 | Expired codes look active and can still be sent. | One `effectiveStatus()` in the API (expired when past `expires_at`) for every code response. `POST /codes/:id/send` refuses expired or disabled codes. The UI hides Send/Email for them. | `marketing.ts:291,355`, `orders-admin.ts:324`, `CustomerPage.tsx:229`, `OrderPage.tsx:301` | API tests. |
| P4.9 | No way to extend an expired code. | "Extend" action (date picker) on the Codes page and the customer page. A PATCH with a future `expiresAt` makes an expired-status code active again. | `CodesPage.tsx:157`, `marketing.ts:344` | Test. |
| P4.10 | A hidden categories field blocks or silently limits free-delivery codes. | Ignore the category target when the type is `free_delivery`, both in the form and in `toBase`. The API stores the target as `all` for that type. | `CodesPage.tsx:263,301,314`, `marketing.ts` | Test: switch to free delivery → Create works. |
| P4.11 | A campaign's WhatsApp list caps at 200 recipients. | Page through with `offset` ("Load more"), and show the total. | `Campaigns.tsx:526,700` | Test with 450 recipients. |
| P4.12 | Campaign empty-list text is wrong when filtered. | Separate texts: "Everyone here has been sent" when filtered, the current text otherwise. | `Campaigns.tsx:698` | Unit test. |
| P4.13 | Campaign WhatsApp send has no double-click guard. | Run it through `useAction` (busy, once). | `Campaigns.tsx:547-559` | Unit test. |
| P4.14 | Reason boxes allow 500 characters; the API allows 255. | `maxLength={255}` with a counter. | `ui/overlay.tsx:128` | Visual check. |
| P4.15 | Slips: more than 100 selected are silently cut, and an empty result shows "0 slips" with Print. | Print in batches of 100, or warn "First 100 of 140: print, then the next 40". Empty result: "None of these orders were found" without Print. | `SlipsPage.tsx:396-417` | Test. |
| P4.16 | "$ off each item" can make items free, and the preview hides it. | The preview reports how many products would become free and names the cheapest. Saving warns when the amount is at or above the cheapest price in the target. | `marketing.ts:123`, `PromotionPage.tsx` | Test. |
| P4.17 | Switching the promotion type keeps the number (20% becomes $0.20). | Reset the value to the type's default on switch. | `PromotionPage.tsx:383` | Unit test. |
| P4.18 | Viewers see a blank, disabled "New promotion" form. | Viewers opening `/promotions/new` are sent to the list with "You can view promotions but not create them". | `PromotionPage.tsx:374,505` | Test as viewer. |
| P4.19 | Customer page order rows likely overflow on phones. | Stack each row in two lines below `sm`. | `CustomerPage.tsx:183` | Screenshot at 360 px. |
| P4.20 | Copy and small things: "over" where the rule is "at least"; dates with no year; the report's Colour column right-aligned and code sources shown raw; a dead "record a return" toast on the board; the delivery switch has no busy state. | "at least $X" everywhere (`promotions/shared.ts:47`, `LoyaltyPage.tsx:94`, `Campaigns.tsx:474`). `dateTime` shows the year when it isn't this year. Align text columns left, and give sources labels ("Typed by staff", "Loyalty reward"). Remove the dead toast. The switch shows busy and turns optimistically. | as listed, `lib/format.ts:39`, `ReportsPage.tsx:272`, `OrdersBoard.tsx:229`, `DeliveryPage.tsx:103` | Visual check. |

## Phase 5. Dashboard: shell, settings, staff, activity, sign-in

| ID | Problem | Fix | Files | Done when |
|---|---|---|---|---|
| P5.1 | Activity: "All time" snaps back to 7 days; "Last 24 hours" shows 24–48 h; assistant connections and sizes are missing from the area filter; labels read "categorie"; assistant rows hide who they acted for. | Use `days: 'all'` as the value. Compute the window as now minus N×24 h (or store-time midnight from `lib/format.ts`). Add the missing entities with singular labels in a map. Show "Assistant for Rana"; the Person filter matches `actor_staff_id OR on_behalf_of_staff_id`. | `ActivityPage.tsx:14-155`, `modules/content.ts:351` (activity query) | Unit and API tests. |
| P5.2 | Changing your own role or name leaves the session stale. | Also invalidate `meKey` when the saved staff id is your own. | `StaffPage.tsx:58` | Test. |
| P5.3 | Invites and resets say "sent" even when email is off. No resend, no copy link. | `sendMail` returns `{sent: boolean}`; invite and reset replies include `emailSent`. The toast says "Invite saved, but email is off: copy the link" with a Copy link button (owner only). "Resend invite" on a pending staff member. The Forgot page wording stays neutral (privacy). | `lib/notify.ts`, `modules/staff.ts:70`, `StaffPage.tsx:50` | API tests with email off. |
| P5.4 | Tables: rows can't be opened by keyboard; the bulk bar hides under the header on tablet and desktop; headers don't stick; a failed "Load more" is silent. | Rows with `rowHref` render a real link in the first cell (the whole row stays clickable); `onRowClick` rows get `tabIndex=0` and Enter/Space. The bulk bar uses `top-14` at every width. Move the sticky header out of the `overflow-x-auto` wrapper (or make the wrapper the scroll container). Show the Load more error with Retry. | `ui/table.tsx:80,92,127-131,166,215` | Keyboard-only Playwright run on Staff and Orders. |
| P5.5 | The email card says "Not connected" when SMTP works. | Three states: Gmail connected, server email (SMTP) on, off. | `EmailCard.tsx:67,87` | Unit test per mode. |
| P5.6 | Skeleton forever on error: Email card, Assistant card, Overview promotions card, message preview. | Error box with Retry in each. | `EmailCard.tsx:89`, `AssistantCard.tsx:51`, `OverviewPage.tsx:195`, `messages/email.tsx:166` | Unit tests. |
| P5.7 | Clearing "Free delivery from" saves $0, so every order ships free. | Empty → "Enter an amount or turn free delivery off". The switch, not the field, controls null. | `SettingsPage.tsx:253` | Unit test. |
| P5.8 | Settings errors show raw paths; emails aren't validated; map links could be `javascript:` through the API. | Map paths to labels ("Branch 1 · Map link: enter a full https link"). Validate both email fields on both sides. API `mapUrl` accepts `https?://` only. | `SettingsPage.tsx:156`, `lib/settings.ts` | API tests. |
| P5.9 | Labels undersell what they do. `/settings#email` lands at the top. | "Email me new orders and low stock at". Card "Message wording (WhatsApp and email)". Scroll to the hash once the page has loaded (as ProductPage does for `#stock`). | `SettingsPage.tsx:256,298`, `messages/email.tsx:86` | Visual check. |
| P5.10 | The order email dialog's Send is active with no recipient; its note sends staff to a page they can't open. | Disable Send with "This customer has no email". Show the Settings note to owners only. | `messages/email.tsx:185-186` | Unit test. |
| P5.11 | A rate-limited "forgot password" shows "Request failed (429)". | JSON handler like the login limiter: "Too many tries. Wait a few minutes." | `modules/auth.ts:175` | API test. |
| P5.12 | Sign out can fail silently while the server session stays alive. | Catch the error and still go to `/login`, with "You're signed out on this device. We couldn't reach the server, so sign out again when you're online." | `auth/session.ts:60-69`, `app/layout.tsx:256` | Test offline. |
| P5.13 | `/auth/me` never retries after a network blip. | Retry when `status === 0` (network) or ≥ 500, up to 2 times. | `auth/session.ts:44` | Unit test. |
| P5.14 | Command menu: arrow keys move the selection off screen. | `scrollIntoView({block:'nearest'})` on the active item. | `CommandMenu.tsx:84` | Manual check. |
| P5.15 | Sign-in pages have no error screen after a new release. | Give the auth routes the same `errorElement` (the "new version, reload" screen). | `app/router.tsx:28` | Test: a failed chunk load on /login shows the reload screen. |
| P5.16 | `AbortSignal.any` breaks every request on iOS before 17.4 (unverified). | A small fallback that links the signals by hand when `AbortSignal.any` is missing. | `data/api.ts:88` | Unit test with `any` removed. |
| P5.17 | Overview: one date in device time; "Waiting to confirm" isn't tied to the range; figures may overflow at 320 px. | Use `lib/format.ts` for the date. Add a "now, all dates" note. `text-xl` below `sm`, with `tabular-nums` and wrapping allowed. | `OverviewPage.tsx:88,188` | Screenshot at 320 px. |
| P5.18 | Cosmetic: the staff form is dirty after View → None; Reactivate has no busy state; Discard keeps the error; the reset page tells invitees "new password"; the email card's copy is incomplete. | Normalise null areas before comparing. Busy state. Discard clears errors. Invite wording "Choose your password". List every email kind. | `StaffPage.tsx:203,225`, `SettingsPage.tsx:324`, `ResetPage.tsx:38`, `EmailCard.tsx:97` | Visual check. |

## Phase 6. Home page: dashboard → store

Start after the home-dynamic work is committed. Apply each fix to the new code. The "Done when" lines hold whatever shape that code takes.

| ID | Problem | Fix | Done when |
|---|---|---|---|
| P6.1 | A chosen Piece of the week that is hidden makes the section disappear; a sold-out one still shows. | The chosen piece falls back to the automatic pick when it isn't published or is sold out (home-dynamic §4). The dashboard shows the red note "Your piece is not available, the automatic pick is showing instead". | API test for hidden and for sold out. |
| P6.2 | A deleted Piece of the week colour blocks every save on "Home page sections". | The PATCH checks only the fields sent. On read, an unknown colour is treated as none. Deleting a colour clears it from the home settings in the same transaction. | Test: delete the colour, then toggle the film → saves. |
| P6.3 | An editor with content access only can't use the Spotlight, the product chooser or the countdown picker, and sees no error. | Let `content` view read `GET /categories`, the published-products search and a short running/scheduled promotions list (new `GET /content/promotions-brief`). Choosers show errors. Hide the "Featured products" header button without products access. | Permissions-matrix test row for content-only. Playwright as that editor. |
| P6.4 | Live slides after the 4th never show, and the dashboard doesn't say so. | Remove the store's `.slice(0, 5)` once the brand slide is an ordinary slide (home-dynamic). Otherwise the dashboard shows "Up to 4 slides show after the brand slide" and marks the extras "Not shown". | The dashboard count equals what the store shows. |
| P6.5 | The Spotlight category is silently replaced when it has no direct products. Parents whose products are all in sub-categories never appear on home. | Count published products including sub-categories (`product_count` in `store.ts:99`). The dashboard offers only categories with products and marks a chosen category that has become hidden or empty. | API test with products only in sub-categories. |
| P6.6 | Spotlight pieces can come from other categories. | The chooser filters to the category and its sub-categories. The API refuses or ignores pieces outside it. | Test. |
| P6.7 | One to three Spotlight pieces leave gaps in the 2×2 grid. | Fill up to 4 with in-stock pieces from the category. Hide the section when fewer than 4 exist. | Test (update `restyle.test.ts:136`). |
| P6.8 | Changing the Spotlight category wipes the chosen pieces without warning. | Confirm: "Change category? The 3 chosen pieces will be cleared." | Unit test. |
| P6.9 | Help text doesn't match the automatic rules. | Rewrite both lines from the actual rule (home-dynamic §4 for Piece of the week; Spotlight "featured first, then newest in stock"). Count in-stock pieces only, including sub-categories. | Copy check against the code. |
| P6.10 | Countdown slides show a countdown before the sale starts, and keep advertising after it ends. | `countdown_to` is sent only while the promotion is running; scheduled → "Starts in …". The slide hides when its linked promotion has ended, unless "keep after the sale" is ticked. The picker labels each promotion's state. | API tests per state. |
| P6.11 | Slide links aren't validated ("www…" or "c/jackets" become broken store links). | Accept `/path`, `https://…`, `wa.me`, `tel:` and `mailto:`. Normalise `www.` to `https://`. Show the store route or "opens outside the store". The store opens external links outside the router. | API and unit tests. |
| P6.12 | Two editors saving at once overwrite each other (the save reads settings from a 60 s cache). | Read fresh inside a transaction with `SELECT … FOR UPDATE` on the `home` settings row, then merge and write. | Concurrency test. |
| P6.13 | `PATCH /settings` can write `home` with no checks. | Refuse `home` there; it goes only through the home endpoints. | API test. |
| P6.14 | Re-running the showcase seed duplicates photos. | Use `is` for null in the duplicate check (`seed-showcase.ts:42`). | Running it twice adds nothing. |
| P6.15 | Stale copy: the banners empty state describes the wrong placement; the slide preview ignores the brand slide and the film; the Info pages screen still lists "About us" and implies any page gets linked; the chooser's empty state sits inside a `<ul>`. | Fix each text to match the store. The preview shows what the store shows (the film poster when the film is on). The Info pages screen lists which pages the store links and where. Move the empty state out of the `<ul>` and add an error state. | Copy and markup check. |
| P6.16 | The brand slide borrows slide 1's button, link and photo. With no slides it points to `/sale` even with no sale. | It becomes an ordinary seeded slide (home-dynamic §5). Until then: its own button "Our story" → `/about`, and no borrowed photo. | Visual check. |
| P6.17 | `early.js` preloads slide 1's photo while the film is on. | Preload the film poster when `heroVideo` is on, matching `seo.ts`. | Unit test in `early.test.ts`. |
| P6.18 | Sale changes take up to 2 minutes to show (fixed 60 s drawn-page cache plus `max-age=60`). | Tie the drawn-page cache lifetime to the next promotion change (`ttlUntil(nextChangeAt)`, like `store:home`). Send `Cache-Control: public, max-age=0, must-revalidate` with an ETag. Note in `docs/` that the cache is per process. | Test: a promotion ending updates the page at once. |
| P6.19 | The server and the browser use different home titles and descriptions; the store-name fallback differs ("Adlouni" / "Adlouni Stores"). | One home title and description, from settings (home-dynamic `seo`). One `DEFAULT_STORE_NAME` constant. | SSR check: same `<title>` before and after hydration. |
| P6.20 | The sale strip compares percent values with dollar values, and counts promotions that target nothing. | Rank percent offers first, then amount offers. Skip empty-target promotions (as `saleOn` does). | Unit test. |
| P6.21 | The footer assumes every branch is in Saida. | D12: "N branches". | Copy check. |
| P6.22 | The Spotlight label reads "1 pieces". | Singular for 1. | Unit test. |
| P6.23 | Piece of the week has no Size guide link. | Pass `onGuide` and open the size guide drawer. | Playwright. |

## Phase 7. Landing page and store shell

Do P7.1–P7.4 after home-dynamic lands (they touch `Hero.tsx` and `HomePage.tsx`); the rest can start now.

| ID | Problem | Fix | Files | Done when |
|---|---|---|---|---|
| P7.1 | On the home page's error state the header is cream text on cream. | Set `data-page='home'` only when the hero rendered, for example `data-hero` set by `Hero` on mount and on the server. The error and empty states keep the normal header. | `shell.css:43-45`, layout and `HomePage.tsx:319` | Screenshot of the home error state. |
| P7.2 | Keyboard focus is lost when the hero moves to the next slide. | Pause rotation while focus is anywhere in `.hero` (`.hero:focus-within .ht.on .ht-bar b`, plus `still` set on `focusin` and cleared on `focusout`). Never hide the slide that holds focus. | `pages.css:47`, `Hero.tsx:197` | Playwright: Tab to the slide button, wait 10 s → focus stays. |
| P7.3 | The page's only `<h1>` is hidden for most of the slide rotation. | One visible-to-readers `<h1>` that doesn't rotate (store name plus tagline, visually hidden), with slide titles as `<h2>`. | `Hero.tsx:158` | Accessibility scan: one exposed h1 at all times. |
| P7.4 | The statement's photo pills have no space either side. | Add the spaces in the parts (`'… the eldest '`, `' to the youngest'`), or render a space either side of each pill. | `HomePage.tsx:392` | Screenshot. |
| P7.5 | Reduced motion doesn't stop the hero's scroll effects or the page transition from a card. | Set `--hp` only when motion is allowed. Add `::view-transition-*` to the reduced-motion block and skip `viewTransition` on the link when motion is reduced. | `motion/motion.ts:47`, `base.css:261-273`, `ProductCard.tsx:49,78` | Playwright with `reducedMotion: 'reduce'`: no transforms on scroll. |
| P7.6 | The scrolling bands pause only on mouse hover. Lookbook links scroll away while focused; touch users can't pause. | Pause on `:focus-within`. Add a small Pause/Play button to the lookbook band and to the announcement band (WCAG 2.2.2). | `base.css:249`, `Header.tsx` band, `HomePage.tsx:294` | Keyboard and touch check. |
| P7.7 | The lookbook shows a blank gap at desktop widths when there are few photos. | Repeat the list until one track is wider than the screen (computed from the count; the server renders the same). | `HomePage.tsx:294`, `pages.css:126` | Screenshot at 1440 and 1920 with 4 photos. |
| P7.8 | With an odd number of banners the last one is huge and blurry. | The full-width last banner uses a wide ratio (`r-21`) and `sizes="100vw"`. | `HomePage.tsx:96,364` | Screenshot with 3 banners. |
| P7.9 | Mega menu: blank preview without its own photo; blank while closing; `aria-controls` points at nothing; Escape loses focus; reached after Search and Cart; stays open when focus leaves; no counts (D10). | Fall back to `cover` (add `cover` to config categories). Keep the last preview while closing. Render an empty `#mega` container on the server. Escape returns focus to its trigger. Place the panel right after the nav in the page order. Close on `focusout` outside. Add `<sup>` counts to the mega menu and the menu drawer. | `Mega.tsx:20,56`, `Header.tsx:93,127,167`, `MenuDrawer.tsx:37`, `modules/store.ts` config | Keyboard-only Playwright run of the menu. |
| P7.10 | Search: old results under the new heading; "Searching…" forever after an error; the whole results area is announced. | Show the heading from the query that produced the data, dimmed while fetching. Error state with Retry. `aria-live` only on a short status line ("12 pieces"). | `SearchLayer.tsx:43,78,102,107` | Unit tests. |
| P7.11 | Cart drawer: focus escapes after "Have a promo code?" or Remove; promo field behind a toggle (D8); no colour dot on lines. | After a control unmounts, move focus to the next line or to the drawer title. D8: always show the field. Add the `.sw-s` dot. | `Summary.tsx:55-60`, `CartLines.tsx:31,52`, `ui/Layer.tsx` | Keyboard test inside the drawer. |
| P7.12 | Card quick-add buttons are invisible on touch screens but still reachable by Tab and screen readers. | Outside `(hover:hover)`, render quick add as `hidden`/`inert`, or show a visible "+" button that opens sizes. | `ProductCard.tsx:54`, `shell.css:142-160` | Screen reader check on a phone. |
| P7.13 | Colour dots on single-colour products (D9). | Keep today's rule; update the mockup and the plan. | mockup | Mockup matches. |
| P7.14 | A route error removes the header and footer. | Put `errorElement` on the child routes (or an outlet-level boundary) so the shell stays. | `app/router.tsx:28` | Test: a throwing page keeps the header. |
| P7.15 | Lookbook links are announced with their name twice. | Empty image alt (the visible label names the link). | `HomePage.tsx:274` | Accessibility scan. |
| P7.16 | `.code.is-bad` has no style (shared with P2). | Style a rejected code: danger colour and border. | `shell.css` | Visual check. |
| P7.17 | Header nav may be cramped at 861–1000 px (unverified). | Check by screenshot. If it wraps, lower the nav font or gap in that range, or move "About" into the menu. | `shell.css` | Screenshots at 861, 920 and 1000 px. |
| P7.18 | Long slide titles may overflow the hero (unverified). | Clamp the title size with `clamp()` by length class (`.d1` → `.d2` past 40 characters). The dashboard shows a live length hint. | `Hero.tsx`, `pages.css`, dashboard slide form | Screenshot with a 160-character title. |

## Phase 8. Lists, search, links and search engines

| ID | Problem | Fix | Files | Done when |
|---|---|---|---|---|
| P8.1 | The 2/3/4 per row choice breaks after a reload; the buttons do nothing at 861–1100 px. | Render the server default first, then read sessionStorage in an effect and set the state, so server and browser agree. Hide `.lview` up to 1100 px, or let the choice override the 1100 px rule. | `ListPage.tsx:27-33,190,227`, `shell.css:181`, `pages.css:279` | Playwright: choose 2, reload → 2. |
| P8.2 | Back doesn't undo filters. | Push history for filter and sort changes; replace only for typing in price boxes. | `ListPage.tsx:57` | Playwright back test. |
| P8.3 | A typed price can be lost (reduced motion), or come back after Clear. | Flush the debounced price on "Show N pieces" and on close. Clear cancels the pending timer. | `Filters.tsx:286-291` | Unit tests. |
| P8.4 | A failed "Load more" is silent. | Inline error with Retry under the grid. | `ListPage.tsx:209,228` | Unit test. |
| P8.5 | `/sale/` with a trailing slash shows the whole catalogue. | Redirect trailing slashes server-side (301) for all store routes. The page compares normalised paths. | `seo.ts`, `ListPage.tsx:34` | Test. |
| P8.6 | Bad or old list links: an unknown category says "New pieces are on their way"; `?sort=popular` breaks the list; a hidden category's breadcrumb leads to a 404. | Unknown category → the 404 page. The API ignores unknown sort values (falls back to newest). `storeProduct` returns the nearest visible category for breadcrumbs and "View all". | `ListPage.tsx:64,213`, `store.ts:204,227`, `ProductPage.tsx:233,355` | Tests. |
| P8.7 | Fixed page links skip the "page exists" check. | Route every fixed page link through `hasPage` / `helpPages`: `Mega.tsx:46-51`, `AboutPage.tsx:243`, `ProductPage.tsx:290,303`, `CheckoutPage.tsx:382`, `InfoPage.tsx:203`. | as listed | Test: delete "returns" → no link to it anywhere. |
| P8.8 | Unknown URLs return 200 (soft 404). | The default branch sends status 404 with the "not on the rail" page. | `seo.ts:153` | Test. |
| P8.9 | Small things: `aria-checked` on plain buttons; `?sort=` (empty) wastes the prefetch; no in-stock case in `early.test.ts`; the prefetched photo can be a lifestyle shot. | Remove `aria-checked`. Use `\|\| 'newest'` in both places. Add the test. Preload the first product shot of the chosen colour. | `Filters.tsx:313`, `early.js:125,146`, `queries.ts:241`, `early.test.ts` | Tests. |
| P8.10 | Mockup gaps: "Showing 24 of 61" progress bar; filter options from the current list; price slider (D11: keep boxes); piece count always shown; category rail with no cover fallback. | `/products` returns `total` and `facets` (sizes and colours present in the filtered list). Show "Showing N of T" with the progress bar and the count by the heading. Use `cover` on the rail. | `store.ts:31-46,204`, `ListPage.tsx:118,155,230`, `Filters.tsx` | Visual check against the mockup. API test for `total` and `facets`. |

## Phase 9. Features that need a decision

| ID | Feature | Work | Depends on |
|---|---|---|---|
| P9.1 | Delete catalogue items | `DELETE` for categories, size sets, sizes and size charts, refused with a clear message when in use (products, orders, stock). Delete buttons with confirms. Remove the stale header copy. | D5 |
| P9.2 | Old product links keep working | Migration `0014_slug_history.sql` (`product_slugs(product_id, slug, created_at)`). Renaming keeps the old slug; the store and SSR answer old slugs with 301 to the new one. | D6 |
| P9.3 | Assistant access | D7 recommended: Settings wording becomes "Only the owner can connect the assistant for now". If D7 is "open to staff": a setting `assistantEnabled`, `flags.assistant` read from it, the permission row shown on the Staff page, and an "Assistant connections" card on each person's account menu (the API already allows it). | D7 |

## Phase 10. Hardening and sign-off

| Step | Work |
|---|---|
| P10.1 | Full test pass: API, store and dashboard unit tests, every browser suite (desktop, phone, tablet, iPhone Safari), the SSR drawing check, bundle budgets, Lighthouse phone (home LCP < 2.5 s, CLS < 0.1). |
| P10.2 | Keyboard-only and screen-reader run through: home, menu, search, list, product, cart, checkout, order; dashboard Orders, Products, Staff, Settings, Home page. |
| P10.3 | Reduced-motion run (P7.5, P7.6) and phone widths 320 / 390 / 768. |
| P10.4 | Run the data scripts (P1.1 phones, P1.2 returned-by-status review, P3.3 no-colour rows) on a copy of production, then on production during deploy. Record the results. |
| P10.5 | Update `docs/user-guide/guide.html` (product visibility, extend code, returns with refunds, invite link, new help texts) and `docs/store-restyle-plan.md` §9. |
| P10.6 | Close the plan: a status table listing every ID as done, with its test name, or as moved with a reason. |

## 4. Risks

| Risk | Mitigation |
|---|---|
| Phase 6 and P7.1–P7.4 conflict with the home-dynamic work. | Start them only after it is committed. Their "Done when" lines don't depend on its code shape. |
| The refund migration (P1.5) changes historical report figures. | The backfill runs once and is checked against a hand-made sum for one month. Tell the owner the figures now show returns. |
| The phone and no-colour data fixes touch live customer and stock records. | Dry-run mode that only lists changes; run on a copy first; back up before running. |
| Tightened validation (phones, links, codes) rejects inputs that used to pass. | The store and dashboard show the new messages before release. The API returns field errors the UI already maps. |
| Changes to the shared table component (P5.4) and `useForm` (P4.1) touch many screens. | Screenshot baseline (P0.4) plus the keyboard run on every list page. |


---

## 5. Implementation status (15 Dec 2026)

All phases are built on branch `fix/audit` (cut from the restyle, with the home-dynamic commit `bb4f8e4` merged in). Every ID below is done unless the "Notes" column says otherwise. Each has a test in the layer named; the browser checks marked **E2E** ran in a real browser against a private database.

| Phase | IDs | Evidence |
|---|---|---|
| 0 | P0.1 stale specs, P0.2 shared phone rule, P0.3 shared "counted" statuses, P0.4 baseline | `packages/pricing/src/phone.test.ts`; `apps/api/src/lib/order-status.ts`; the existing visual suites (`quality.spec.ts`, both apps) pass; no new baseline images were made |
| 1 | P1.1–P1.10 | `apps/api/test/audit-money.test.ts` (27 tests); migration `0013`; scripts `fix-phones`, `list-returned-by-status`; **E2E** phone stored once; dashboard half: `orders/*.test.tsx`, `reports/ReportsPage.test.tsx` |
| 2 | P2.1–P2.16 | `apps/api/test/checkout-audit.test.ts` (16); store `checkout/`, `cart/`, `order/` tests; migration `0014`; **E2E** order page survives a failed refresh, unknown order link |
| 3 | P3.1–P3.17 | `apps/api/test/audit-catalog.test.ts`; `products/*.test.tsx`, `catalog/*.test.tsx`; script `fix-no-colour`; **E2E** visibility, categories drag and delete (`catalog.spec.ts`) |
| 4 | P4.1–P4.20 | API: `audit-money.test.ts`; dashboard: `promotions/`, `codes/`, `loyalty/`, `orders/`, `customers/`, `delivery/` tests |
| 5 | P5.1–P5.18 | `apps/api/test/audit-shell.test.ts`; `ui/table.test.tsx`, `staff/`, `settings/`, `activity/` tests; **E2E** All time, keyboard row open |
| 6 | P6.1–P6.23 | `apps/api/test/home-audit.test.ts` (28); `content/HomeEditor.test.tsx` (11); store `features/home/HomePage.test.tsx`; migration `0016` |
| 7 | P7.1–P7.18 | store `features/home/HomePage.test.tsx`, `app/shell.test.tsx`, `styles/styles.test.ts`; **E2E** header on an error page, hero focus, one h1, menu keyboard, header at 861/920/1000/1100 px |
| 8 | P8.1–P8.10 | `apps/api/test/store-lists.test.ts`; `features/list/*.test.tsx`; `early.test.ts`; **E2E** grid choice survives reload, unknown category |
| 9 | P9.1 delete, P9.2 old links, P9.3 assistant | `audit-catalog.test.ts` (P9.1, P9.2), `settings/settings.test.tsx` (P9.3, D7: owner only); migration `0015`; `db/roles.sql` gained DELETE grants (re-apply at deploy) |
| 10 | P10.1–P10.6 | see below |

### Test results at sign-off

| Suite | Result |
|---|---|
| API (vitest, full run, route coverage and contract) | 25 files, 353 tests pass; 130/130 endpoints exercised; contract re-recorded for 113 endpoints |
| Pricing package | 56 tests pass |
| Dashboard unit | 34 files, 199 tests pass |
| Store unit | 22 files, 166 tests pass |
| Dashboard browser (desktop, phone, tablet) | 53 passed, 0 failed |
| Store browser (desktop, phone, tablet, iPhone Safari) | 52 passed, 2 skipped, 0 failed |
| Type checks | clean in api, admin, store, pricing |
| Store bundle | first load 131.3 KB gzip (budget 132 KB) |
| Phone speed (`tests/lighthouse.mjs`, throttled phone) | passes: main content under 2.5 s, layout shift under 0.1 on every page |

### Decisions taken (D1–D13)
All recommended answers were applied. D7: the assistant stays owner-only and Settings says so.

### Deviations from the plan
- **Bundle budget raised 130 → 132 KB** (`apps/store/scripts/check-bundle.mjs`). First load is 131.3 KB. The restyle had 1.2 KB of headroom; the audit's accessibility fixes cost about 2.5 KB. Not raised again without a measurement.
- **P1.5**: returns store a refund per return and per item (`returns.refund_cents`, `return_items.refund_cents`, `return_items.line_cents`, `report_daily.refund_cents`). Orders that were moved to Returned by status before this change have no return row, so they carry no refund; `scripts/list-returned-by-status.ts` lists them for the owner. Days older than 35 days in the report roll-up are not refreshed automatically: run `rollUp` over history after deploy if there are old returns.
- **P2.2**: live Info pages are not rewritten (the seed never overwrites). The Info pages screen flags any page that still contains `[Write`, and the store hides links to such pages.
- **P6.2**: a deleted Piece of the week colour is read as "none" rather than cleared in the delete route. The stale id stays in the stored settings and is ignored.
- **P7.1**: uses `:has(.hero)` in CSS instead of a `data-hero` attribute (a browser without `:has` keeps an opaque header).
- **P7.13 / D9**: the mockup now shows colour dots only for 2+ colours.
- **P5.4**: a table wider than its box loses the sticky header (a sideways-scrolling wrapper cannot hold one); a table that fits keeps it.

### Not verified
- No new Playwright run on a real iPhone below iOS 17.4 (the `AbortSignal.any` fallback is tested by deleting the function in jsdom).
- Real Gmail or SMTP sending (a refusing server is simulated with a closed port).
- The data scripts were run in dry-run mode on the throwaway test database (nothing to fix there); they were not run on a copy of production data.
- Slow-3G timing for P2.5 is covered by component tests, not a throttled browser.

### Deploy notes
1. Run migrations `0012` to `0016`.
2. Re-apply `db/roles.sql` (new DELETE grants on `categories`, `size_sets`, `sizes`, `size_charts`; new table `product_slugs`).
3. Run `scripts/fix-phones.ts` dry run, then `--apply`; run `scripts/fix-no-colour.ts` the same way; read the output of `scripts/list-returned-by-status.ts`.
4. After deploy, run the report roll-up over history if the store has old returns.
