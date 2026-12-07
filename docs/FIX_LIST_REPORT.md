# TGFM Website Fix List — Implementation Report

Date: 5 Dec 2026 · Sources: "TGFM Website Fix List.pdf" (24 pages) and "TGFM Website Fix Checklist.pdf" (3 pages).
Branch: `Production`. **Nothing committed, pushed, merged or deployed. No production database changes. No real payments.**

## 1. Status at a glance

| Section | Items | Status |
|---|---|---|
| 0 Log in / Create account | 0.1–0.4 | Done (Google/Apple need keys; Apple kept off by decision) |
| 1 Studio | 1.1–1.6 | Done (size numbers to confirm with the factory) |
| 2 Builder pop-up | 2.1–2.2 | Done |
| 3 Mockups | 3.1–3.5 | Done in code; a truly straight-on back needs new photos |
| 4 Upload artwork | 4.1–4.4 | Done |
| 5 Bag and checkout | 5.1–5.7, 5.4 | Done |
| 6 Mobile | rotation, size, match builder | Done (one root cause); real-device test still needed |
| 7 Admin | 7.1–7.10 | Done |

"Done" means implemented and passing typecheck, lint, unit tests and a production build. **No page was clicked through in a browser**, because the new database migrations have not been applied (see §5).

## 2. What was done, by PDF item

### 0. Log in and Create account
- **0.1 Log in page:** one centred box, no empty side panel, no second "Create account" or "Back to home" link, and the small "TOO GOOD FOR MERCH" text removed.
- **0.2 Create account:** the same box as Log in, with two tabs (Log in | Create account). The address bar follows the tab.
- **0.3 Forgot password:** the small brand text is removed, and the grey browser message is replaced by our own red "Please enter your email." (Reset password page cleaned the same way.)
- **0.4 Social login:**
  - "Continue with Google" (first) and "Continue with Apple" on top, then "or use email".
  - Email and Password fields, with a Show/Hide link on the password.
  - One big black full-width button and a single "Forgot password?" link.
  - After Google or Apple, the person goes straight to the Studio.
  - A provider stays switched off (greyed) until its keys are set. Blocked users and unverified Google emails are refused.
- Field errors appear in red under each field.

### 1. Studio
- **1.1** Front and back photos show at the same size (the box uses one shared aspect ratio).
- **1.2** Fitted now offers all 3 fabrics, including HEAVYWEIGHT.
- **1.3** Fabric list shows words only (pictures removed).
- **1.4** Product text reads "100% cotton, {real GSM}. Printed once you place your order.", using each fabric's real GSM from the catalogue.
- **1.5** Added to bag:
  - The button changes to "✓ Added" for 2 seconds.
  - A top-right message "✓ Added to bag · View bag" disappears after 4 seconds.
  - Normal black-and-white style, readable size.
- **1.6** Size guide shows only the table plus "Model is 5'8" and wears size S." Sizes are S/M/L/XL (no XS). The numbers come from the PDF and are marked as pending factory confirmation.

### 2. Build your T-shirt pop-up
- **2.1** "T-SHIRT COLOUR" is renamed to "COLOUR", and "T-SHIRT FIT" to "FIT".
- **2.2** The Full Back frame is the same size and shape as Full Front.

### 3. Mockups
- **3.1** The back print is flat and straight (no angled warp).
- **3.2 / 3.3** The print follows the cloth: soft fold displacement, a fold-shading gain of 1.8 (previously 1.5), and edges that soften more on bigger prints. This applies to Fitted and Oversized.
- **3.4** The wrong picture is never shown: a white "Loading preview… / Creating your preview…" cover stays until the correct image is ready.
- **3.5** Tuned towards the look of the old admin mockups. Those were probably made with the Gemini base; switching back to it is an option (paid per image, needs approval).

### 4. Upload artwork
- **4.1** Kept as is.
- **4.2** The error now sits right under the Upload Artwork button, in red.
- **4.3** The 4.9 MB PNG failed because of the host's ~4.5 MB request limit. Files over 3 MB are now sent in 3 MB pieces, stored temporarily in the existing database and cleaned up after 1 hour. The safety ceiling is 90 MB.
- **4.4** "⚠ Upload failed. Please try again." appears in simple words, the chosen picture stays visible, and a "Try again" button is shown.

### 5. Bag and checkout
- **5.1** Every design stays in the bag. When you add an item, it is frozen, and the Studio carries on with a copy. The bag count in the header updates.
- **5.2 / 5.3 / 5.6** New bag layout:
  - Each row: an 80 px picture on the left, "Fitted T-shirt, Black, M", the price, − / + quantity, Edit and Remove.
  - An order summary with the total and a big black CHECKOUT button on the right, which stays on screen while scrolling.
  - On phones, the Checkout bar is stuck to the bottom of the screen.
- **5.4** Every unpaid order in My Orders shows a black "Pay now" button.
- **5.7 Checkout rules:**
  1. **Guest checkout:** no login pop-up. Guests are remembered by a signed cookie, and their orders move to their account when they sign up or log in. A "Create account" offer appears after payment.
  2. **Required and optional fields:** marked with "(required)" or "(optional)".
  3. **Extra fields:** hidden behind "+ Add apartment or company".
  4. **Phone:** shows "We only use this to call about delivery."
  5. **Quantity:** − / + buttons, so you can't type 2 over 1 and get 21.
  6. **Delivery date:** shown as "Arrives 10 to 14 Dec". It is worked out from admin settings (minimum and maximum days), skipping Friday and Saturday. Nothing is hardcoded.
  7. **Billing:** a "Billing is the same as delivery" tick box. Unticking it opens the billing fields.
  8. **Finished steps:** collapse to "✓ Contact: … Edit", "✓ Delivery: … Edit". The steps are Contact → Delivery → Review and pay.

### 6. Mobile
- The rotation, the small artwork and "the mockup must match the upright builder photo" all have one cause. Phone photos carry an EXIF "rotate" tag: the browser obeys it, the server renderer ignored it, and a sideways portrait photo shrinks to fit the print box.
- Uploads are now auto-rotated once on the server. This applies to new uploads only; artwork uploaded before the fix is not changed.

### 7. Admin
- **7.1 Simple words and matching numbers:**
  - Every warning has been rewritten, for example "Emails are not set up. Customers will not get order, shipping or password emails."
  - The dashboard tiles, the warning banner, the orders filters, the order stats and the CSV export now share one definition for each count. Previously "Bespoke" counted two different things, and "To fulfil" linked to a filter that showed every paid order.
  - All warnings are listed, not just the first 4.
- **7.2** When everything is green, the dashboard says "✓ All good — nothing needs your attention."
- **7.3 Orders list:**
  - Short order number (#1042), which you can also search for.
  - A picture for every order (the mockup, or the uploaded artwork if there is no mockup).
  - One status word: Not paid / Paid / In production / Shipped / Delivered / Cancelled / Payment failed / Refunded.
  - A black next-step button: Start production → Mark as shipped → Mark as delivered.
- **7.4** Readable item names ("Fitted, Essentials 170 GSM, Black"), and status codes shown as words.
- **7.5** A big Download button on each print file, plus "Download all", which uses the browser's own download (no zip library, no service). Files get clear names (#1042-item1-Full Front.png).
- **7.6** Big step buttons PAID → IN PRODUCTION → SHIPPED → DELIVERED: done steps get ✓, the next one is black. The timeline shows every change, with who, what and when: order placed, payment received (Paymob), and every team action.
- **7.7** Cause: the admin isn't the design's owner, so the builder sent them to their own projects. "Open related build" is replaced by "Open ordered design", a read-only page with the exact design snapshot frozen at checkout (front/back pictures, each print file, View/Download).
- **7.8** Files open on a light page with a big Download button. Only the site's own file links can be opened there.
- **7.9** "Not priced" cells are red and easy to spot, and the dashboard warns until every cell has a price.
- **7.10 Operations team:**
  - A new role, OPERATIONS, added from Admin → Team.
  - Their menu shows only Orders | Customers | Prices. Any other admin page sends them to Orders.
  - This is enforced on the server (the admin layout plus every action), not only by hiding links.
  - They can move orders along, ship, add notes, download files and edit prices.
  - They cannot refund, mark an order as paid by hand, change the exchange rate, pause the store, block customers, change settings or manage the team. Those buttons are hidden from them.
  - The last admin can't be moved into this team.

## 3. Preserved (not changed)
- **Paymob:** payment intent creation, verification, webhooks and order creation work the same way. The only change is who is treated as the buyer (a guest or the signed-in user), so guests can check out. Company and billing details are validated before the order is created.
- **Customers:** the long order number used with Paymob and in customer emails is unchanged.
- **Admin safety:** money actions keep their typed confirmation. Every admin action still checks permissions first (the guard test now accepts `requireStaff` as well).
- **Data:** no mock data, no hardcoded prices, GSM, delivery dates or order data.
- **Design:** black-and-white design language and desktop/mobile layouts are kept.

## 4. Tests and build (latest run)
- `npx tsc --noEmit`: pass.
- `npm run lint`: 0 errors (23 pre-existing warnings).
- `npm run test:render`: 393 passed, 0 failed.
- `npm run test:payments`: 461 passed, 0 failed. This includes new tests for operations-team access, the last-admin rule, status words and next steps, short numbers, the file-link safety check and the Friday/Saturday delivery skip.
- `npx prisma validate`: valid.
- `npm run build`: success (local only).
- **Expected-value changes in existing tests:** fabric-shading bounds (deeper folds by design), print-surface (back is flat), the admin guard (accepts `requireStaff`), and the latest-migration name.
- **Not done:** a manual browser and real-device test (needs migrations applied first).

## 5. Before release: what the owner needs to do
1. **Apply 6 database migrations**, on a test database first:
   - `20261204100000_social_login`
   - `20261205090000_upload_chunks`
   - `20261205100000_delivery_estimate`
   - `20261205110000_checkout_billing`
   - `20261205120000_order_display_number`: existing orders get numbers from 1001, in no guaranteed order.
   - `20261205130000_operations_role`
2. **Set delivery days** in Admin → Settings (defaults: 3 to 5 working days).
3. **Set the FITTED HEAVYWEIGHT 300 price** (currently "Not priced").
4. **Confirm the size table** with the factory.
5. **Run a Paymob sandbox payment**, both as a guest and signed in.
6. **Browser test** with an admin account and an operations account, plus the mobile upload test on a real phone.

## 6. External services and costs
| Feature | Service | Needed? | Cost | Status |
|---|---|---|---|---|
| Continue with Apple | Apple Developer Program | Optional | ~$99/year | **Kept off** (owner decision) |
| Continue with Google | Google Cloud OAuth | Optional | Free | Off until keys are added |
| Large uploads | Existing Postgres | — | Free | In use |
| Payments | Paymob (existing) | Existing | Existing fees | Unchanged |
| Mockup base | Gemini (existing, optional) | Optional | Per image | Not used by these changes |

No new npm packages were added and nothing was purchased or activated.

## 7. Open points
- **Back mockup:** a truly straight-on back needs new straight-on back photos. The current photos are taken at an angle.
- **Size table:** the numbers are the PDF's examples until the factory confirms them.
- **Old uploads:** artwork uploaded before the rotation fix is not re-rotated.

## 8. Files
**New:**
- `src/components/auth/AuthCard.tsx`
- `src/components/admin/DownloadAllButton.tsx`
- `app/api/account/claim-guest/route.ts`
- `app/api/uploads/chunk/route.ts`
- `app/admin/(panel)/files/page.tsx`
- `app/admin/(panel)/orders/[id]/design/page.tsx`
- `src/lib/auth/guest-shopper.ts`
- `src/lib/auth/social-providers.ts`
- `src/lib/builds/copy-build.ts`
- `src/lib/upload-chunks.ts`
- `src/lib/delivery-estimate.ts`
- `src/lib/delivery-estimate-db.ts`
- `src/lib/admin/order-state.ts`
- `src/lib/admin/order-filters.ts`
- `src/lib/admin/staff-areas.ts`
- `src/lib/admin/file-links.ts`
- `src/lib/admin/__tests__/operations-and-orders.test.ts`
- 6 migration folders (see §5)

**Deleted:**
- `app/login/LoginClient.tsx`
- `app/register/RegisterClient.tsx`

**Modified:** auth (`src/auth.ts`, login/register/forgot/reset pages, `auth.css`), Studio (`BuilderClient`, `TryOn3DPreview`, `FabricSelector`, `BespokeModal`, `SizeGuideModal`, `placement-config`, `full-back.svg`), renderer (`fabric-shading`, `print-surface`, their tests), upload (`asset-actions`, `storage`), bag/checkout (`bag-actions`, `studio/authz`, `bag`, `checkout`, orders and success pages, bag quote, build API, Paymob create-intent/verify), admin (dashboard, orders list/detail, pricing, settings, team, users, login, admin layout, sidebar/mobile nav, `nav-items`, `status`, `OrderSides`, `PriceGridEditor`, `system-health`, `email-health`, `access`, `auth`, `team`, admin order/shipping/pricing/system/team actions, file routes, orders export, `/api/admin/me`), `proxy.ts`, `prisma/schema.prisma`, `.env.example`, `globals.css`, test config.
