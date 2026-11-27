# Orchestrator decisions (27 Nov)

- **better-sqlite3 pinned to 12.9.0.** 12.10+ ships no prebuilt binary for darwin-x64 on Node 20, and our build laptop's Node runs under Rosetta. 12.9.0 has prebuilds for darwin-x64 (Node 20) and linux arm64/x64 (Node 22, the Docker image), so nothing compiles from source.
- **vite pinned to 6.4.6** so vitest 3 runs on Node 20.11 (vite 7 needs Node ≥ 20.19). Docker uses Node 22.
- **`src/contracts/`** holds the interfaces agreed in hour 1 (spec §20), as TypeScript types. The spec's architecture tree has no such folder; it was added so five parallel agents compile against one source of truth.
- **The dialog returns `prompts: PromptOut[]`**, not a single `nextPrompt`: one turn often speaks several lines (saved → progress → goodbye).
- **Session state is stored server-side** (`calls.session_json`), so a client can't skip the read-back by editing state. The browser and Twilio paths share one engine (`src/voice/engine.ts`).
- **`saveEntry` carries every site line for a week** and replaces that worker-week atomically, so a later call within the allowed window corrects the week instead of duplicating it.
- **Co-worker confirmation needs ≥ 2 independent co-workers besides the worker** (the conservative reading of §4.6/§9.1). It also needs an established site (F4) and a matching work type (F7).
- **No `next/font/google`.** Fonts are self-hosted so the build and app work offline (E41).
