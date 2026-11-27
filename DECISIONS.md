# Decisions

Decisions and deviations from the build spec (`HAJRI_CALL_BUILD_SPEC.md`), grouped by area. Each agent records its own in `docs/decisions/<agent>.md`; this file folds them together. The source file is noted in brackets: [O] orchestrator, [A] core & data, [B] voice, [C] UI, [D] telephony, [E] quality & docs.

## Build and tooling

- **better-sqlite3 is pinned to 12.9.0.** 12.10+ ships no prebuilt binary for darwin-x64 on Node 20, and the build laptop's Node runs under Rosetta. 12.9.0 has prebuilds for darwin-x64 (Node 20) and linux arm64/x64 (Node 22, the Docker image), so nothing compiles from source. [O]
- **vite is pinned to 6.4.6** so vitest 3 runs on Node 20.11 (vite 7 needs Node ≥ 20.19). Docker uses Node 22. [O]
- **No `next/font/google`.** Fonts are self-hosted so the build and the app work offline (E41). [O]

## Architecture and interfaces

- **`src/contracts/`** holds the interfaces agreed in hour 1 (spec §20) as TypeScript types. The spec's architecture tree has no such folder; it was added so five parallel agents compile against one source of truth. [O]
- **The dialog returns `prompts: PromptOut[]`**, not a single `nextPrompt`: one turn often speaks several lines (saved → progress → goodbye). [O]
- **Session state is stored server-side** (`calls.session_json`), so a client can't skip the read-back by editing state. The browser and Twilio paths share one engine (`src/voice/engine.ts`). [O]

## Data, weeks and counting

- **`saveEntry` carries every site line for a week** and replaces that worker-week atomically, so a later call within the allowed window corrects the week instead of duplicating it. [O]

## Trust and fraud

- **Co-worker confirmation needs ≥ 2 independent co-workers besides the worker** (the conservative reading of §4.6/§9.1). It also needs an established site (F4) and a matching work type (F7). [O]

## Configuration and environment

- **`.env.example` leaves secrets blank and comments out settings that have defaults** (`PORT`, `DEMO_MODE`, `DATA_DIR`, `DB_PATH`, `HAJRI_SKIP_SEED`, `VOICEMATCH_URL`), so `cp .env.example .env` changes nothing until a value is filled in. An empty `PORT=` or `DATA_DIR=` could otherwise confuse `next dev`. [E]

## Testing

- **One scripted answer table** (`tests/integration/answers.ts`) drives the vitest integration test and the Playwright smoke test. `scripts/e2e-typed-call.mjs` keeps a plain-JS copy because it must run with no build step and no dependencies. Answers key off the LAST prompt of each turn, then off `expects`; in the browser only `data-prompt-key` is visible, so the fallback there is "haan". [E]
- **The e2e script handles re-runs without hard-coding 90.** If `countedDays` didn't rise by exactly 6, the week must already have been logged: the script derives the earlier days (`before + 6 − after`, which must be 1–7), then logs the same week again and asserts the count doesn't move. That catches double counting. [E]
- **The integration test computes its expectation with `repo.getProgress(id, { excludeWeek })` + 6**, and also asserts 84 → 90 on the fresh in-memory seed (spec §15). [E]
- **Keyless integration tests stub `fetch` to throw** and assert it was never called: a typed call with no keys must not touch the network (E41). [E]
- **The `/api/stt` test builds a `NextRequest`** (a `Request` subclass, which is what Next passes route handlers) and re-imports the route after `vi.resetModules()` for each env setup. The no-key latency assertion is < 250 ms; the contract target is < 50 ms, and the headroom is for a cold test worker. [E]
- **The `/api/stt` test pins spec §12.1**: the exact Wispr URL, `Authorization: Bearer`, `language: ["hi"]`, WAV audio, hints in `context.dictionary_context`, and that the key never appears in our response. The Sarvam fallback test mocks Sarvam's documented `{ transcript }` response. [E]
- **Playwright** runs chromium only, with one worker, because the weekly call changes shared DB state. With `E2E_START_SERVER=1` and no `BASE_URL`, the base URL becomes `http://localhost:3105` so the tests hit the dev server they started. The smoke test also checks the "Typed" STT badge on each user bubble (spec §14). [E]

## Documentation

- **README status markers:** anything not in the repo on 27 Nov is labelled "planned (28–29 Nov)" rather than described as working. [E]
