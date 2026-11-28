#!/usr/bin/env node
/**
 * End-to-end check of a full TYPED weekly call over HTTP, with no keys (spec §4.2, §19).
 *
 *   npm run e2e:typed                          # against http://localhost:3000 (docker compose up)
 *   BASE_URL=http://localhost:3105 npm run e2e:typed
 *
 * Steps: /api/health → find Ramesh Kumar in /api/workers → POST /api/call/start (weekly) →
 * answer every question by typing (6 days, Bailey Road, Sharma, chunai, haan) → assert that
 * the week was saved, the 90-day counter moved by exactly 6, and a declaration code was issued.
 * Plain Node 20, no dependencies. Exit code 1 with a clear message on any failure.
 */

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const MAX_TURNS = 20;
const REQUEST_TIMEOUT_MS = 60_000; // a dev server compiles each route on first hit

// Keep in sync with tests/integration/answers.ts.
const WEEK_DAYS = 6;
const BY_KEY = {
  week_days: String(WEEK_DAYS),
  exact_number: String(WEEK_DAYS),
  too_many_days: String(WEEK_DAYS),
  week_site: 'Bailey Road',
  week_contractor: 'Sharma',
  week_more_sites: 'nahi',
  week_work_type: 'chunai',
  which_wrong: 'din',
};
const BY_EXPECT = { yesno: 'haan', number: String(WEEK_DAYS), worktype: 'chunai', which_wrong: 'din' };
const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/; // 6 chars, no 0/O/1/I

function chooseAnswer(key, expects) {
  if (key && Object.hasOwn(BY_KEY, key)) return BY_KEY[key];
  if (expects === 'text') return /contractor|thekedar|munshi/i.test(key ?? '') ? 'Sharma' : 'Bailey Road';
  if (expects && expects !== 'none') return BY_EXPECT[expects] ?? 'haan';
  if (expects === 'none') return null;
  return 'haan';
}

class CheckFailed extends Error {}
const fail = (msg) => {
  throw new CheckFailed(msg);
};

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(BASE_URL + path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const why = err?.cause?.code || err?.name || err?.message || String(err);
    fail(`${method} ${path}: cannot reach ${BASE_URL} (${why}). Is the app running? Start it with: docker compose up`);
  }
  const raw = await res.text();
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    fail(`${method} ${path}: HTTP ${res.status}, response is not JSON: ${raw.slice(0, 200)}`);
  }
  if (!res.ok) fail(`${method} ${path}: HTTP ${res.status} ${json?.error ?? ''} ${json?.detail ?? ''}`.trim());
  return json;
}

const pad = (s, n) => String(s).padEnd(n);

function printPrompts(res) {
  for (const p of res.prompts ?? []) console.log(`  system  ${pad(`[${p.key}]`, 24)} ${p.text}`);
}

function printUser(answer, heard) {
  const tag = heard ? `${heard.stt}/${heard.via}` : 'typed/?';
  const parsed = heard && heard.parsed !== undefined ? `  parsed=${JSON.stringify(heard.parsed)}` : '';
  console.log(`    user  ← "${answer}"  [${tag}]${parsed}`);
}

function printEffects(applied) {
  for (const r of applied ?? []) console.log(`  effect  ${r.ok ? 'ok  ' : 'FAIL'} ${pad(r.type, 20)} ${r.message ?? ''}`);
}

/** Runs one weekly call to the end, answering adaptively. */
async function runWeeklyCall(workerId, title) {
  console.log(`\n${title}`);
  let res = await api('POST', '/api/call/start', { flow: 'weekly', workerId });
  if (!res.callId) fail('POST /api/call/start returned no callId');
  const callId = res.callId;
  const applied = [...(res.applied ?? [])];
  console.log(`  call ${callId}, week starting ${res.weekStart}`);
  printEffects(res.applied);
  printPrompts(res);

  let turns = 0;
  while (!res.done) {
    if (turns >= MAX_TURNS) fail(`call ${callId} did not finish within ${MAX_TURNS} turns (last prompt "${res.prompts?.at(-1)?.key}")`);
    const last = res.prompts?.at(-1);
    const answer = chooseAnswer(last?.key, res.expects);
    if (answer === null) fail(`call ${callId} is not done, but the last prompt "${last?.key}" expects no answer`);
    res = await api('POST', '/api/turn', { callId, text: answer, stt: 'typed' });
    turns++;
    printUser(answer, res.heard);
    printEffects(res.applied);
    applied.push(...(res.applied ?? []));
    printPrompts(res);
  }
  console.log(`  call ended after ${turns} answers, outcome=${res.outcome ?? '(none)'}`);
  return { callId, final: res, applied, turns };
}

function check(cond, okMsg, failMsg) {
  if (!cond) fail(failMsg);
  console.log(`  PASS  ${okMsg}`);
}

async function main() {
  console.log(`Hajri Call typed weekly-call check against ${BASE_URL}\n`);

  // 1. Health and providers.
  const health = await api('GET', '/api/health');
  check(health.ok === true, `/api/health ok (db=${health.db}, version=${health.version}, demoMode=${health.demoMode})`, `/api/health returned ok=${health.ok}, db=${health.db}`);
  for (const p of health.providers ?? []) {
    console.log(`        ${p.active ? '[active]' : '[ off  ]'} ${pad(p.id, 11)} ${p.label}: ${p.message}${p.active ? '' : `  (fallback: ${p.fallback})`}`);
  }

  // 2. Ramesh Kumar and his starting count.
  const workers = await api('GET', '/api/workers');
  if (!Array.isArray(workers)) fail('/api/workers did not return an array');
  const ramesh = workers.find((s) => /ramesh\s*kumar/i.test(`${s.worker?.nameLatin ?? ''} ${s.worker?.nameSpoken ?? ''}`));
  if (!ramesh) fail(`"Ramesh Kumar" not found among ${workers.length} workers from /api/workers (is the seed loaded? HAJRI_SKIP_SEED must not be 1)`);
  const workerId = ramesh.worker.id;
  const before = ramesh.progress.countedDays;
  console.log(`  PASS  found Ramesh Kumar (${workerId}), ${ramesh.phoneMasked}, countedDays=${before}${before === 84 ? ' (fresh seed)' : ''}`);

  // 3. The call.
  const call = await runWeeklyCall(workerId, 'Weekly call (typed):');
  const { final, applied } = call;
  console.log('\nChecks:');

  const saved = applied.find((r) => r.type === 'saveEntry');
  check(saved?.ok === true, `saveEntry ok: ${saved?.message}`, saved ? `saveEntry failed: ${saved.message}` : 'no saveEntry effect came back during the call');
  if (final.outcome !== undefined) check(final.outcome === 'completed', 'call outcome is completed', `call outcome is "${final.outcome}", expected "completed"`);
  for (const r of applied.filter((r) => !r.ok && r.type !== 'saveEntry')) console.log(`  WARN  effect ${r.type} not ok: ${r.message}`);

  if (!final.progress) fail('the final /api/turn response has no `progress` for a known worker');
  const after = final.progress.countedDays;
  const fromList = (await api('GET', '/api/workers')).find((s) => s.worker.id === workerId)?.progress.countedDays;
  check(fromList === after, `/api/workers agrees: countedDays=${after}`, `/api/workers says countedDays=${fromList}, the call's final progress says ${after}`);

  if (after === before + WEEK_DAYS) {
    console.log(`  PASS  countedDays ${before} → ${after} (+${WEEK_DAYS}, the week was not logged before)`);
  } else {
    // The week was already logged (e.g. a re-run): saveEntry REPLACES the worker-week, so
    // after = before − previouslyLogged + 6 with previouslyLogged in 1..7.
    const previouslyLogged = before + WEEK_DAYS - after;
    if (previouslyLogged < 1 || previouslyLogged > 7) {
      fail(`countedDays went ${before} → ${after}; expected ${before + WEEK_DAYS} (+${WEEK_DAYS}), or ${before - 7 + WEEK_DAYS}..${before - 1 + WEEK_DAYS} if this week was already logged`);
    }
    console.log(`  PASS  countedDays ${before} → ${after}: this week already had ${previouslyLogged} days and was replaced by ${WEEK_DAYS}`);
    // Prove it from the responses: logging the same week again must not change the count.
    const again = await runWeeklyCall(workerId, 'Second call for the same week (must replace, not add):');
    const after2 = again.final.progress?.countedDays;
    check(after2 === after, `same week logged twice keeps countedDays=${after}`, `logging the same week again changed countedDays ${after} → ${after2} (duplicate entries?)`);
    applied.push(...again.applied);
  }

  const keys = (final.prompts ?? []).map((p) => p.key);
  if (after >= 90 && keys.includes('already_eligible') && !applied.some((r) => r.type === 'generateDeclaration')) {
    // Already past 90 with a valid code (a re-run on the same data): the call reads the SAME code again, no new one.
    const read = (final.prompts.find((p) => p.key === 'code_read')?.text ?? '').match(/code hai:\s*([A-Z0-9](?:,\s*[A-Z0-9]){5})/i);
    const existing = read ? read[1].replace(/[,\s]/g, '') : null;
    check(!!existing && CODE_RE.test(existing), `already past 90: existing code ${existing} read again, no new code`, 'already_eligible but no code was read out');
  } else if (after >= 90 && final.progress.ageEligible !== false) {
    const decl = applied.filter((r) => r.type === 'generateDeclaration').at(-1);
    const code = decl?.data?.code;
    check(
      decl?.ok === true && typeof code === 'string' && CODE_RE.test(code),
      `generateDeclaration issued code ${code}`,
      decl ? `generateDeclaration came back ok=${decl.ok}, code=${JSON.stringify(code)}: ${decl.message}` : `countedDays=${after} ≥ 90 but no generateDeclaration effect came back`,
    );
  } else {
    console.log(`  info  countedDays=${after} < 90 (or not age-eligible): no declaration expected`);
  }

  console.log(`\nE2E TYPED WEEKLY CALL: PASS (${call.turns} answers, countedDays ${before} → ${after})`);
}

main().catch((err) => {
  if (err instanceof CheckFailed) console.error(`\nE2E TYPED WEEKLY CALL: FAIL\n  ${err.message}`);
  else console.error('\nE2E TYPED WEEKLY CALL: FAIL (unexpected error)\n', err);
  process.exit(1);
});
