# Demo video: shot list and script (≤ 3:00)

Record in **Google Chrome** (Brave blocks speech recognition; Firefox and Safari don't have it), at 1280×800 or larger, with English captions on. No keys are set: speech is Chrome's built-in Hindi recognition, and every answer can also be typed or tapped. Upload to YouTube (unlisted or public), then put the link in the README and on deck slide 10 (`node scripts/deck-pdf.mjs`).

Every line below was rehearsed as real calls (`/api/call/start` + `/api/turn`) on a fresh container on 28 Nov. The system lines are quoted exactly; the codes and names that change per run are in *italics*.

## Before recording (fresh data, Ramesh at 84)

```bash
cd ~/Desktop/hajri-call
docker compose down && rm -rf data && docker compose up -d --build
git checkout data/.gitkeep
open -a "Google Chrome" http://localhost:3000/call
```

- Check: `/dashboard` shows **Ramesh Kumar 84/90**. Allow the microphone once in Chrome (the address-bar prompt).
- Open these tabs in order: `/` (landing), `/call`, `/dashboard`, `/csc`, `/demo`. Keep a phone ready to scan the QR, or open `/verify/<code>` in a narrow window.
- Speak after the system finishes its line. Tap the mic once (it stops after 1.2 s of quiet). If a word is misheard, tap the answer button or type it: same flow.

## Shots

| Time | Screen | You do / say | System says (on screen + voice) | Voiceover / caption |
|---|---|---|---|---|
| 0:00–0:15 | Deck slide 2 (problem) | — | — | "5.6 crore construction workers are registered, crores more are left out because they can't prove 90 days of work. 217 workers on one phone number. ₹66,000 crore of welfare cess unspent." |
| 0:15–0:55 | `/call` → **Missed call** box, number `98123 45670` → "मिस्ड कॉल दें / Give a missed call" | "haan" | "Namaste. Yeh Hajri Call hai. Hum aapke kaam ke din likhenge taaki aapka labour card ban sake. Aapki awaaz record hogi. Kya aap shuru karna chahte hain? Haan ya na boliye." | "A worker gives a missed call. We call back. Consent first." |
| | | "nahi" | "Kya aap pehle Hajri Call se jude the?" | |
| | | "Sunil Kumar" | "Aapka poora naam kya hai?" → "Theek hai: Sunil Kumar." | "One question at a time, each answer read back." |
| | | "Rajendra Prasad" | "Aapke pita ji ka naam?" | |
| | | "28 saal" | "Aapki umar kitni hai?" | |
| | | "Danapur, Patna" | "Aapka gaon aur zila kaunsa hai?" → "Danapur, zila Patna." | |
| | | "Bihar" | "Aap abhi kis rajya mein kaam kar rahe hain?" | |
| | | "Ravivar shaam 7 baje" | "Kaunsa din aur kitne baje theek rahega?" → "har Ravivar shaam 7 baje." | |
| | | "Bailey Road wali site" → "haan" | "Kya aap Bailey Road wali site ki baat kar rahe hain, Sharma thekedar wali?" | |
| | | "nahi" | "Sharma thekedar ya munshi ka phone number pata hai? Number boliye, ya 'nahi' boliye." → "Koi baat nahi." | |
| | | "chunai" | "Site par kya kaam chala? …" | |
| | | "haan" | Read-back: "Aapka naam Sunil Kumar, pita ji Rajendra Prasad, umar 28 saal, Danapur, zila Patna, Bihar. Sahi hai?" → "Har Ravivar shaam 7 baje hum call karenge. 90 din poore hone par aapka praman patra taiyaar hoga." | "Saved only after haan." |
| 0:55–1:40 | `/call` → **Start again** → worker **Ramesh Kumar** (84/90), "This week" → "Call as existing worker" | "chhe din" | "Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?" | "Ramesh, a mason in Patna, 84 days so far. His weekly call." |
| | | "Bailey Road wali site" | "Kaunsi site par kaam kiya? Jagah ka naam boliye." | |
| | | "haan" | "Bailey Road wali site, Sharma thekedar, wahi pichhle hafte wali?" | |
| | | "nahi" | "Kya kisi aur site par bhi kaam kiya?" | |
| | | "haan" | "Kya yeh nirmaan ka kaam tha? Jaise building, sadak, pul, nahar, kuan ya pipeline banana, marammat ya todna." | |
| | | "chunai" | "Site par kya kaam chala? Slab, chunai, plaster, painting, tiles, sariya, ya mitti?" | |
| | | "haan" | **Read-back:** "Is hafte: 6 din, Bailey Road wali site, Sharma thekedar, chunai ka kaam. Sahi hai? Haan ya na." → "Aapka hafta darj ho gaya. Pichhle 12 mahine mein aapke 90 din darj hain. Badhai ho! Aapke 90 din poore ho gaye. Aapke 2 site, 2 thekedar, aur kul 90 din darj hain. Kya yeh sab sahi hai?" | Counter on screen: **84 → 90**. "Nothing is saved until he says haan." |
| | | "haan" | "Aapka code hai: *2, J, K, S, K, 3*. Dobara: *2, J, K, S, K, 3*. Apne nazdeeki CSC ya cyber cafe par yeh code dikhayein." + the **SMS** card in the phone frame | "90 days. A 6-character code, read twice and sent by SMS." |
| 1:40–1:50 | "View worker" → `/worker/<Ramesh>` | point at the week badges | Weeks marked **Co-worker confirmed** (✓) and self-declared | "Every week carries a trust level: co-workers at the same site confirm each other." |
| 1:50–2:05 | `/call` → click the **Contractor call** header to open it → "Bailey Road wali site · Sharma ✓" → "Call as contractor" | "haan" | "Namaste Sharma ji, Hajri Call se. Is hafte Bailey Road wali site par in logon ne kaam kiya: Ramesh Kumar aur Suresh Paswan. Kya sab sahi hai? Haan boliye, ya jiska naam galat ho woh boliye." → "Dhanyavaad Sharma ji." | "The contractor only confirms names, never days." Then `/worker/<Ramesh>`: this week is now **Contractor confirmed** (✓✓). |
| 2:05–2:30 | `/csc` → type the code (any case, spaces OK) → declaration print (Hindi + English, week table, trust totals, QR) → scan the QR with a phone → `/verify/<code>` | — | Declaration; then the masked public record: initials, last 4 digits, weeks with trust levels, record hash | "At the cyber café the operator prints the self-declaration. An inspector scans the QR and sees the real call record, masked." |
| 2:30–2:50 | `/demo` → "4th worker, same phone (F1)" → "Same voice, 2 numbers (F2)" → "See flagged workers" | — | Results: blocked `phone_overloaded`; `voice_reuse` flag | "Fraud rules from real cases: 217 workers on one phone; one voice answering for many." |
| | `/worker/<Suresh Paswan>` (disputed last week, see below) → flag **Contractor disputed** → "Resolve" with a note, or "Remove week" | type the note: "Called Sharma ji, checked" | Flag shows **Resolved**; the review is logged | "A dispute never deletes anything silently: a helper reviews it, and it's logged." |
| 2:50–3:00 | Terminal: `docker compose up` (no `.env`) → `/` provider panel: every row "Key not set — using fallback" | — | — | "Works with no keys. One command. Launching in Bihar, built for all of India." |

### Setting up the disputed record (do this before recording, off camera)
On `/call` → **Contractor call** → "Bailey Road wali site · Sharma ✓", pick **"पिछला हफ्ता / Last week"** in the week list above, "Call as contractor", and say **"Suresh nahi aaya tha"**. The system says "Theek hai, likh liya." and Suresh Paswan gets a **Contractor disputed** flag.

## English captions for the Hindi lines
- "Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?": "Ramesh ji, hello. How many days did you work this week?"
- "Kaunsi site par kaam kiya? Jagah ka naam boliye.": "Which site did you work at? Say the place name."
- "Bailey Road wali site, Sharma thekedar, wahi pichhle hafte wali?": "Bailey Road site, contractor Sharma, the same one as last week?"
- "Is hafte: 6 din, Bailey Road wali site, Sharma thekedar, chunai ka kaam. Sahi hai?": "This week: 6 days, Bailey Road site, contractor Sharma, brickwork. Is that right?"
- "Pichhle 12 mahine mein aapke 90 din darj hain.": "90 days are recorded in the last 12 months."
- "Badhai ho! Aapke 90 din poore ho gaye.": "Congratulations! You have completed 90 days."
- "Aapka code hai …": "Your code is … Show this code at your nearest CSC or cyber café."
- "Kya sab sahi hai? Haan boliye, ya jiska naam galat ho woh boliye.": "Is that all correct? Say yes, or say the name that is wrong."

## Notes
- The printed declaration is a snapshot taken when the code is issued; the contractor's later "haan" shows on `/worker` and on `/verify` (live trust levels per week).
- To re-shoot from the start, run the reset block again (Ramesh goes back to 84).
