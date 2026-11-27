/**
 * Scripted answers for a typed weekly call as Ramesh Kumar (spec §4.2): 6 days, Bailey Road,
 * Sharma thekedar, chunai, one site, construction work, "haan" at read-back and at the 90-day
 * summary. Shared by the vitest integration test and the Playwright smoke test.
 * scripts/e2e-typed-call.mjs keeps a plain-JS copy of the same table; keep the two in sync.
 */
import type { Expect } from '@/contracts';

export const WEEK_DAYS = 6;
export const SITE = 'Bailey Road';
export const CONTRACTOR = 'Sharma';
export const WORK_TYPE = 'chunai';

/** Answers keyed on the prompt key the user is replying to (the LAST prompt of a turn). */
const BY_KEY: Record<string, string> = {
  week_days: String(WEEK_DAYS),
  exact_number: String(WEEK_DAYS),
  too_many_days: String(WEEK_DAYS),
  week_site: SITE,
  week_contractor: CONTRACTOR,
  week_more_sites: 'nahi',
  week_work_type: WORK_TYPE,
  which_wrong: 'din', // never expected: we always say haan at read-back
};

/** Fallback by what the question expects, for keys the table doesn't know. */
const BY_EXPECT: Partial<Record<Expect, string>> = {
  yesno: 'haan', // confirm_site, week_is_construction, readback, the eligibility confirmation, …
  number: String(WEEK_DAYS),
  worktype: WORK_TYPE,
  which_wrong: 'din',
};

/**
 * Pick the typed answer for the last prompt. Returns null when the prompt needs no answer
 * (expects 'none'), so the caller can stop or wait for the call to end.
 */
export function chooseAnswer(key: string | undefined, expects?: Expect): string | null {
  if (key && key in BY_KEY) return BY_KEY[key];
  if (expects === 'text') return key && /contractor|thekedar|munshi/i.test(key) ? CONTRACTOR : SITE;
  if (expects && expects !== 'none') return BY_EXPECT[expects] ?? 'haan';
  if (expects === 'none') return null;
  // No `expects` available (the browser DOM only exposes the prompt key): any other question
  // in the weekly flow is a yes/no confirmation.
  return 'haan';
}

/** Declaration codes: 6 chars, no 0/O/1/I (spec §8 declarations.code, E35). */
export const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
