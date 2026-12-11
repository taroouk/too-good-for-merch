# NEXT_CHAT_CONTEXT — Too Good For Merch (TGFM)

Read this first. Full detail: `PROJECT_HANDOVER_REPORT.md`. Snapshot date 2026-11-12, branch `Production`, HEAD `b0d02d7`, tree clean except untracked `assets-work/`.

## What the project does
Next.js 16 (App Router) + Prisma 5.22/PostgreSQL + next-auth v4 (credentials/JWT, argon2id) custom-apparel store. Customers upload artwork, place it on a T-shirt (FITTED/OVERSIZED, 6 placements) in the Studio/Builder, get a sharp-rendered print mockup + optional Gemini AI mockup, add to a bag, pay in **EGP via Paymob**. Plus bespoke quotes, wishlist, order history, and a full admin panel. Deploy target: Vercel (`build:production`), Node 24.

## Stage
Feature-complete beta. Code health is good; **not production-ready for live payments** until the items under "Fix next" are done.

## Verified in the last audit (2026-11-12, all actually run)
| Check | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npm run lint` | 0 errors, 18 warnings |
| `npm run test:render` | 386/386 |
| `npm run test:payments` | 354/354 (includes pricing, Paymob contract/HMAC, UI-logic) |
| `node --test scripts/isolation/__tests__/*.test.mjs` | 135/135 |
| `npm run build` | pass |
| `npm audit --omit=dev` | 0 vulns |
| `npm run check:prod` | fails locally (NEXTAUTH_URL http/localhost; RESEND_API_KEY unset) — expected |

**Not tested:** real Paymob (any mode), browser/UI, mobile, a11y, email/WhatsApp, load, real-Postgres locking, admin UI writes, production DB migration state.

## Known bugs / risks (priority order)
1. **P1 — Webhook loses payments after a processing error.** `app/api/payments/paymob/webhook/route.ts:70-79` inserts `WebhookEvent` (unique eventKey) *before* the `$transaction` at `:150`. If the transaction throws → 500 → Paymob retries → `P2002` → returns `duplicate:true` without processing → paid order stays unpaid. Fix: on `P2002`, fetch row; treat as duplicate only if `processed`/`processedAt` set; else process. Add a handler-level test (none exists for the route itself).
2. **P1 — Paymob Intention + Unified Checkout (`src/lib/payments/paymob.ts` `createIntentionPayment`) never run against real Paymob.** Unknown whether integration id `6043852` works with `/v1/intention/`, and real callback HMAC for intention transactions is unproven.
3. **P1 — Prod readiness unproven:** prod env values, `prisma migrate status` (30 migrations; latest `20261105120000_wishlist_full_design`), `RESEND_API_KEY` (without it password-reset + order-confirmation emails are silently off).
4. P2 — Webhook writes a DB row for every request incl. invalid HMAC (bloat; limit 60/min/IP). Verify HMAC before persisting.
5. P2 — 60/min/IP webhook rate limit could 429 a Paymob retry burst.
6. P2 — JWT keeps working after user is blocked (only sign-in checks `blockedAt`); `getUserId()` in `src/studio/authz.ts` does check DB, admin paths check DB; audit any code using `auth()` alone.
7. P2 — Artwork/mockup bytes in Postgres (`Asset.artworkData`) → growth; plan object storage.
8. P2 — Re-verify (from older Oct report, status unknown): Builder defaults not persisted → Add-to-Bag could hit "Select product and fabric"; "Pricing unavailable" after switching to OVERSIZED; fresh DB lacks PricingRule rows.
9. P2 — Out-of-order success webhook after a refund can flip the order from REFUNDED back to PAID (`classifySuccessfulPayment`, success branch of the webhook); recorded, intentionally not changed. Also refund events overwrite `paymobTransactionId`.
10. P3 — 13 `<img>` warnings, unused `Role` imports (`app/api/payments/paymob/verify/route.ts:1`, `app/orders/[orderId]/success/page.tsx:3`), `.env` has `PAYMOB_CURRENCY` which code ignores (code reads `STORE_CURRENCY`, default EGP), `npm start` vs `output: standalone` warning, Prisma 2 majors behind, no CI/E2E, clutter (`tmp/`, `.qodo/`, `prisma.config.ts.bak`, `codex-tsconfig-check.tsbuildinfo`, untracked `assets-work/`).

> UPDATE 2026-11-12: bug #1 is fixed in the working tree (new `src/lib/payments/webhook-event.ts`, test file, route + tsconfig edits) pending owner approval/commit. Continue from "Then" below.

## EXACT NEXT TASK
Fix bug #1: edit `app/api/payments/paymob/webhook/route.ts` so a retried (P2002) event is re-processed unless it was already processed; keep the `FOR UPDATE` logic untouched; add a test (extend the Fake-Prisma QA script `scripts/isolation/qa/double-payment.mjs` or a new unit test) that simulates "transaction fails once, redelivery succeeds → order PAID, one confirmation email". Then run `npm run test:payments` and `npm run typecheck`. Show the diff before committing.

## Then
Sandbox Paymob walk-through (needs Paymob **test** keys in a staging env — ask the owner; never use live keys; no real transactions without explicit owner approval) → prod env/migration check → browser QA of Studio→Bag→Checkout on mobile → webhook hardening (#4/#5) → CI.

## Key file paths
- Payments: `src/lib/payments/paymob.ts`, `app/api/payments/paymob/{create-intent,webhook,verify}/route.ts`, `docs/PAYMOB_INTEGRATION.md` (accurate, read it)
- Auth: `src/auth.ts`, `app/api/auth/register/route.ts`, `src/lib/auth/*`, `proxy.ts` (middleware), `src/studio/authz.ts`, `src/lib/admin/auth.ts`
- Uploads: `src/actions/asset-actions.ts`, `src/lib/storage.ts`, `src/lib/svg-safety.ts`, `src/lib/artwork-limits.ts`
- Orders/pricing: `src/lib/orders/*`, `src/pricing/*`, `app/api/pricing/quote`, `app/api/bag/*`
- Studio/render: `src/studio/*`, `scripts/render-golden-snapshot.json`
- Config/health: `next.config.ts` (CSP, headers), `instrumentation.ts`, `src/lib/production-readiness.ts`, `scripts/check-production-env.mjs`, `.env.example` (names only)
- Schema: `prisma/schema.prisma`, `prisma/migrations/`
- QA harness: `scripts/isolation/` (network-guarded copy runner + Fake Prisma; only a subset of models supported)

## Implementation details to keep
- Server computes price/amount; the browser's payment status is never trusted; success page reads DB only.
- Intention flow auto-selected when `PAYMOB_SECRET_KEY`+`PAYMOB_PUBLIC_KEY` are set (`PAYMOB_FLOW` overrides); legacy iframe flow kept as fallback — don't remove.
- Webhook match: `special_reference`/merchant_order_id (order number, `-R…` suffix stripped) or Paymob order id; checks amount, currency, integration id; order row `FOR UPDATE`, then Builds sorted by id.
- EGP only; money in cents. Admin role always re-read from DB.
- Test runners are custom (no Jest/Vitest): run via npm scripts above. Update render golden snapshot only deliberately.

## Config requirements
Node 24.x; PostgreSQL; env names: DATABASE_URL, NEXTAUTH_URL (https in prod), NEXTAUTH_SECRET (≥32 chars), ADMIN_EMAILS, PAYMOB_{SECRET_KEY,PUBLIC_KEY,INTEGRATION_ID,HMAC_SECRET,API_KEY,IFRAME_ID,WALLET_INTEGRATION_ID}, STORE_CURRENCY, GEMINI_API_KEY/GEMINI_IMAGE_MODEL, RESEND_API_KEY, EMAIL_FROM, BESPOKE_NOTIFY_EMAIL, WHATSAPP_*, NEXT_PUBLIC_*. Values live in gitignored `.env`/`.env.local` — never print or commit them.

## Blockers / external dependencies
Paymob test keys + confirmation integration `6043852` supports Intention API; Paymob live-mode approval; Resend key + verified sender domain; production hosting env + DB access (owner only).

## Rules for the next assistant
Don't touch production DB/payment settings or make real transactions without explicit owner approval. Don't claim anything works unless you ran it. Keep changes minimal; preserve the architecture above. Older files in `docs/` are historical (Oct–Nov 2026) and partly outdated.
