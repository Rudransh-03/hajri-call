# Demo video: shot list and captions (≤ 3:00)

Record at 1080p with English captions on. Spec §16 sets the timings. Upload to YouTube as unlisted or public and put the link in the README and on the last deck slide.

## Before recording
1. `docker compose up -d`. Then reset the demo: `/demo` → "Reset clock". If Ramesh isn't at 84, run `docker compose down -v && rm -rf data && docker compose up -d`.
2. For the real phone call, set `TWILIO_*`, `WISPR_API_KEY` and `PUBLIC_BASE_URL` (a cloudflared tunnel) in `.env`. Without Twilio, record the same flow on `/call` with push-to-talk. The STT badge on each bubble shows "Wispr".
3. Open these tabs: `/`, `/call`, `/dashboard`, `/csc`, `/demo`. Also open `/verify/<code>` on a phone after the call.

## Shots

| Time | Screen | Caption / voiceover |
|---|---|---|
| 0:00–0:20 | Deck slide 2 (problem) | "5.6 crore registered, crores left out, because they can't prove 90 days of work. 217 workers on one phone number. ₹66,000 crore of welfare cess unspent." |
| 0:20–1:20 | A real phone call (Twilio), or `/call` with push-to-talk as Ramesh Kumar: "chhe din" → "Bailey Road wali site" → "haan" (yes, the same Bailey Road site with Sharma thekedar) → "nahi" (no other site) → "haan" (building work) → "chunai" → read-back → "haan" | "Ramesh speaks Hindi. Wispr Flow's API transcribes each answer. Nothing is saved until he says haan." Cut to `/dashboard`: Ramesh 84 → 90, the week marked co-worker confirmed. |
| 1:20–1:45 | The call continues: "Badhai ho! Aapke 90 din poore ho gaye." → summary → "haan" → code read twice; SMS mock in the phone frame | "No contractor signature. No middleman. A 6-character code, read aloud twice." |
| 1:45–2:10 | `/csc` → type the code → declaration print view (Hindi + English, QR) → scan the QR with a phone → `/verify/<code>` | "At the cyber café, the operator prints the self-declaration. An inspector scans the QR and sees the real call record, masked." |
| 2:10–2:40 | `/worker/<Ramesh>` trust badges → `/demo`: "4th worker on one phone" → blocked; "same voice on two numbers" → flagged → `/dashboard` flags list | "Every week carries a trust level. Hard to fake, easy to check." |
| 2:40–3:00 | Landing provider panel (keys grey: "key not set — using fallback") + terminal `docker compose up` with no `.env` → `/call` typed mode | "Works without keys. Launching in Bihar, built for all of India." |

## English captions for the Hindi lines
- "Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?": "Ramesh ji, hello. How many days did you work this week?"
- "Kaunsi site par kaam kiya?": "At which site did you work?"
- "Is hafte: 6 din, Bailey Road site, Sharma thekedar, chunai ka kaam. Sahi hai?": "This week: 6 days, Bailey Road site, contractor Sharma, brickwork. Is that right?"
- "Pichhle 12 mahine mein aapke 90 din darj hain.": "90 days are recorded in the last 12 months."
- "Badhai ho! Aapke 90 din poore ho gaye.": "Congratulations! You have completed 90 days."
- "Aapka code hai …": "Your code is … Show this code at your nearest CSC or cyber café."
