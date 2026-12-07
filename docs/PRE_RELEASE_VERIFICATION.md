# TGFM — Pre-Release Verification Report

Date: 5 Dec 2026 · Branch: `Production` (all changes uncommitted)

## Result: NOT release-ready yet

Almost everything that can be tested here passes. Release is blocked by:
1. **A real sandbox card payment and the Paymob webhook.** Not done yet: the owner has to enter Paymob's test card.
2. **Testing on a real phone,** including rotating it. **No real device was used**: mobile was tested only in the browser's phone-size view.
3. **Owner decisions** (see §8): the FITTED HEAVYWEIGHT 300 price, the size table, and approval to run the database changes on Production.

Nothing was committed, pushed, merged or deployed. The Production database (Neon) was never touched. No real payment was made.

---

## 1. Test environment
| Item | Value |
|---|---|
| Database | Local PostgreSQL 17.12 at `127.0.0.1:54329`, database `tgfm_test` (plus `tgfm_test_upgrade` for the upgrade test). Installed with the owner's approval, outside the repo. |
| App | `next dev` on http://localhost:3100, pointed at the test database |
| Payments | Paymob **sandbox** keys from `.env.local` (checked by prefix only; values never printed) |
| AI (Gemini, paid) | Turned off for all tests; the free photo preview was used |
| Test accounts | admin@test.local (Admin), ops@test.local (Operations), customer@test.local (Customer). The password is stored only in `tgfm-test-pg/TEST_ACCOUNTS.txt` (outside the repo) |
| Production | `.env` points at Neon, which is treated as Production. No connection, query or migration was run against it. |

## 2. Database changes (Phase 1)
| Check | Result |
|---|---|
| All migrations applied to an empty test database | Pass |
| `npm run test:db` | 14/14 pass |
| Schema vs migrations (`prisma migrate diff`) | No difference |
| Upgrade test: old schema with existing data, then the 6 new migrations | Pass. Data kept; orders numbered 1001–1005; Role values ADMIN / USER / OPERATIONS |
| Destructive SQL (DROP / DELETE / TRUNCATE) | None |

Notes for running them on Production:
- `order_display_number` rewrites the Order table under a lock. It's fast for a small table, but run it at a quiet time. It can't be re-run.
- `operations_role` adds an enum value, which can't easily be undone.
- **Needs owner approval before it runs on Production.**

## 3. Settings, prices, size guide (Phase 2)
| Check | Result |
|---|---|
| Delivery days (Admin → Settings) | Min 3 / max 5, editable; checkout shows "8 to 10 Dec" correctly |
| Exchange rate | Saves after the confirmation dialog (test value: 50 EGP/USD, test database only) |
| Unpriced combinations | Only FITTED HEAVYWEIGHT 300, all 10 tiers; shown in red in Admin → Prices. **No price was invented.** |
| Fitted fabrics | All 3 are in the dropdown |
| Size table | Still the PDF's example numbers, with no "approximate" note shown to customers. **Owner decision.** |

## 4. Shop and checkout (Phase 3)
| Check | Result |
|---|---|
| Guest Studio: upload of 5.4 MB (over the hosted 4.5 MB request limit) | Pass. Sent in pieces |
| Upload of about 95 MB | Refused at once: "This file is too large to upload." |
| Guest preview and Add to Bag | Pass (after fixes 1 and 2 below) |
| Bag: several items, +/−, Edit (change colour → Update Bag), Remove | All pass |
| Header bag count for guests | Pass (after fix 3) |
| Guest checkout: red errors for empty fields; Contact → Delivery → Review | Pass |
| Pay disabled until the terms box is ticked | Pass |
| Pay opens the Paymob sandbox page; order saved as PENDING with the right total | Pass (order #1026, EGP 1,203) |
| Guest's "My Orders" with **Pay now** | Pass |
| Guest order moves to the account after login | Pass |
| Signed-in checkout: email pre-filled | Pass |
| "Billing same as delivery" unticked → billing fields, required, saved | Pass |
| Checking out the same bag twice | Reuses the pending order, no duplicate |
| Paid order: bag emptied | Pass (tested with admin "Mark as paid") |
| **Real sandbox card payment, webhook, verify** | **NOT DONE.** The owner enters the test card. Webhooks can't reach localhost. |

## 5. Admin and Operations (Phase 4)
| Check | Result |
|---|---|
| Admin login, dashboard warnings in plain words | Pass |
| Orders list: short numbers, one-word states, filters, pictures | Pass |
| Order page: Download / Download all / View, "Open ordered design" | Pass |
| "Mark as paid": reason + typed order number + confirmation; timeline entry; "Move to In production" appears | Pass |
| Operations menu | Orders, Customers and Prices only |
| Operations opening admin pages by URL (`/admin`, settings, team, system, payments) | Sent back to Orders |
| Operations: file downloads and the design page | Allowed |
| Operations: admin-only zip download | Refused (403) |
| Operations calling the admin-only "Mark as paid" action directly | Refused; order unchanged |
| Operations: money and email buttons | Hidden (after fix 4) |

## 6. Browser and mobile (Phase 5, browser emulation at 375 × 812, NOT a real device)
| Check | Result |
|---|---|
| Studio, bag, checkout, login, register | Fit the screen, no sideways scroll |
| Sticky bottom bar (bag: Total + Checkout; checkout: Continue) | Pass |
| Login / register tabs | The right tab is selected |
| "added=1" after Add to Bag | Removed from the address on load; refresh doesn't repeat the message |
| Real-device orientation | **Not tested: no real device** |

Observation: once, right after a guest upload on mobile, the page went to the home page. It did not happen again and the design was saved. Watch for it on a real phone.

## 7. Bugs found and fixed during verification
| # | Bug | Fix |
|---|---|---|
| 1 | Guests got a sign-in pop-up for the free photo preview | Sign-in is required only for the paid AI preview (`ai-policy.ts`, `nanobanana/route.ts`, `BuilderClient.tsx`) |
| 2 | Guests got 403 on the preview after Add to Bag (the copied design belongs to the guest shopper) | The access check also accepts the guest shopper |
| 3 | No bag count in the header for guests | The count is fetched for everyone (`SiteHeader.tsx`) |
| 4 | The "Resend confirmation email" button was visible to Operations (admin-only action) | Hidden for Operations |
| 5 | The customer's order page showed raw JSON as "Your notes" | Placement data is removed from notes (`customerNotesText`) |
| 6 | Admin showed the placement as `CENTER_FRONT` | Shows "Center Front" |
| 7 | Admin didn't show a separate billing address | Shown, or "Same as delivery" |
| 8 | Admin timeline said "Payment received · Paymob" for a payment marked by hand | Says "Recorded by hand" |

| 9 | Login/register showed greyed-out "Continue with Apple / Google" buttons when they aren't set up | A sign-in method is shown only once it is configured; the "or use email" line hides with them (`AuthCard.tsx`) |
| 10 | Studio said "Ships in 3-5 business days" from a hardcoded value | It reads Admin → Settings (tested: changed to 4–7 and the Studio followed, then restored 3–5) |
| 11 | Dashboard Store health said "3 checks need a look" but listed only green checks | It lists only the failing checks, or says "All good." when everything is fine (Fix List 7.2) |
| 12 | Admin messages showed `RESEND_API_KEY not configured`; the timeline showed `order-confirmation` / `order-shipped` | Plain words: "emails are not set up yet", "Order confirmation email", "Shipping email" |

Tests after all fixes: `tsc` OK · payments 462/462 · render 393/393 · DB 14/14.

## 8. Fix List 0.1 to 7.10, item by item
Legend: **Pass** = built and tested here. **Owner** = needs your decision, new material or a real-world test (listed again in §10).

| Item | What was checked | Result |
|---|---|---|
| 0.1 | Login: one box; no empty left side, no second "Create account", no "Back to home", no small TOO GOOD FOR MERCH text | Pass |
| 0.2 | Create account uses the same box with the Log in / Create account tabs; the right tab is selected on each URL | Pass |
| 0.3 | Forgot password: no small brand text; empty submit shows our red "Please enter your email." (not the browser's grey bubble) | Pass |
| 0.4a | Google first, then Apple, at the top | Pass in code. Shown only once configured. Google needs its free sign-in keys; Apple stays off as you decided |
| 0.4b | "or use email" under the social buttons, then Email and Password | Pass |
| 0.4c | One full-width black LOG IN button | Pass (black, full width) |
| 0.4d | Show link in the password box | Pass |
| 0.4e | Only one small link: Forgot password? | Pass (it is the only link in the box) |
| 0.4f | After Google/Apple, go straight to the Studio | Pass in code (default destination `/studio`). A live Google test needs the Google keys |
| 1.1 | Front and back photos the same size | Same display box, but the photo files are framed differently and the Fitted back is taken at an angle. **Owner:** matching straight-on photos |
| 1.2 | Fitted gets HEAVYWEIGHT; both fits have all 3 fabrics | Pass (price for Fitted Heavyweight still missing: **Owner**) |
| 1.3 | Fabric list is words only | Pass |
| 1.4 | "100% cotton, 170 GSM. Printed once you place your order." with the real GSM per fabric | Pass |
| 1.5 | Black pop-up "✓ Added to bag · View bag", text 15px | Pass |
| 1.6 | Size guide: only the S–XL table and "Model is 5'8" and wears size S." | Pass. **Owner:** confirm the numbers with the factory |
| 2.1 | COLOUR and FIT labels | Pass |
| 2.2 | Full Back frame the same size as the others | Pass (all frames identical: 38 × 38 print area in a 100 × 112 frame) |
| 3.0, 3.2, 3.3 | Mockups look real: art follows the shirt with soft folds and edges | Built with the free photo method. Whether it looks "real enough" is a visual call. **Owner** |
| 3.1 | Back shown straight on | The back photo itself is angled. **Owner:** a straight-on back photo |
| 3.4 | Never show the wrong picture; show a loading message until the right one is ready | Pass ("Creating your preview…" cover) |
| 4.1 | Upload error right under the Upload area, in red | Pass |
| 4.2 | The 4.9 MB PNG uploads | Pass (5.4 MB tested; large files go in 3 MB pieces). Safety limits: 90 MB and 6000 × 6000 px. **Owner:** confirm these limits are acceptable, since the list asked for no limit |
| 4.3 | Plain error with the real reason; chosen picture stays | Pass ("Upload failed: please use a PNG, JPG, WEBP or SVG file." + Try again) |
| 5.1 | Bag keeps every item; header count updates | Pass (also for guests, after fix 3) |
| 5.2, 5.3 | Small picture, summary and Checkout visible; sticky Checkout on phone | Pass (desktop and phone view) |
| 5.4 | Black PAY NOW on unpaid orders | Pass |
| 5.5a | No account needed; Create account offered after the order | Pass |
| 5.5b | (required) / (optional) on every field | Pass |
| 5.5c | "+ Add apartment or company" link | Pass |
| 5.5d | "We only use this to call about delivery." under Phone | Pass |
| 5.5e | [ − ] 1 [ + ] quantity buttons | Pass |
| 5.5f | Delivery date range ("Arrives 8 to 10 Dec") | Pass (follows Admin → Settings) |
| 5.5g | "Billing is the same as delivery" tick box | Pass (unticking shows the billing fields, which are required and saved) |
| 5.5h | Finished steps fold into one line with Edit | Pass |
| 5.5i | Review step before Pay (items, address, delivery, total) | Pass |
| 5.5j | Phone: big buttons, errors under the field | Pass (phone view) |
| 6.1, 6.3 | Phone photo not rotated in the mockup; matches the builder | Pass. A JPEG flagged "rotate 90°" was saved upright (400×200 → 200×400) and shows upright on the shirt |
| 6.2 | Artwork not too tiny in the mockup | Pass in phone view |
| 6.4 | Malak's full mobile test | **Owner:** real phone |
| 7.1 | Simple words; numbers match | Pass ("3 things need your attention" and 3 listed; "Awaiting payment 3" equals "Not paid 3") |
| 7.2 | "All good" when green; warnings only when wrong | Pass after fix 11 |
| 7.3 | #1042-style number, picture, one status word, next-step button | Pass |
| 7.4 | "Fitted, Essentials 170 GSM, Black"; notes in plain words | Pass (after fixes 5 and 6) |
| 7.5 | Big Download per file and Download all | Pass |
| 7.6 | Big step buttons; full timeline (who, what, when) | Pass. Tested Paid → In production → Shipped (courier + tracking) → Delivered; every change in the timeline |
| 7.7 | Open the design that belongs to the order | Pass (frozen design per item, with View/Download) |
| 7.8 | File on a light background with Download | Pass (an outside link in the address is ignored) |
| 7.9 | "Not priced" cells easy to see; dashboard warning until all are priced | Pass (red cells; warning shows) |
| 7.10 | Operations sees only Orders, Customers, Prices | Pass, also enforced on the server |

## 9. Production and Git
- Production database (Neon): untouched.
- Paymob: sandbox only; no card entered; no real payment.
- No paid service activated or purchased.
- Git: no commit, push, merge or deployment. All changes are in the working tree on `Production`.
- Still running: the local test Postgres (port 54329) and the test app (port 3100). Your own dev server (port 3000) was stopped earlier with your approval; restart it when you need it.

## 10. Waiting for you (decisions and real-world tests)

### A. Tests only you can do
1. **Paymob sandbox payment:** open an unpaid test order, enter Paymob's published **test** card on the sandbox page, then check the order turns PAID. The webhook can't reach this computer: test it on a hosted preview, or accept the verify route.
2. **Real phone (Malak, 6.4):** full walk-through, including **rotating the screen**, and watch whether the page jumps to the home page after a guest upload (seen once here, not repeatable).
3. **Confirmation emails on the hosted environment:** after setting up email there, place an order and check the order, shipping and password emails arrive.
4. **Google sign-in:** create the free Google sign-in keys (Google Cloud → OAuth client ID; no cost), add them to the hosted settings, then test "Continue with Google" → Studio (0.4a, 0.4f). Apple stays off.

### B. Your decisions
5. **FITTED HEAVYWEIGHT 300 price** for all 10 quantity tiers (until then, customers can't buy it).
6. **Size table (1.6):** confirm the numbers with the factory, **or** approve an "approximate" note.
7. **Production migrations:** approval, and a quiet time to run them (one of them rewrites the Order table briefly).
8. **Photos (1.1, 3.1):** straight-on back photos framed like the front photos.
9. **Mockup realism (3.0, 3.2, 3.3):** look at the previews and say whether they are real enough.
10. **Upload limits (4.2):** 90 MB and 6000 × 6000 px are safety ceilings. Keep them, or change them?
11. **Local `.env`:** it points this computer at the Neon database. Give local development its own database?
12. **"Waiting for confirmation" for up to 1 hour** after a customer closes the Paymob page, before "Try card payment again" appears (existing protection against paying twice). Keep it, or shorten it?
13. **Admin item prices in USD** while totals are in EGP. Keep it, or show items in EGP too?

**Status: NOT release-ready until A1–A3 pass and B5–B7 are decided.**

## 11. Google sign-in (set up 5 Dec 2026)
- Keys added only to `.env.local` (git-ignored) as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. Nothing secret is in the code.
- `/api/auth/providers` lists Google. The login page shows only "Continue with Google"; Apple stays hidden.
- Sign-in request checked without logging in: goes to accounts.google.com with this project's client ID, scope `openid email profile`, return address `http://localhost:3100/api/auth/callback/google`.
- **Fix:** after Google, the person now passes through `/login` for a moment, which moves a guest's orders, bag and designs onto the account, then goes straight to the Studio (0.4f). Before, Google skipped that step.
- **Not done:** an actual Google login. It needs the owner's Google account and the redirect URIs registered in Google Cloud Console.

## 12. Production migrations applied (5 Dec 2026, with the owner's explicit approval)
- Target checked first: Neon `neondb` (from `.env`), run over the direct (non-pooled) address for this command only. No file was changed.
- Pending before: exactly the 6 tested migrations (social_login, upload_chunks, delivery_estimate, checkout_billing, order_display_number, operations_role).
- `prisma migrate deploy`: all 6 applied with no errors.
- Checks afterwards:
  - Row counts unchanged (4 orders, 4 users, 1 bag item, 11 designs).
  - Order numbers 1001–1004, unique, none empty.
  - Role values ADMIN / USER / OPERATIONS.
  - New User columns for social login present.
  - Delivery 3–5 days.
  - `migrate status`: up to date. `migrate diff` against the schema: no difference.

## 13. Google sign-in tested end to end (localhost:3000 against Neon, owner's account)
- First try failed with `User.name does not exist` because the migrations hadn't run yet. Nothing was written.
- After the migrations: Continue with Google → Google → "Signing you in…" (guest claim ran, 200) → landed in the Studio, signed in. **0.4a and 0.4f: Pass.**
- **Still to do:** rotate the client secret before launch, and add the hosted domain's redirect URI in Google Cloud Console.
- **Deploy order:** the migrations are now on Neon. The **live site still runs the old code**, which doesn't use the new columns, so it keeps working. Deploy the new code when ready; it now matches the database.

## 14. Final pass (header and page review)

- Header on /login, /register, /forgot-password, /reset-password: no Login or Create account link. Only the tabs in the box remain (0.1 / 0.4). Checked on localhost:3000; unit test updated.
- Store pages checked: home, contact, bag, wishlist, bespoke, orders, login, register, password pages. No technical words, no extra buttons.
- Admin pages checked: dashboard, orders, pricing, users, team, settings, system. Technical names (PAYMOB_API_KEY, webhook) appear only on Settings and System, which only the ADMIN role can open (operations is denied).
- System shows "Failing 1": a shirt/fabric choice has no price (the HEAVYWEIGHT price, owner item).
- Owner content: the legal pages still contain placeholders the owner must fill in `src/lib/legal-defaults.ts` or from admin: Terms ([WEBSITE ADDRESS], production time, delivery time/countries, quote validity, governing law), Privacy (retention period, response time, minimum age), Refunds (claim window, refund time).
- tsc OK; test:payments 462 pass; test:render 393 pass.

## 15. Legal pages (7 Dec 2026)

- Terms of Service and Privacy Policy now use the owner's PDF texts (`src/lib/legal-defaults.ts`); the Refund & Returns page repeats the "Cancellations, returns, and refunds" section of the Terms. No placeholders left (0 on all three pages). Checkout and order links now say "Terms of Service".
- The texts are the built-in defaults. If a copy was ever saved in Admin → Legal on the live database, that copy still wins: open Admin → Legal and replace it (or delete it) so the live pages match.
- Points in the texts that do not match the site yet (owner to decide): "Sign in with Google and Apple" (Apple is off); "t-shirts and hoodies" (only t-shirts are sold); "We deliver across Egypt and internationally" (check the delivery countries set up); "cancel within 1 working day of payment" (there is no cancel button for customers).

- 7 Dec 2026: the "Your account" wording stays exactly as in the owner's PDF ("You need an account to place an order").

## 16. Owner items that remain (7 Dec 2026)

Only these three are still open; every other owner item from earlier is cancelled by the owner.

1. Price for Fitted Heavyweight.
2. Size table numbers from the factory.
3. Owner's approval of the upload safety limit (90 MB, 6000 x 6000 px).
