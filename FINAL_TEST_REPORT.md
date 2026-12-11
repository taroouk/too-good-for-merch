# TGFM final test report (outside Paymob)

Everything ran against an isolated local PostgreSQL, a local Gemini stand-in and a macOS-sandboxed copy of the tree. No production database,
no real Gemini, no Paymob call, no payment test. Nothing committed, pushed or deployed. No Paymob / payment / webhook file was modified in this work.

## Playwright on the Production build (final source, retries off, traces on)
| Run | Result |
|---|---|
| Full suite, desktop + mobile (238 tests) | **230 passed, 0 failed, 8 skipped**, 0 retries, 0 helper-retries (27 min) |
| place-race x10, desktop + mobile | 20/20 |
| crop + attach-asset + journey (uploadAndPlace, Add to bag) x5, desktop + mobile | 180/180 |
| QA routes absent from the build / present but switch off | 4/4 and 4/4 |
Skipped: 2 Paymob Sandbox (not allowed), 6 QA-exposure checks (they run on the two dedicated servers above).

## Other stages
tsc clean | lint 0 errors (19 old warnings) | `npm run build` OK | payments unit 445/445 | render 386/386 | isolation 139/139 | DB tests (real PostgreSQL) 14/14 |
Route QA on the fake database 15 parts, 0 failures (site-sweep 203 pass + 1 "BLOCKED(500)": reset-password needs a table the fake DB lacks) |
Route QA on real PostgreSQL 16 parts, 0 failures (site-sweep 204/204, password-reset 18/18, repeated 4x on one server).

## The three Admin Actions (kept, with their tests): e2e/tests/admin-unwired-actions.spec.ts, 4/4 desktop + mobile
setCustomQuoteAction, clearCustomQuoteAction, updateDisplayCurrencyAction: admin succeeds and the stored data is exact; guest, customer, blocked
customer and demoted admin are sent to /admin/login and nothing changes; every bad input is refused with its message and leaves the data identical
(no partial write). Static guard test: every exported admin action starts with requireAdmin().

## Fixed in this phase (each with a regression test)
Place-it/upload-finish race (BuilderClient), admin order export 500s, duplicate attach copies, silent attach failure, password-reset rerun isolation,
test races (sign-out poll, reload streaming, networkidle on prod builds, admin replay recorder).

## PASS / FAIL / FLAKY / BLOCKED / NOT TESTED
- PASS: everything above. FAIL: none. FLAKY: none (0 retries in the final runs).
- BLOCKED: Paymob Sandbox and any real payment.
- NOT TESTED (never run, by design or no access):
  - **real Gemini API** (only the local stand-in; real model output, quotas, latency and error shapes are unverified)
  - **Resend / real e-mail delivery** (mail is logged, never sent)
  - **Safari / WebKit and Firefox** (Chromium only: desktop Chrome and the Pixel 7 profile)
  - **load / stress / performance tests** (concurrency tests exist only for specific races, not capacity)
  - real Paymob, real production database, a real deployed environment, real devices, accessibility audit.

## Remaining risks
- create-intent and verify still use a raw auth() call (payment files, untouched).
- The accumulated diff against HEAD includes earlier, previously approved edits to Paymob/webhook files; none was touched in this work.
- The 3 admin actions have no UI; decide whether to wire or remove them.
