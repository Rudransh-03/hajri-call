# Agent C (UI) decisions — 27 Nov

- **Font:** Noto Sans Devanagari (SIL OFL, variable TTF, 640 KB) self-hosted in `public/fonts/` with its `OFL.txt`; `@font-face` limited to the Devanagari unicode-range so Latin keeps the system face. No `next/font/google`, no CDN (E41). Linux judge machines without Indic fonts still render Hindi, and tomorrow's declaration print page can reuse it.
- **Stack:** `"Noto Sans Devanagari", "Nirmala UI", Mangal, system-ui, sans-serif` as Tailwind `font-sans`. Labels are Hindi first, then `/ English`.
- **Status pill:** `TID.callStatus` sits in the phone's status bar, so it is visible (and testable) in every state.
- **Quick replies:** we render `TurnResponse.choices` when present. When the engine sends none, the UI derives buttons from `expects` (yes/no, 0–7 pad (not for `ask_age`), work types, which_wrong). Buttons send `{ text: value, stt: 'typed' }`, per the `Choice.value` contract.
- **Mic:** a tap latches (auto-stop after 1.2 s of RMS silence, 20 s cap, 8 s with no speech), and a hold stops on release. Space/Enter work from the keyboard. The mode is picked after mount: server STT (Wispr/Sarvam key + getUserMedia) → `webkitSpeechRecognition` hi-IN → typed only. If `/api/stt` returns `provider:'none'`, it switches to browser speech for the next press (the captured audio can't be replayed into the recogniser). Mic denied or no recogniser → banner "Bolne ki suvidha nahi — likhiye / No speech service, please type" and focus on the typed box (E39/E40).
- **TTS:** `speechSynthesis` reads `deva ?? text` with a hi-IN voice (female names first). With no Hindi voice it reads the romanised `text` with the default voice. Every user action (mic press, send, button) cancels playback (E26). The mute setting persists in localStorage.
- **Hang-up button** ends the call locally only (no API for it), and the UI says nothing after the last "haan" was saved (E3). The server call stays `in_progress`; a contract `POST /api/call/:id/hangup` would fix this later.
- **Progress counter** animates one day per 140 ms (84 → 90). `data-testid=progress-days` text is always an integer, and `data-value` holds the target.
- **Declaration code:** taken from `applied[]` where `type==='generateDeclaration' && ok && data.code`. It is shown large in the side panel (`TID.declarationCode`) plus a simulated SMS toast inside the phone (§4.8).
- **Worker list order:** Ramesh Kumar first (name match), then repo order. Phone numbers are masked everywhere except `/worker/[id]` (E45).
- **Dates** are formatted by hand in IST (fixed +05:30), so server and client output match (no hydration drift).
- **Extra test ids (not in contracts):** `generate-declaration`, `worker-declaration-code`, `delete-worker`, `confirm-delete`, `demo-*`. E may use them; they can move into `testids.ts` if wanted.
- **/demo** only renders controls when `config.demoMode`. It is labelled "Demo controls — time travel".
