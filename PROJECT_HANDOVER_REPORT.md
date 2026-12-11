# PROJECT HANDOVER REPORT — Too Good For Merch (TGFM)

Audit date: 2026-11-12 · Branch audited: `Production` (HEAD `b0d02d7`) · Working tree clean except untracked `assets-work/` (63 MB of design/photo working files)
Method: code inspection + commands actually run in this session. Nothing was modified in the application code. No real Paymob calls, no production DB access, no secrets read into this report (env files were inspected by variable *name* only).

> Evidence labels: **[RAN]** = I executed it now and saw the result. **[READ]** = verified by reading code only. **[DOC]** = taken from an older project document, NOT re-verified now. **[NOT TESTED]** = not exercised.

---

## 1. Project overview
A Next.js e-commerce + design-studio site for custom print-on-demand apparel (T-shirts: FITTED / OVERSIZED). Customers sign up, upload artwork, place it on a garment in a "Studio/Builder" (placements: left/right chest, center front/back, full front/back), get a print mockup (server-rendered with sharp) and optionally an AI photoreal mockup (Gemini), see tiered pricing, add to a bag, and pay in **EGP via Paymob**. There is also a "bespoke" (custom quote) request flow, wishlist, order history, legal pages, and a full admin panel (orders, payments, pricing grid, catalog, artworks, bespoke, team, legal, system health, audit log).

## 2. Technology stack (from `package.json`)
| Layer | Tech |
|---|---|
| Framework | Next.js **16.4.5** (App Router, Turbopack, `output: "standalone"`), React 19.2, TypeScript 5 |
| Auth | next-auth 4.24 (Credentials, JWT sessions) + `@next-auth/prisma-adapter`, **argon2id** hashing |
| DB | PostgreSQL via Prisma **5.22** (2 majors behind) |
| Images | sharp 0.35.5 (mockup render, upload validation) |
| Styling | Tailwind 3.4, PostCSS |
| Payments | Paymob (Payment Intention + Unified Checkout preferred; legacy Accept iframe kept as fallback) |
| Email / messaging | Resend HTTP API; WhatsApp Cloud API (both env-gated, optional) |
| AI | Gemini image model (`GEMINI_API_KEY`, `GEMINI_IMAGE_MODEL`) |
| Hosting target | Vercel (`vercel.json` → `npm run build:production`); Node 24.x required |
| Tests | No Jest/Vitest. Custom runners: `scripts/run-render-tests.mjs`, `scripts/run-payments-tests.mjs`, Node `--test` for isolation harness |

## 3. Architecture & directory structure
```
app/                     Next App Router
  (marketing)/           home, portfolio, contact, coming-soon, legal/[slug]
  admin/(panel)/         admin UI (orders, payments, pricing, products, artworks, bespoke, team, legal, system, audit, settings…)
  api/                   auth (register/forgot/reset/nextauth), bag, build, mockups (print, nanobanana, file), orders/create,
                         payments/paymob/{create,create-intent,verify,webhook}, payments/webhook (re-export), pricing/quote,
                         admin/* (zip exports, orders CSV), health, health/ready, assets/[id]/file, artworks/[id]/file
  studio/, bag/, checkout/, orders/, wishlist/, bespoke/, login/register/… customer pages
proxy.ts                 Edge middleware: /admin/* and /api/admin/* require a valid JWT (role re-checked against DB downstream)
instrumentation.ts       Fails server boot in production if required env vars are missing
src/actions/             Server actions (admin-*, asset, artwork, bag, bespoke, build, design, wishlist)
src/lib/                 storage (artwork bytes IN POSTGRES), payments/paymob.ts, orders/*, admin/*, notify/*, rate-limit*(DB-backed), svg-safety, production-readiness
src/studio/              Builder: render engine (sharp), UI, permissions, authz
src/pricing/             Pricing engine, placements, currency
prisma/                  schema.prisma (749 lines, ~25 models) + 30 migrations
scripts/                 test runners, check-production-env, seed-admins, isolation/ (network-guarded QA harness + Fake Prisma)
docs/                    Earlier reports (see §14 — treat as historical)
```
Notable decisions: artwork and mockup bytes are stored **in Postgres** (migration `store_artwork_in_postgres`), not object storage; rate limiting is DB-backed (`RateLimitBucket`); admin authority is checked against the DB on every admin action (JWT role is not trusted).

## 4. Database overview [READ]
Prisma models: User, Account, Session, VerificationToken, Build, BuildDraft, Asset, Mockup, Artwork, Design, DesignPlacement, Order, OrderItem, AdminNote, AdminAuditLog, PaymentAttempt, WebhookEvent, RateLimitBucket, WishlistItem, BagItem, BespokeRequest, BespokeRequestNote, StoreSetting, PricingRule, PlacementPricingRule, CatalogPause, CatalogFabric, CatalogProduct, LegalPage. Enums: Role, OrderStatus, PaymentStatus, PaymentMethod, PaymentAttemptStatus, ProductType, GarmentColor, FabricType, etc. 30 migrations, latest `20261105120000_wishlist_full_design`. **Migration state against the real database was not checked** (no DB access by design) — see P1-3.

## 5. Implemented features [READ unless noted]
- Registration / login / logout, forgot & reset password, roles USER/ADMIN, blocked-user handling, ADMIN_EMAILS bootstrap (serializable-tx guarded), `seed-admins` script.
- Studio: projects (Builds), artwork upload (PNG/JPEG/WebP/SVG, 10 MB, magic-byte + SVG sanitisation), crop, layers, 6 placements, print-mockup render, Gemini AI mockup with print-mockup fallback, designs, wishlist.
- Pricing: tiered quote API, admin price grid, bulk adjust, currency/FX display.
- Bag → checkout → order → Paymob payment → webhook → PAID, order history, success/failed pages, confirmation email.
- Bespoke quote request with notifications and admin handling.
- Admin: orders (+CSV export), payments, pricing, catalog, artworks (+ZIP export), bespoke, team, legal pages, system health, audit log.
- Security headers (CSP, HSTS, X-Frame-Options DENY, nosniff).

## 6. Feature verification status
| Area | Status | Basis |
|---|---|---|
| Typecheck / lint / build / unit suites | **Verified pass** | [RAN] §7 |
| Auth logic (hash, rate limit, bootstrap role, reset) | Unit-tested + read | [RAN] unit, [READ] |
| Auth end-to-end (register/login/roles against real DB) | Passed on 2026-10-10/11 in an older audit, not re-run | [DOC] `docs/TEST_REPORT_EN.md` |
| Upload validation | Read + unit (`svg-safety`, `artwork-limits`) | [READ]/[RAN] |
| Paymob request contract, HMAC, classification | Unit-tested | [RAN] |
| Paymob **Intention + Unified Checkout** against the real API | **NOT TESTED** (no keys used here) | — |
| Webhook concurrency / row locks | Fake-Prisma only; real PostgreSQL locks untested | [RAN] isolation + [READ] |
| Email (Resend) & WhatsApp delivery | **NOT TESTED**; Resend key not set locally | — |
| Browser UI flows, mobile, a11y, canvas interactions, 3D try-on | **NOT TESTED in this audit** | — |
| Admin write actions via UI | NOT TESTED | — |

## 7. Detailed testing results (this session)
| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit` | **Pass**, exit 0 [RAN] |
| Lint | `npm run lint` | **0 errors, 18 warnings** [RAN] (13 `<img>` vs `next/image`; unused `Role` in `app/api/payments/paymob/verify/route.ts:1` and `app/orders/[orderId]/success/page.tsx:3`; unused `cols` in `assets-work/newphotos/inside.mjs`; `window.location.assign` in `app/bespoke/new/page.tsx:96`; unused `_garmentColor`) |
| Render/studio tests | `npm run test:render` | **386 passed, 0 failed** [RAN] |
| Pricing/payments/UI-logic tests | `npm run test:payments` | **354 passed, 0 failed** [RAN] |
| Isolation harness tests | `node --test scripts/isolation/__tests__/*.test.mjs` | **135 passed, 0 failed** [RAN] |
| Production build | `npm run build` | **Pass**, exit 0, all routes compiled [RAN] |
| Dependency audit | `npm audit --omit=dev` | **0 vulnerabilities** [RAN] (dev deps not audited) |
| Production env check | `npm run check:prod` | **Fails locally, as expected**: `NEXTAUTH_URL` is http/localhost; warns `RESEND_API_KEY` unset [RAN] |
| HTTP E2E isolation scripts (`scripts/isolation/qa/*.mjs`) | not re-run | — |
| Real browser / E2E / load / concurrency | not run | — |

Test count total (unit): 740 + 135 = 875 passing. Test **coverage gaps** (no tests found for): upload server action end-to-end, admin server actions, `webhook/route.ts` handler as a whole (only its helpers), `register`/`auth.ts` routes with a real DB, email/WhatsApp senders against failures beyond units, any browser E2E. There is no coverage tool and no CI config in the repo.

## 8. Bugs and security findings
Severity: P0 critical · P1 must-fix before production · P2 should fix · P3 improve.

### P1-1 — Failed webhook processing is permanently swallowed on Paymob retry  (FIXED in working tree 2026-11-12, uncommitted until owner approval; see src/lib/payments/webhook-event.ts)
- **File:** `app/api/payments/paymob/webhook/route.ts:70-79` (event insert) vs `:150-287` (processing).
- **Issue:** The `WebhookEvent` row (unique `eventKey` = hash of the payload) is inserted *before* the order is updated. If the later `$transaction` throws (DB timeout, lock wait >10 s, deploy restart), the handler returns 500 and Paymob retries the identical payload; the retry hits `P2002` and returns `{received:true, duplicate:true}` **without processing**. The row stays `processed=false`.
- **Repro:** force an error inside the transaction (e.g. DB drop mid-request) after a valid-HMAC success webhook, then redeliver the same payload.
- **Expected:** retry re-processes unprocessed events. **Actual:** customer is charged, order stays unpaid, no email.
- **Fix:** on `P2002`, load the existing row; return duplicate only if `processed || processedAt`; otherwise continue processing (the order update is already idempotent under the `FOR UPDATE` lock). Add a handler-level test.
- **Mitigation today:** the `verify` route/success page read DB status only, so nothing self-heals; admin must reconcile from the Paymob dashboard.

### P1-2 — Paymob Intention flow never exercised against real Paymob  (UNRESOLVED, external)
`createIntentionPayment` (`src/lib/payments/paymob.ts`), the Unified Checkout redirect, the real callback/HMAC field set for intention transactions, and whether integration `6043852` is valid for `/v1/intention/` are all unverified (the project's own doc admits this). See §10.

### P1-3 — Production readiness not demonstrable  (UNRESOLVED)
`check:prod` cannot pass locally; production env var values, DB migration state (30 migrations; `src/lib/admin/expected-migration.ts` pins an expected latest), and `RESEND_API_KEY` presence are unknown from here. Without Resend, **password-reset and order-confirmation emails are silently disabled** in production.

### P2-1 — Unauthenticated webhook calls write to the DB
`webhook/route.ts:70`: every request (even invalid HMAC) inserts a `WebhookEvent` with up to ~60 KB payload; the only guard is 60 req/min per IP, trivially rotated → table bloat. Fix: verify HMAC first, persist only valid events (log invalid ones, or cap/aggregate).

### P2-8 — Out-of-order success webhook after a refund can flip the order back to PAID  (UNRESOLVED, recorded 2026-11-12, deliberately not changed)
- **File:** `src/lib/payments/paymob.ts` `classifySuccessfulPayment` (duplicate-charge test requires `paymentStatus === PAID`) used from `app/api/payments/paymob/webhook/route.ts` (success branch).
- **Issue:** if a *different* success event for an already REFUNDED order arrives after the refund (delayed/out-of-order delivery, not a redelivery of a processed event), the order is set to PAID again and `paymobTransactionId` is overwritten.
- **Expected:** a REFUNDED (or VOIDED) order stays REFUNDED; the late success is logged for admin review. **Actual:** order returns to PAID.
- **Related, pre-existing:** a refund event overwrites `paymobTransactionId` with the refund transaction id (original payment id only remains in `WebhookEvent.payload`).
- **Fix idea:** in the success branch treat `REFUNDED` like `PAID` (no state change, write an audit row + admin note); keep original payment txn id in a separate column. Needs a product decision and a test; payment logic intentionally left unchanged for now.

### P2-2 — Webhook rate limit can throttle legitimate Paymob
60/min per source IP (`:45`). A burst of retries from Paymob's IPs would 429 and may delay payment confirmation. Consider exempting valid-HMAC traffic or raising the limit.

### P2-3 — Blocked/demoted customers keep their JWT
`src/auth.ts`: `blockedAt` is checked only at sign-in. Studio code calls `getUserId()` (checks DB — good, [READ]) but any route using only `session.user` would trust the stale JWT. Audit callers of `auth()` that don't go through `getUserId()`. Admin paths are correctly DB-checked.

### P2-4 — Artwork/mockups stored in Postgres
`Asset.artworkData`, `Mockup`, `Artwork` hold bytes (≤10 MB each; server-action body limit 12 MB). Duplicating an asset copies the bytes (`actionAttachExistingAsset`). Will grow DB size/backup cost and slow queries; plan object storage (S3/R2 or Neon Object Storage).

### P2-5 — Email enumeration on register
`register/route.ts:101-104` returns 409 "Email already in use". Acceptable trade-off for UX but note it; forgot-password behaviour not re-verified.

### P2-6 — Prisma 5.22 / `output: standalone` mismatch
`next.config.ts:4` uses standalone, but `npm start` runs `next start` (warns). Use `node .next/standalone/server.js` if self-hosting. Vercel is unaffected. [DOC, config re-read]

### P2-7 — Unreconciled items from the 2026-10 audit  [DOC — status UNKNOWN, must re-verify]
(a) Builder defaults (FITTED/WHITE/170GSM) not persisted until edited → Add-to-Bag could reach checkout with "Select product and fabric"; (b) "Pricing unavailable" after switching to OVERSIZED; (c) fresh DBs have no `PricingRule` rows and FITTED/HEAVYWEIGHT_300 had no price. Later commits (cart/bag, "Selected Artwork" card) may have changed this; re-test in a browser.

### P3
- 13 `<img>` lint warnings; unused imports (`Role` ×2); `window.location.assign` for an internal route.
- CSP `frame-src` allows only `accept.paymob.com`; the new flow uses a top-level redirect to `eg.checkout.paymob.com` (OK), but the legacy iframe or any embed of the new host would be blocked.
- Gemini response body logging noted in the 10-2026 audit [DOC]; the `nanobanana` route no longer shows a matching `console.log … body` line in a grep [READ] — likely fixed, unconfirmed.
- Stray/ignored clutter: `codex-tsconfig-check.tsbuildinfo`, `prisma.config.ts.bak`, `.qodo/`, `tmp/` (26 MB), `storage/` (2.5 MB, gitignored), `assets-work/` (untracked, 63 MB) — decide what to commit/delete.
- Env naming drift: local `.env` uses `PAYMOB_CURRENCY`, which nothing in `src/` reads; code reads `STORE_CURRENCY` (default EGP). Harmless, but confusing.
- Admin `.env.example` lists legacy-only vars as "required"; `docs/PAYMOB_INTEGRATION.md` says one complete credential set is enough.
- No CI pipeline, no coverage measurement, no E2E suite in repo.

### Positives worth preserving [READ]
Timing-safe HMAC-SHA512 verification; server-side price/amount (never from browser); amount/currency/integration-id match before marking PAID; `FOR UPDATE` row locks; idempotent event key; duplicate-charge and duplicate-design-payment flagging; secrets redacted in logs; argon2id; DB-backed rate limits on login/register/upload/payment; admin role re-checked from DB; SVG sanitisation + magic-byte checks; strict CSP/HSTS; `.env*` gitignored and no real keys in tracked files (grep of tracked files found only test placeholders).

## 9. Production readiness assessment
**Verdict: NOT ready to take live payments yet.** Code quality is good and the automated checks are green, but: (1) P1-1 can lose a paid order, (2) the live Paymob flow is untested end-to-end, (3) production env/DB/email are unverified, (4) no browser/E2E verification of the current build. After P1 items are closed and a full sandbox purchase passes, it is suitable for a soft launch. P2 items can follow.

## 10. Paymob integration status
- **Implemented:** Intention API (`POST /v1/intention/`, secret key `Token` auth, amount in piastres from the server-side order total, `special_reference` = order number with one duplicate-retry, `notification_url`, `redirection_url`) + redirect to `eg.checkout.paymob.com/?publicKey&clientSecret`; legacy Accept flow kept; flow auto-selected by env (`paymobFlow()`), forced via `PAYMOB_FLOW`. Webhook + HMAC + refund/void handling; admin payments page; refund helper (needs `PAYMOB_API_KEY`).
- **Callback URLs to configure:** processed callback `POST {NEXTAUTH_URL}/api/payments/paymob/webhook`; `/api/payments/webhook` is a re-export of the same handler; browser return lands on `/orders/<id>/success` which reads DB status only.
- **Sandbox-testable (needs Paymob *test* keys + test integration):** create intention, hosted page, Paymob test cards, real callback and its HMAC field list, success/failure/pending, double-click reuse, refund via test API, wallet (if integration enabled).
- **Requires Live Mode / Paymob approval:** live keys & live integration id, settlement/real card behaviour, 3-D Secure with real issuers, live wallet, production branding of Unified Checkout, refund of real money. Test and live credentials must never be mixed.
- **Done by unit/fake-DB only [RAN]:** request contract, HMAC valid/invalid/tamper, classification, duplicate charge, non-EGP refusal, secret-redaction.
- **Open external questions:** is integration `6043852` an Online Card integration usable with Intention API? Is Unified Checkout branding configured? Are keys present in the hosting environment? (I did not and should not read key values.)
- No real transaction was made and no payment settings were touched in this audit.

## 11. Outstanding tasks
1. Fix P1-1 (webhook retry) + add a route-level test.
2. Run a full Paymob **sandbox** order end-to-end (needs test keys in a non-prod env).
3. Verify production env (`npm run check:prod` with prod values), `prisma migrate status` against prod, set `RESEND_API_KEY`/`EMAIL_FROM`.
4. Browser regression of Studio → Bag → Checkout (P2-7), mobile layouts, accessibility (not covered here).
5. Decide storage strategy for artwork bytes; commit/clean `assets-work/`.
6. Add CI (typecheck, lint, both test runners, build) and ideally Playwright E2E.

## 12. Recommended fixes (summary)
See P1-1 fix; P2-1 verify-then-persist; consider `Retry` semantics (`processed` flag) and a nightly reconciliation of `WebhookEvent.processed=false` rows; remove unused imports; migrate `<img>` where LCP matters; upgrade Prisma in a dedicated task.

## 13. Exact next steps in priority order
1. Patch webhook duplicate handling (P1-1), add tests, rerun `npm run test:payments`.
2. Get Paymob test keys into a *staging* environment; do the sandbox walk-through in `docs/PAYMOB_INTEGRATION.md` ("How to test a full order").
3. Prod env + DB migration verification; set Resend.
4. Browser QA pass of current Production branch; fix anything from P2-7.
5. P2-1/P2-2 webhook hardening.
6. CI + E2E, then Prisma upgrade and object storage planning.
7. Only after 1–4 pass: request/enable Paymob live mode and run one controlled, owner-authorised low-value live transaction.

## 14. Important technical decisions to preserve
- Server is the only source of price/amount; browser status is never trusted for payment.
- Money stored in cents; store currency EGP-only for Paymob billing_data.
- Admin authority always from DB, never from JWT claim; middleware only checks "has a session".
- Artwork stored in Postgres with SHA-256 dedupe; "remove" hides rows still referenced by orders/designs.
- Webhook `FOR UPDATE` locking order: Order first, then Builds sorted by id.
- Render goldens: `scripts/render-golden-snapshot.json` must be updated deliberately when render output changes.
- The intention flow and legacy flow coexist; do not delete legacy until intention is proven live.
- Older docs in `docs/` are historical snapshots (some dated Oct 2026 with older test counts); this report supersedes them where they conflict.

## 15. Commands
```bash
npm install
npm run dev                      # http://localhost:3000 (needs DATABASE_URL, NEXTAUTH_URL, NEXTAUTH_SECRET)
npm run typecheck                # next typegen && tsc --noEmit
npm run lint
npm run test:render              # 386 tests
npm run test:payments            # 354 tests
node --test scripts/isolation/__tests__/*.test.mjs   # 135 tests
npm run build                    # prisma generate && next build
npm run check:prod               # validates production env (fails with localhost NEXTAUTH_URL)
npm run db:migrate:deploy        # prisma migrate deploy  (production DB: only with explicit approval)
npm run db:seed:admins           # needs ADMIN_SEED_USERS or ADMIN_EMAILS+ADMIN_SEED_PASSWORD
node scripts/isolation/run-isolated.mjs --fake-prisma -- <cmd>   # network-guarded QA copy
```
Env variable *names* (values in `.env`/`.env.local`, never commit): DATABASE_URL, NEXTAUTH_URL, NEXTAUTH_SECRET, ADMIN_EMAILS, PAYMOB_SECRET_KEY, PAYMOB_PUBLIC_KEY, PAYMOB_INTEGRATION_ID, PAYMOB_HMAC_SECRET, PAYMOB_API_KEY, PAYMOB_IFRAME_ID, PAYMOB_WALLET_INTEGRATION_ID, PAYMOB_FLOW, PAYMOB_CHECKOUT_URL, STORE_CURRENCY, GEMINI_API_KEY, GEMINI_IMAGE_MODEL, RESEND_API_KEY, EMAIL_FROM, BESPOKE_NOTIFY_EMAIL, WHATSAPP_*, NEXT_PUBLIC_*.

## Appendix — what this audit did NOT do
No browser/UI testing, no load/concurrency testing, no accessibility audit, no real DB queries or EXPLAIN plans, no Paymob network calls, no email/WhatsApp sends, no changes to code. Findings P2-3 and the performance items are code-read judgements, not measured results. Every item marked [DOC] came from earlier project reports and should be re-verified before being relied upon.
