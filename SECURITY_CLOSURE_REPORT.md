# Security closure report (Paymob test mode; no secret value appears in this file)

| # | Check | Result |
|---|---|---|
| 1 | Secret sweep: repo (app, src, e2e, scripts, db-tests, docs, tmp, storage, .next, .bak, root files), 258 e2e result/report files with every trace zip opened, 89,518 files in scratchpads, isolated app copies, /tmp and session transcripts, 248 git revisions + 2 stashes | 0 hits (the values exist only in the git-ignored `.env.local`, untouched since 19 Oct) |
| 1b | Earlier finding: the real PUBLIC key sat in 6 traces of a mistaken run (deleted), and checkout URLs (public key + client secret) sat in throw-away Postgres data dirs from sandbox runs. 11 stale dirs deleted. Cause: my `pkill -f "db-tests/pg/start.mjs"` never matched (the launcher runs as `node start.mjs`), so every launcher of the session kept running and no shutdown cleanup ran. | Fixed: launcher shutdown now stops postgres (pid-file fallback) and always deletes its directory (verified: gone in 2 s); all old launchers, postgres and dirs removed; nothing left running |
| 1c | CI / backups: there is no CI configuration in the repo; the only backup-type file is `prisma.config.ts.bak` | scanned, clean |
| 2 | QA routes (all `/api/qa-sim/*` incl. `paymob-mode`) in production builds | absent from a build without the overlay: every method 404 (4/4); overlay present but switch off: every exported method 404, other methods answered by Next (405/204) with no body (4/4); the source tree has no such route and nothing reads the switch |
| 3 | `E2E_PAYMOB_SANDBOX` cannot be set by mistake | set nowhere (no env file, script or CI). Refused in BOTH directions by `e2e/global-setup.ts`: flag on an ordinary server -> REFUSED (exit 1); sandbox server without the flag -> REFUSED (exit 1); a server that looks live is refused outright. Sandbox runs have traces off in the config |
| 4a | Ordinary suite on the ordinary server (production build) | 240 passed, 0 failed, 26 skipped, 0 retries (26.2 min) |
| 4b | Sandbox spec + redaction spec on the authorised sandbox server (flag set) | 14 passed (9 sandbox + 5 redaction), 0 trace files |
| 5 | Re-scan of all reports and traces after those runs | 0 hits |
| 6 | API key / refund / `.env.local` | API key never passed to any run, no refund executed, `.env.local` unchanged |
| 7 | Paymob / webhook logic | unchanged |

Skipped (26): 18 sandbox tests on the ordinary server (by design), 6 QA-exposure checks (they run on the two dedicated servers, see 2), 2 old Paymob placeholders.
Operational rule: stop the test database with SIGTERM to its launcher (`pkill -TERM -f "node start.mjs"`) and check that no `tgfm-pg-*` directory is left in the system temp folder.
