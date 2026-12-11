# Paymob review and sandbox tests (TEST MODE ONLY)

## Test mode: confirmed, never switched
- `.env.local` was only READ (last modified 19 Oct; not touched). No key, secret, HMAC or ID is printed anywhere; a scan of every log, trace, report, both diffs
  and the client bundle for the actual values found 0 occurrences.
- Secret key and public key carry the Paymob TEST markers (`egy_sk_test_…`, `egy_pk_test_…`); no LIVE marker anywhere. The integration id is proven to belong to the
  same test environment by Paymob itself (Create Intention with the test key + this integration id succeeded; a live integration would be refused).
- NOT provable offline: the legacy API key and the HMAC secret carry no mode marker. The API key was therefore NEVER passed to any run (it is also the only key
  that can call Paymob's refund API). The HMAC secret was used only to sign callbacks locally.
- The code has one Paymob API host (`accept.paymob.com`), no live endpoint, no automatic fallback of any kind; the checkout host can only be changed by an explicit env var.
- Real network contact with Paymob: only `POST /v1/intention/` on the test environment (several dozen test intentions, no card, no money, fabricated buyer data) and the plain
  reachability check of the two hosts. Nothing was sent to any other external host (network-guard log: 0 violations).

## Errors found
| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | `GET /api/payments/paymob/verify?order=<Paymob order id>` (legacy return URL) answered ANYONE, signed in or not, with the internal order id and its paid/failed state (a Paymob order id is a small sequential number, so it could be enumerated). Proven on the unfixed build, fixed, re-proven. | Low-Medium (information disclosure; the modern Unified Checkout flow does not use this route) | FIXED (`app/api/payments/paymob/verify/route.ts`) |
| 2 | Test infrastructure only: the isolation harness could not contact Paymob at all, so the real integration had never been exercised. Added `--paymob-sandbox-env` (test keys only, API key withheld, exactly one allowed host, refused with live keys or the OS sandbox). | n/a | ADDED + 7 unit tests |
| 3 | Several test races found by the production-build runs (aborted reload after signup, unbounded `networkidle` on admin pages). Test code only; each re-proven by repeats. | test only | FIXED |
No defect was found in: Create Intention, the Unified Checkout URL, the order binding, HMAC verification, success/failure/refund handling, duplicate and late deliveries, refund-before-success,
blocked-user and ownership checks, or the "never trust the browser" rule (the return page decides from the database only; forged `success=true` in the URL changes nothing).

## Observations that are not fixed (no change without proof of need)
- If Paymob creates an intention but the database write that stores its id fails, the order has no Paymob order id and a later callback for that intention would be recorded as "unresolved"
  (visible on the admin payments page) instead of applied. Rare and safe (money is not lost track of silently), but a person would have to reconcile it.
- The admin refund action calls Paymob's real refund API with the legacy API key. It was NOT executed (no real test transaction exists, and the key's mode is unknown).

## Sandbox results (real Paymob test environment + isolated local database)
`e2e/tests/paymob-sandbox.spec.ts`: **9/9 passed, three consecutive runs (27/27)**, no retries:
- the real site checkout ends with the browser sent to `eg.checkout.paymob.com` (request aborted by the guard; no Paymob page is opened by a test); order PENDING, real Paymob order id stored, one attempt bound to it
- another customer cannot start/reuse payment for the order (404); the owner's retries and 3 parallel clicks reuse the same payment link: one attempt, same Paymob order
- guest 401, blocked customer 403 (creates nothing), invalid method 400, wallet (not configured) 400, wrong approved total 409 PRICE_CHANGED, invalid address 400, missing consent refused
- a double submit of a new checkout creates ONE order, ONE attempt, ONE Paymob payment
- coming back from Paymob proves nothing: cancelled or forged `success=true` return URLs leave the order PENDING, unpaid, bag untouched
- callbacks signed with the REAL configured HMAC secret for the REAL Paymob order id: missing/wrong/short/tampered/other-secret signatures -> 401; correct success -> PAID once; same delivery again -> duplicate; second different transaction -> flagged, not applied;
  forged unsigned merchant_order_id, foreign integration id, wrong amount, unknown order -> not applied; refund -> REFUNDED; success after refund -> stays REFUNDED (audited); refund BEFORE success -> stays REFUNDED;
  failed payment -> FAILED, order not advanced, bag kept; pending transaction changes nothing; later success after a failure pays the order
Other suites after the fix: tsc, build, lint (0 errors), payments unit 445/445, render 386/386, isolation 146/146, DB tests 14/14, Route QA on the fake database 16 parts / 0 failures, Route QA on real PostgreSQL 17 parts / 0 failures
(including all 7 Paymob webhook scripts and site-sweep 204/204), full Playwright on the production build: **230 passed, 0 failed, 26 skipped, 0 retries** (256 tests, 26.6 min).
Skipped: 18 sandbox tests (this run is deliberately not the sandbox server; the mobile project is skipped on purpose), 6 QA-exposure checks (dedicated servers), 2 old Paymob Sandbox placeholders.

## What could NOT be tested (and why)
- **Paying at Paymob's test page, and the result coming back by redirect.** I will not type card numbers into a third-party payment page, and Paymob only sends its callbacks to a publicly reachable URL (the app runs on localhost). So:
  no real Paymob-originated success / failure / cancel / refund callback was ever received.
- **Paymob's own HMAC field list and ordering.** Callbacks were signed by the test with the same algorithm the app uses, so they prove the plumbing with the real secret/integration/order id, not that Paymob signs exactly the same 20 fields in the same order
  (the list in the code matches Paymob's documented one). Only a real callback can prove it.
- Real refund through Paymob (needs a real test transaction and the API key), wallet payments (not configured), card 3-D Secure behaviour, Paymob's retry timing for undelivered callbacks.

## How to finish the end-to-end test yourself (needs you, not me)
1. Start the sandbox server: `node scripts/isolation/run-isolated.mjs --qa-routes --paymob-sandbox-env .env.local ...` (see e2e/README.md), expose it through a tunnel you control (Paymob must reach `/api/payments/paymob/webhook`),
2. pay with a Paymob TEST card on Paymob's page, 3. give me the resulting webhook (or let me read the server log), and I will verify the real signature against the field list.

## Files changed in this phase
Application: `app/api/payments/paymob/verify/route.ts` (6 lines).
Test and tooling: `e2e/tests/paymob-sandbox.spec.ts` (new), `e2e/fixtures/guard.ts` (secrets redacted from diagnostics), `e2e/tests/auth.spec.ts`, `e2e/tests/responsive.spec.ts`,
`scripts/isolation/run-isolated.mjs`, `scripts/isolation/network-guard.cjs`, `scripts/isolation/__tests__/guard.test.mjs`, `scripts/isolation/__tests__/runner.test.mjs`,
`scripts/isolation/qa/overlay/app/api/qa-sim/inspect/route.ts` (test-only route, two more fields).
Not changed: `.env.local`, migrations, Print/Gemini code, any webhook/create-intent/HMAC code, any other payment file.
Diffs: `PAYMOB_PHASE.diff` (this phase only), `FINAL_APP_AND_TESTS.diff` (everything vs HEAD).

## Confirmation
Paymob stayed in TEST mode throughout; no Live credential, Live endpoint or Live mode was used or configured, and no fallback to Live exists. Live will only be touched when you ask.
