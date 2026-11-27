# Build plan: who owns what

Hajri Call is built by five parallel agents (spec §20). Interfaces were agreed first and live in
`src/contracts/` (types only). Agents implement them and never redefine them.

| Agent | Owns (may create/edit) | Implements |
|---|---|---|
| **A: Core & data** | `src/db/**`, `src/domain/**`, `src/lib/**`, `src/app/api/health/**`, `src/app/api/demo/**`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `next.config.ts`, `tests/unit/domain/**`, `tests/unit/db/**` | `Repo`, `WeekApi`, `ClockApi`, `TrustApi`, `FraudApi`, `EffectsApi`, `ConfigApi`, `/api/health` |
| **B: Voice pipeline** | `src/voice/**`, `src/audio/**`, `src/app/api/stt/**`, `src/app/api/turn/**`, `src/app/api/call/**`, `scripts/wispr-check.ts`, `tests/unit/voice/**`, `tests/unit/audio/**` | `DialogApi`, `EngineApi`, `SttApi`, `ExtractApi`, prompts, parsers, WAV/resample |
| **C: UI** | `src/app/**` pages (not `api/`), `src/components/**`, `src/app/globals.css`, `tailwind.config.ts`, `public/**` | `/`, `/call`, `/dashboard`, `/worker/[id]` (later `/declaration`, `/csc`, `/verify`, `/demo`) |
| **D: Telephony & voice match** | `src/telephony/**`, `src/app/api/twilio/**`, `voicematch/**`, `tests/unit/telephony/**` | TwiML routes, scheduler, contractor batch call, Python sidecar |
| **E: Quality & docs** | `tests/integration/**`, `tests/smoke/**`, `playwright.config.ts`, `scripts/e2e-*.mjs`, `README.md`, `.env.example`, `DECISIONS.md` | Tests, docs, clean-clone checks |
| Orchestrator | `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/contracts/**`, `AGENTS.md` | Interfaces, integration, commits |

## Ground rules (spec §20)
- TypeScript strict. Every external call sits behind an adapter with a fallback. Never crash on a missing key.
- Only edit files you own. Need something from another area? Code against `src/contracts/` and note it in `docs/decisions/<agent>.md`.
- No new npm dependencies. Everything needed is already in `package.json`.
- Decisions and deviations go in `docs/decisions/<A|B|C|D|E>.md`; agent E folds them into `DECISIONS.md`.
- The DB opens lazily (never at import time). Pages and routes that read it are `force-dynamic`.
- No `next/font/google` or other build-time network fetches: the app must build and run offline (E41).

## Wave 2 (27 Nov evening → 28 Nov): extra ownership
A is idle this wave, so:
- **B** may also edit `src/db/repo.ts`, `src/db/schema.ts` (additive migrations only) and `src/domain/effects.ts` (the new `contractorAnswer` effect) and `src/app/api/call/**` (hangup).
- **C** also owns `src/app/declaration/**`, `src/app/csc/**`, `src/app/verify/**`, `src/app/api/csc/**`, `src/app/api/declaration/**`.
- **D** also owns the `voicematch` service in `docker-compose.yml` and `src/app/api/twilio/**`.
Contracts gained merge / contractor / code-request / hangup / CSC pieces (see `src/contracts/*`, all additive).
