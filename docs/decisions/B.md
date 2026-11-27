# Agent B (voice pipeline): decisions and deviations

## Contracts: how B reads them
- **Prompt keys with variants.** `prompt('week_days.short')` returns `key: 'week_days'`. Alternative wordings (re-asks, "progress" when 0 days remain, district-site confirmation, etc.) keep the base key, so the step can always be identified. The **last prompt of every live turn is the question**, and `SessionState.step` names the logical step. That step is also `TurnLog.q`, e.g. `fix_days` while the prompt key is `week_days`.
- **`off_topic` is split into two bubbles.** It speaks "Main sirf aapke kaam ka hisaab rakhti hoon." and then the repeated question as its own prompt. This keeps the "last prompt = question" rule. The audio is identical to the §6 template.
- **`progress` when 0 days remain** uses the variant without "0 din aur chahiye" (`progress.done`). The key is still `progress`.
- **Multi-site read-back:** one clause per site, joined with "; ". A single-site week gets the exact §6 sentence. An unknown contractor reads "thekedar ka naam pata nahi".
- **Code read-out (§4.8):** the dialog emits `generateDeclaration` followed by `goodbye`. The engine inserts `code_read`, built from `applied[].data.code`, before `goodbye`. If the effect fails, the engine says `declaration_failed`.
- **`TurnResponse.heard.parsed`** holds the extractor value (a number, boolean, string, or `{village, district}` / `{day, time}`).

## Weekly flow choices
- 0 days: a single 0-day line is saved without a read-back (as the task specifies), with `isConstruction: true` so no F9 flag is raised.
- `week_more_sites` is asked only when total days > 1. With several sites, each site's days are asked. If the per-site days don't sum to the total, the worker hears `sites_mismatch` and the sites are asked again. A second mismatch restarts from the total.
- **Read-back "na":** the worker can make at most 2 correction loops. A third "na" gives `try_later`, saves nothing and ends with outcome `dropped`. Each fix re-asks only the named field, for every site line in a multi-site week. Fixing days in a multi-site week re-asks each site's days, and the new total is their sum. "kaam" (work type) is also accepted at `which_wrong`, but only 3 buttons are shown.
- A site matched with `confirm_site` and then answered "na" is kept as a new site under the spoken name, and the contractor is asked. Contractor names are fuzzy-matched silently, because the read-back confirms them.
- Retries: day questions give the specific re-ask twice (`repeat_simpler` / `exact_number` / `too_many_days`), then `button_fallback` (browser) or `keypad_fallback` (phone). Yes/no questions re-ask once, then show the button or keypad hint (§7.3). Choices are always present.
- Silence: the silence count resets after any spoken turn. A second consecutive silence ends the call with outcome `dropped`, plus `scheduleCall` (retry, +24 h, attempt 2) for weekly calls.
- Off-topic or abuse is handled only when the answer didn't parse (or the step takes free text). The second time, the call ends with outcome `dropped`.
- Someone else answering: the draft is wiped, and the engine blanks the transcript `text`/`parsed` while `draft.someoneElse` is set. "haan" hands over and restarts the week with the greeting. Anything else asks for a better time once, then schedules a retry: the parsed day and time, or +24 h. Outcome: `someone_else`.
- Stop or delete (`band karo`, `mera data hatao`): the worker confirms twice. Weekly calls then emit `deleteWorker`. During onboarding the call emits `doNotCall`, because nothing is stored yet. At the consent question, these phrases count as "na".
- Eligibility: needs age 18–60 from `ctx.worker.age`; a null age means no eligibility path. The summary counts distinct sites and contractors from `knownSites` plus this week. Confirmed-day counts are not available in `DialogContext`, so they are left out.

## Onboarding choices
- The phone cap (F1) is checked right after consent and before any personal question, so no personal data is collected only to be thrown away. Over the cap, the call says `phone_full` and emits the `phone_overloaded` block flag.
- Each answer is echoed back ("Theek hai: …"). One summary read-back (`onboard_readback`) comes before `createWorker`. "na" there restarts the questions from the name; after 2 loops the call ends with nothing stored.
- `ask_state` sets both `homeState` and `workState`, because the §6 question asks about the state of work.
- Ages under 10 or over 110 are treated as mishearing and re-asked. Under 18 gives `under_18`; over 60 gives `over_60`. Either way the call ends, the draft is wiped and there are no effects.
- **Engine:** onboarding turns are held in the session (`pendingTurns`) and written to the transcript only after `createWorker` succeeds. Otherwise a single PII-free turn is logged. Known limit: an onboarding call that is abandoned mid-way (browser closed) keeps its partial draft in `calls.session_json` until A purges stale sessions. A's `calls` row also stores the caller's phone even when consent is "na".
- The district sites used for matching during onboarding come from the district the worker just gave. The engine reads `draft.district` for this.

## Extractor / STT
- The extractor and STT read `GEMINI_API_KEY`, `GEMINI_MODEL`, `WISPR_API_KEY`, `SARVAM_API_KEY` and `SARVAM_STT_MODEL` from `process.env` at call time. They don't use `config.keys`, so tests can stub the env. Keys are never logged.
- Gemini: REST `v1beta/models/{model}:generateContent`, with the key in the `x-goog-api-key` header (not in the URL), `responseMimeType: application/json`, temperature 0, and `thinkingBudget: 0` for flash models (latency). The response is validated with zod per field. Safety net: if the rules see a range or vague day count, the result stays ambiguous even when the LLM gives a number.
- **Sarvam LLM extractor: TODO** (cut order §20). Sarvam STT is implemented as best effort: `saarika:v2.5`, multipart, `hi-IN`. It is untested against the real API.
- `/api/stt` also accepts WAVs that aren't 16 kHz mono 16-bit and converts them (decode → resample → encode). Audio over 20 s returns 413 `audio_too_long` (E42), and non-WAV input returns 400 `bad_audio`.
- Wispr: a 400 is retried once with `properties: {language: 'hi'}` (§12.1). The real Hindi quality check is still pending: `npm run wispr:check` needs a key in `.env`.

## Parser notes
- "saath" is both 60 and "with", and STT often writes 7 as "saath". In a day count it means 7 only directly before "din"; in an age it means 60.
- Removed number spellings that clash with common words: `tera` (your), `bara` (big), `asi`, `sao`, `no`. Ambiguous day answers also include fractions (dedh, dhai, aadha) and "lagbhag/karib/shayad" (never guess).
- When several numbers appear, the one attached to "din" wins; then the article "ek" and the imperative "do" (likh do) are ignored.
- Work type: "road" is not "rod". Any unmatched non-empty answer is `other` with confidence 0.5 (§7.5).

## Day 2 (wave 2): merge, contractor call, consent, code re-request, hangup, voice
**Files changed outside `src/voice`, with the coordinator's OK (A was idle):**
- `src/db/schema.ts`: additive migration v2 adds `workers.contractor_consent_asked_at` and `contractors.unreliable`. Existing DBs (user_version 1) upgrade on the next boot.
- `src/db/repo.ts`: new loaders `findMergeCandidates`, `contractorBatch`, `latestDeclaration` and `contractorConsentTarget`.
- `src/domain/effects.ts`: new `contractorAnswer` effect. `setContractorConsent` now also stamps `contractor_consent_asked_at`.

**§4.5 merge**
- After consent (and the phone cap), onboarding asks `ask_prior`. "na" runs normal onboarding. "haan" asks name → father → village/district (no age), then `merge_last_site`. Flow `'merge'` skips the `ask_prior` question.
- `findMergeCandidates` uses the F10 `similar()` rule (Levenshtein ≥ 0.8) on name, father's name and village. It compares the spoken form and the Latin transliteration against both name columns. Candidates' `lastSites` are the 2 most recent known sites.
- `merge_last_site` is asked even when there are no candidates, so the question itself reveals nothing. Nothing about any candidate is spoken before a match.
- A match needs Jaro-Winkler ≥ 0.85 (or the substring rule) against a candidate's last site name or contractor name.
- Voice match or unknown → `linkPhone` active. A's `linkPhone` marks the old numbers inactive (verified in a test). Voice mismatch → `linkPhone` pending + `merge_pending`.
- No match → `merge_not_found`, and onboarding continues at the age question, keeping name, father and village.
- `merge_linked`'s {days} is filled by the engine after `linkPhone` succeeds (`getProgress`). If the link fails, the worker hears `merge_failed`.
- **Limit:** `MergeCandidate.voice` is always `'unknown'`. The engine has no audio for a 1:1 check against candidates, and the `voice` from D's route is per-worker. A sidecar hook can fill it later.

**§4.7 contractor call** (in `src/voice/contractor.ts`, pure)
- Reads full names, 10 per batch, joined "A, B aur C". The first batch uses the template given by the coordinator. Later batches say "Agle naam: …". The previous week is "Pichhle hafte". Days are never spoken.
- One `contractorAnswer` per answered batch:
  - "haan" confirms all;
  - a name (matched by token, Jaro-Winkler ≥ 0.88, first names count, Devanagari works) disputes that worker and confirms the rest;
  - "sab galat" or "koi nahi tha" disputes all;
  - "nahi" asks `contractor_which`;
  - "pata nahi", a refusal, silence ×2, or still unclear after one re-ask changes nothing.
- Anger or abuse (abuse/stop intents, "pareshan", "mat karo", "kaun ho"…) gets `contractor_sorry` + `doNotCall`. `startCall` then refuses that contractor with 400 `do_not_call`.
- An untrusted contractor phone can still be called from the simulator, but `trust.relevelSiteWeek` only upgrades on a trusted phone (F8).
- `contractorAnswer` effect:
  - replaces that contractor's rows for each worker-week;
  - runs `trust.recompute`;
  - raises one `contractor_disputed` warn flag per disputed worker, with the entry id, and keeps the entry (E37).
- **F14:** once a contractor has disputed > 50% of all names read to him (minimum 3 names), `contractors.unreliable = 1` and a `contractor_unreliable` flag is raised. From then on, including the batch that tipped it, his disputes raise no flags.

**Worker consent for the contractor call**
- The engine sets `ctx.askContractorConsent` from `repo.contractorConsentTarget` when all of these hold: the worker has not consented, `contractor_consent_asked_at` is null, and his most recent entry's contractor (or the current one from onboarding) has a trusted phone.
- The weekly flow asks once, after `saved` + `progress`. The answer emits `setContractorConsent`, and the flow then continues to the 90-day path or goodbye.
- Seeded Ramesh has already consented, so the canonical path is unchanged.

**E34 code request**
- The `code_request` intent fires only in the weekly flow, at any step.
- Valid code → `code_read`, then the current question again. Expired → `generateDeclaration` with a `code_pending` placeholder, which the engine replaces with `code_read` or `declaration_failed`. No code → `no_code` + progress.

**Hangup and voice**
- `hangup(callId)`:
  - unknown call → 404; already done → returns the existing outcome;
  - otherwise marks the call `dropped` with no effects;
  - for onboarding, wipes the draft and the held-back turns.
- Route: `POST /api/call/[id]/hangup`.
- The worst `TurnInput.voice` seen on a weekly call (mismatch > match > unknown) goes into `saveEntry.voiceMatch`. A's `saveEntry` already raises the `voice_mismatch` warn flag, so the dialog adds no flag of its own.
- The public `/api/turn` zod schema has no `voice`, so it is stripped. Only D's server-side routes can pass it.
