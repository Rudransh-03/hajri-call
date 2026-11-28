# Agent A (Core & data): decisions

## Schema (src/db/schema.ts, migration v1 = PRAGMA user_version 1)
- **`phones` key is `(number, worker_id)`, not `number`.** The spec's `number PRIMARY KEY` makes E19 ("family of 3 on one phone") and the F1 cap impossible. Added `phones.pending` for §4.5 step 6 links.
- Additions: `calls.session_json`; `workers.current_site_id`, `current_contractor_id`, `current_work_type` (site named at onboarding, before any entry); `app_meta(key, value)` (demo clock offset `clock_offset_ms`); `do_not_call(phone, created_at)`; `contractor_confirmations(…, answer 'yes'|'disputed')`; `contractor_phone_claims(contractor_id, worker_id, phone)` (who named which number, F8); extra indexes.
- `state_rules` and `referral_sources` are reference data, inserted on every open (also when `HAJRI_SKIP_SEED=1`). Referral ids: `ngo_patna`, `cement_meet`, `coworker`. An unknown state uses the conservative `contractor_certificate` layout.

## DB open (src/db/index.ts)
- Lazy singleton. If `DATA_DIR` isn't writable, it falls back to `os.tmpdir()/hajri-call/hajri.db`, then to `:memory:`, so the app always boots. Seed errors are logged, never thrown.
- The Docker runner runs as root so a `./data` bind mount owned by any host uid stays writable.

## Trust (src/domain/trust.ts)
- Co-worker confirmation: the site must be established (F4) and ≥ 2 co-workers besides the worker must have the same site_id, week_start and work type (F7). Each must be independent of the worker **and of each other** (two people on one phone count once).
- Established = a greedy set of ≥ 3 mutually independent workers with entries at the site, plus entries in ≥ 2 distinct weeks. When `established` flips, every week of that site is re-levelled.
- Closed cluster (F5) = the worker plus everyone who ever shared a site-week with him, where ≥ 3 members share only with each other, all have the same non-null referral source, and all joined within 7 days.
- Voice independence compares the stored voiceprints directly (cosine ≥ 0.75), so it works while the sidecar is off.
- Deleted workers no longer confirm anyone; their own entries stay (anonymised).
- contractor_confirmed needs a 'yes' row from the **entry's own contractor**, whose phone is trusted (named by ≥ 3 mutually independent workers and not any worker's phone).

## Fraud (src/domain/fraud.ts)
- Done: F1, F2, F5, F6, F8, F10, plus F12 (`logAccess` → code opened from > 5 IPs). F14 followed; F11 and F13 are on the roadmap.
- F8 raises `contractor_unverified` only when the named number is a worker's own phone. A number named by < 3 workers is simply not trusted yet (otherwise every new contractor would be flagged).
- Flags are de-duplicated (an identical open flag isn't raised twice), except blocked sign-ups, which are logged on every attempt.

## Effects (src/domain/effects.ts)
- Each effect runs in its own transaction; a failure becomes `{ ok:false, message }` and never throws.
- saveEntry voids (`status='void'`) the old rows for the worker-week instead of deleting them. A 0-day week stores one 0-day row. Site/contractor names match exactly after normalisation (lowercase; filler words like "wali/site" and "ji/thekedar" dropped). A site matches within the worker's district; a contractor matches at that site, then in the worker's history, else a new record (E14). `data` = `{ entryIds, countedDays, levels }`.
- createWorker refuses ages outside 18–60 (E17/E18) and clears a do-not-call mark (fresh consent).
- `linkPhone 'active'` deactivates the worker's other numbers; `'pending'` sets worker status `pending_merge`.

## Declarations (src/domain/declaration.ts)
- Generation requires eligibility in that state (age 18–60, ≥ 90 counted days per the state rule). Otherwise `DeclarationError('not_eligible')`, and the route returns 409.
- Same content while a code is still valid → the same code (E34). F10: refused if a possible duplicate already has a declaration.
- Extra exports for agent C: `getDeclaration(code)` (case-insensitive; returns `expired`), `listDeclarations(workerId)`, `logAccess(code, action, ip, ua)`, and the `DeclarationSnapshot` type.

## Repo extras (beyond the contract)
- `getSite`, `getContractor`, `getActivePhone` (full number; for the worker page/declaration only), `isDoNotCall`, `dueCalls(before)`, `setScheduleStatus` (for agent D's scheduler).
- `listWorkerSummaries` orders oldest first; Ramesh is the earliest seeded worker. `near90` = 60–89 days. `findWorkerByPhone` on a shared phone returns the earliest-linked active worker.
- `EntryView.siteName` / `contractorName` prefer the Latin name; `KnownSite.siteName` is as spoken (Devanagari for seeded sites) and `siteNameLatin` is the Latin.

## Seed (src/db/seed.ts)
- 10 workers. Ramesh: 84 days (39 self, 28 co-worker, 17 contractor-confirmed), weeks −16…−2.
- Suresh and Ali: current-week Bailey Road chunai entries.
- Irfan: 96 days with a declaration.
- Family phone `+917654321098`: Lalan, Deepak and Pooja, plus a blocked 4th sign-up (F1).
- Manoj and Rajesh share a voiceprint (F2, so Danapur isn't established). Deepak named a worker's phone for Ansari (F8).
- Seeded calls carry the STT source `typed`.

## Docker
- **Lockfile:** `npm ci` fails on node:22 (npm 10.9) because the lockfile was written by npm on Node 20: it rejects the optional peer `fdir → picomatch`. The Dockerfile uses `npm ci --legacy-peer-deps`, which installs exactly the same versions. **Orchestrator:** regenerating package-lock.json with npm ≥ 10.9 would allow plain `npm ci`.
- The runner explicitly copies `better-sqlite3`, `bindings` and `file-uri-to-path`, and the build fails early if the native module can't load.
- `VOICEMATCH_URL` defaults to `http://voicematch:8000` in compose. Without the `voice` profile the health check fails in ≤ 800 ms and shows "Service off".
- Type errors still fail `next build` (no `ignoreBuildErrors`). `.dockerignore` excludes `tests/` and `scripts/`, because Next type-checks everything in tsconfig's `include`, and an in-progress test must not break the judges' `docker compose up`.

## Requests to other agents
- **C:** use the `/api/demo/*` responses as documented. `contractor-yes` also returns a `message`, which explains 0 upgrades (no consent, untrusted phone, or nothing logged this week). The `coworkers` demo creates "Vinod Kumar (demo)" and "Aslam Khan (demo)".
