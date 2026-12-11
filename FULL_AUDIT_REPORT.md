# TGFM Full-Project Audit — 2026-11-13

Branch `Production`, HEAD `fb3ddfc`. Nothing was committed, pushed, deployed or written to any database.
Status labels: VERIFIED (actually run / read), FAILED, BLOCKED, NOT TESTED.

## 0. Verdict: NOT READY FOR PRODUCTION
Reasons: Paymob Intention/Unified Checkout has never run against Paymob (even sandbox); production env/migrations/Resend unverified; no DB-backed or E2E testing was possible; known P2 payment-state bugs open. Code quality and automated-test health are good.

## 1. Automated results (all VERIFIED, run this session)
| Check | Result |
|---|---|
| `tsc --noEmit` | pass |
| `npm run lint` | 0 errors, 18 warnings (13 `<img>`, 3 unused vars, 1 `window.location.assign`, 1 in untracked `assets-work/`) |
| `npm run test:render` | 386/386 |
| `npm run test:payments` | 365/365 (was 354 — webhook-event tests added since) |
| `node --test scripts/isolation/__tests__` | 135/135 |
| `npm run build` | pass (all routes listed, Proxy/middleware present) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` (incl. dev) | 12: 4 high (`zod`, `js-yaml`, `brace-expansion`, `browserslist`), 8 moderate — all transitive, dev-tooling chain; `zod` is the only one to check whether it reaches runtime |

Coverage: no coverage tool exists (custom runners, no Jest/Vitest/c8). Coverage % = NOT MEASURED. Areas with tests: pricing, render, Paymob contract/HMAC, webhook-event claim logic, rate-limit core, UI logic, isolation harness. Areas with NO tests: the webhook route handler itself (only the claim helper and Fake-Prisma QA), auth routes, admin actions, file-serving routes (IDOR), email, orders history, wishlist, bespoke, any component/E2E.

## 2. Area-by-area
| # | Area | Status | Notes |
|---|---|---|---|
| 1 | Pages/routes | VERIFIED (unauth GET only) | 38 routes probed against `next start`: public pages 200, protected pages redirect correctly (`/orders`, `/admin/*`, `/api/admin/me` → login), unknown → 404, wrong method → 405. Authenticated pages NOT TESTED. |
| 2 | Auth | Code-reviewed; flows BLOCKED | argon2id, login limit (ip+email, 10/10min), register 5/10min, forgot-password generic reply + per-email limit, single-use hashed reset tokens, blocked users excluded. No live login/registration run (needs DB). |
| 3 | Store/build/cart/checkout | BLOCKED | Needs writable DB. Pricing/totals logic covered by unit tests only. |
| 4 | Orders | Code-reviewed; BLOCKED live | `/api/orders/create` is a 410 stub; orders created in create-intent (row-locked). |
| 5 | Payments | Unit/contract + fake-DB only | HMAC, amount/currency/integration checks, FOR UPDATE, duplicate-charge flag, retry-after-failure fix all present in code. Real Paymob sandbox: BLOCKED. Refund/failed flows: unit only. |
| 6 | Admin | Guards VERIFIED by code + unauth probe | Every `app/api/admin/**` route calls `getAdminUser`; every admin action file has admin checks; middleware rejects missing session; role re-read from DB. Admin UI behaviour NOT TESTED. |
| 7 | Database | Schema/migrations not executed | No local Postgres/Docker. `.env` DATABASE_URL points to a hosted Neon DB (identity unknown) — I deliberately did not run any write flow. `prisma migrate status` NOT TESTED. |
| 8 | Security | See §4 | |
| 9 | Email (Resend) | NOT TESTED | No `RESEND_API_KEY` locally; code records failures (`recordEmailFailure`) and confirmation is idempotent per order. |
| 10 | UI/UX | Partial | Home desktop+375px viewed: no horizontal overflow, no console errors (2 preload warnings). Other pages, tablet, a11y tooling NOT TESTED. |
| 11 | Performance | Partial | See §5. |
| 12 | Prod readiness | See §6 | |

## 3. Prioritised bug / risk list
### Critical
None found by code review. (Cannot be excluded for flows BLOCKED above.)

### High
- **H1 — Paymob Intention/Unified Checkout unproven.** Never run against Paymob; callback HMAC format for intention transactions and integration id compatibility unverified. BLOCKED (needs sandbox keys).
- **H2 — Production readiness unproven.** `check:prod` fails locally (expected); prod env values, 30-migration state, and `RESEND_API_KEY` (password-reset + order-confirmation silently off without it) unverified.
- **H3 — Out-of-order success webhook after a refund can flip REFUNDED → PAID** (`classifySuccessfulPayment` + success branch). Refund events also overwrite `paymobTransactionId`. Previously recorded; still present in `webhook/route.ts`. Payment logic untouched per audit rules.

### Medium
- **M1 — Webhook persists a `WebhookEvent` row (up to 60 KB payload) for every request including invalid-HMAC ones** before verifying the signature (`webhook/route.ts`, `claimWebhookEvent` runs before the `validSignature` check). Table bloat/abuse; rate limit is only 60/min/IP.
- **M2 — Webhook rate limit (60/min/IP) could 429 a Paymob retry burst** (all Paymob traffic shares few IPs).
- **M3 — JWT stays valid after a user is blocked** (only sign-in checks `blockedAt`); admin paths and `getUserId()` re-check DB, but any `auth()`-only path trusts the token (e.g. `/api/payments/paymob/verify`, mockup/AI routes use session id/role claim). Note `mockups/nanobanana` and `mockups/print` use `session.user.role === ADMIN` from the stale JWT claim (demoted admin keeps that access until JWT expiry).
- **M4 — Account enumeration via `/api/auth/register`** returns 409 "Email already in use." (forgot-password is correctly generic).
- **M5 — Rate-limit identity is `x-forwarded-for` or the shared string `"unknown"`.** Safe on Vercel; on any other host/proxy missing the header all users share one bucket (and rate limiter fails OPEN on DB errors by design).
- **M6 — Artwork/mockup bytes stored in Postgres** (`Asset.artworkData`, `Artwork.data`) — growth/backup cost; also files served from DB per request.
- **M7 — Older-report items unverified:** Builder defaults not persisted → "Select product and fabric"; "Pricing unavailable" after switching to OVERSIZED; fresh DB lacks PricingRule rows. BLOCKED (need DB).
- **M8 — AI mockup endpoint is reachable by guests** (limit 20/10 min per IP) → Gemini cost exposure if IPs are rotated.
- **M9 — No CI, no E2E, no coverage measurement.**

### Low
- L1 — 13 `<img>` instead of `next/image` (LCP); unused `Role` imports (`app/api/payments/paymob/verify/route.ts:1`, `app/orders/[orderId]/success/page.tsx:3`); `window.location.assign` in `app/bespoke/new/page.tsx:96`.
- L2 — Home page has no `<h1>` and 4 images with empty `alt` (a11y/SEO).
- L3 — `.env` defines `PAYMOB_CURRENCY`, which the code ignores (`STORE_CURRENCY` is used). Config confusion risk.
- L4 — `npm start` vs `output: "standalone"` warning; Prisma 5 is two majors behind.
- L5 — Repo clutter: `tmp/`, `.qodo/`, `.payments-test-build/`, `.render-test-build/`, `prisma.config.ts.bak`, `codex-tsconfig-check.tsbuildinfo`, tracked `.DS_Store`?, untracked `assets-work/`, handover MDs.
- L6 — CSP uses `'unsafe-inline'` for scripts (needed by Next inline bootstrap; nonce-based CSP would be stronger).
- L7 — `/legal/terms` first request took 5.9 s (cold DB/ISR); `/api/health/ready` ~1 s.
- L8 — `/bag`, `/checkout`, `/wishlist`, `/studio/projects/new`, `/bespoke/new` return 200 to anonymous users (client-side gating); confirm they show a sign-in prompt and no data (NOT TESTED).

## 4. Security findings
VERIFIED by reading code: security headers present (CSP, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy); `poweredByHeader` off; secrets files (`.env`, `.env.local`) are git-ignored and not tracked (only `.env.example`); file-serving routes enforce admin/owner/build access and sandbox CSP; register uses a serializable transaction so ADMIN_EMAILS can't mint multiple admins; reset tokens hashed + single-use; webhook enforces HMAC, amount, currency, integration id, row locks; health endpoint hides missing-env detail from non-admins; admin routes double-guarded.
Not verified: CSRF on server actions (relies on Next's Origin check — not tested), XSS in user-supplied fields (SVG upload sanitiser `svg-safety.ts` exists, not fuzzed), SQL injection (raw queries seen use tagged templates → parameterised), live authorization-bypass attempts (need DB + sessions), dependency scan beyond `npm audit`.
Local secrets note: `.env`/`.env.local` contain real-looking keys (Neon URL, Gemini, Paymob). Not a repo leak, but rotate if this machine/folder is shared or ever synced; confirm Paymob keys there are TEST keys (names only inspected; values not read).

## 5. Performance
Build passes; per-route bundle sizes were not captured in the output tail (NOT MEASURED). Public pages respond in 8–80 ms from static cache. Slow-query analysis, load test, Lighthouse: NOT TESTED.

## 6. Production readiness checklist
- Env vars: `check:prod` NOT RUN against prod values (BLOCKED). Needs `NEXTAUTH_URL` https, `RESEND_API_KEY`, Paymob live set, `PAYMOB_HMAC_SECRET`.
- Migrations: `prisma migrate status` against prod NOT TESTED (30 migrations, latest `20261105120000_wishlist_full_design`).
- Logging: console only; no error tracker/alerting found. Backups: depends on Neon plan — unverified.
- Webhook failure visibility exists via `/admin/payments` (WebhookEvent.errorMessage).

## 7. Tests blocked (and what unblocks them)
| Blocked | Needs |
|---|---|
| Registration/login/logout/session/password-reset live flows | Disposable local or Neon *branch* Postgres (not prod) + `prisma migrate deploy` |
| Studio → Bag → Checkout → Order, order history, admin write actions, RBAC bypass attempts | Same + seeded admin/user |
| Paymob Intention, legacy iframe, real webhook HMAC, failed/refunded payments | Paymob **sandbox/test** keys + public staging URL for callbacks |
| Email templates/delivery | Resend test key + verified sender |
| Gemini AI mockup | Test key (cost) |
| Responsive/a11y sweep of authenticated pages, Lighthouse, load test | Working DB-backed staging |
| Prod env/migration/backup review | Read-only access to prod config (owner) |

## 8. Recommended next steps (in order)
1. Provision a throwaway Neon branch (or Docker Postgres) and a staging URL; run migrations; rerun this audit's BLOCKED rows.
2. Paymob sandbox walk-through (H1).
3. Fix M1 (verify HMAC before persisting; truncate payload) and decide on H3 — both need your approval since they touch payment logic.
4. Fix M3 (re-check DB role/blocked in AI mockup routes), M4.
5. Add CI (`tsc`, lint, three test suites, build) and a minimal Playwright smoke test.
6. Run `check:prod` + `prisma migrate status` against production config.
