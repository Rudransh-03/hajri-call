import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { WorkerSummary } from '../../src/contracts';
import { TID } from '../../src/contracts/testids';
import { chooseAnswer, CODE_RE, WEEK_DAYS } from '../integration/answers';

/**
 * Spec §19 smoke, in typed mode with no keys:
 *   1. a full weekly call for Ramesh Kumar on /call → counted days move by 6 (84 → 90 on a fresh DB)
 *      → declaration code on screen → its link opens the declaration print page (§13);
 *   2. /csc: the code typed in lower case with a space opens the same declaration; a bad code shows an error;
 *   3. /verify/<code>: the public QR summary hides the full name and phone and shows the record hash.
 * Expected numbers are derived from /api/workers before and after the call, not hard-coded, so the
 * suite also passes on a database where this week was already logged (it is then replaced, not added).
 */
const MAX_TURNS = 20;

/** Shared across the serial tests below (one worker, run in order). */
const run: { code?: string; workerId?: string; after?: number; names: string[]; hashPrefix?: string } = { names: [] };

async function rameshSummary(request: APIRequestContext): Promise<WorkerSummary> {
  const res = await request.get('/api/workers');
  expect(res.ok(), 'GET /api/workers').toBeTruthy();
  const list = (await res.json()) as WorkerSummary[];
  const r = list.find((s) => /ramesh\s*kumar/i.test(`${s.worker.nameLatin ?? ''} ${s.worker.nameSpoken}`));
  expect(r, 'seeded worker "Ramesh Kumar"').toBeTruthy();
  return r!;
}

/** Waits until no new bubbles have appeared for `quietMs` (the UI may reveal prompts one by one). */
async function settle(page: Page, bubbles: Locator, quietMs = 700, maxMs = 20_000) {
  const start = Date.now();
  let last = await bubbles.count();
  let since = Date.now();
  while (Date.now() - start < maxMs) {
    await page.waitForTimeout(150);
    const n = await bubbles.count();
    if (n !== last) {
      last = n;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) {
      return;
    }
  }
}

const intOf = (s: string | null) => Number.parseInt((s ?? '').match(/\d+/)?.[0] ?? 'NaN', 10);

test.describe.serial('weekly call → declaration → CSC → verify', () => {
  test('typed weekly call: Ramesh logs 6 days, reaches 90 and gets a declaration code', async ({ page, request }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Undo any demo time travel so "this week" is the real week (404 when DEMO_MODE is off: fine).
    const reset = await request.post('/api/demo/clock', { data: { action: 'reset' } });
    expect([200, 404], 'POST /api/demo/clock reset').toContain(reset.status());

    const before = await rameshSummary(request);
    run.workerId = before.worker.id;
    run.names = [before.worker.nameLatin, before.worker.nameSpoken].filter((n): n is string => !!n);
    const beforeDays = before.progress.countedDays;

    await page.goto('/call');

    // Select Ramesh Kumar and start "Call as existing worker" for the current week.
    const select = page.getByTestId(TID.workerSelect);
    await expect(select).toBeVisible();
    await expect(select.locator(`option[value="${run.workerId}"]`)).toBeAttached();
    await select.selectOption(run.workerId);
    await page.getByTestId(TID.startWeekly).click();

    const status = page.getByTestId(TID.callStatus);
    const systemBubbles = page.getByTestId(TID.bubbleSystem);
    const userBubbles = page.getByTestId(TID.bubbleUser);
    await expect(systemBubbles.first()).toBeVisible();

    const answered: string[] = [];
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      await settle(page, systemBubbles);
      if (/\bended\b/i.test((await status.textContent()) ?? '')) break;

      const key = (await systemBubbles.last().getAttribute('data-prompt-key')) ?? undefined;
      const answer = chooseAnswer(key) ?? 'haan';
      answered.push(`${key} → ${answer}`);

      const systemBefore = await systemBubbles.count();
      const userBefore = await userBubbles.count();
      await page.getByTestId(TID.typedInput).fill(answer);
      await page.getByTestId(TID.typedSend).click();

      // Our answer appears as a user bubble with the "Typed" STT badge (spec §14)…
      await expect(userBubbles).toHaveCount(userBefore + 1);
      await expect(userBubbles.last()).toContainText(answer);
      await expect(userBubbles.last().getByTestId(TID.sttBadge)).toHaveText(/typed/i);
      // …and the system answers with at least one new bubble, or the call ends.
      await expect
        .poll(async () => (await systemBubbles.count()) > systemBefore || /\bended\b/i.test((await status.textContent()) ?? ''), {
          message: `no system reply after answering "${answer}" to prompt "${key}"`,
        })
        .toBe(true);
    }

    await expect(status, `call did not end; answers given: ${answered.join(' | ')}`).toHaveText(/\bended\b/i);

    // Expected count, derived: +6 on a week not logged before; on a re-run the week is replaced,
    // so the count moves by 6 minus what the week already held (1–7 days).
    const after = (await rameshSummary(request)).progress.countedDays;
    run.after = after;
    const replaced = beforeDays + WEEK_DAYS - after;
    expect(replaced === 0 || (replaced >= 1 && replaced <= 7), `countedDays ${beforeDays} → ${after}: expected +${WEEK_DAYS}, or a replaced week`).toBe(true);
    expect(after).toBeGreaterThanOrEqual(90); // the seed puts Ramesh at 84 before this week

    // The page shows the same count (it animates up to it) and the issued code.
    const progress = page.getByTestId(TID.progressDays);
    await expect(progress).toBeVisible();
    await expect.poll(async () => intOf(await progress.textContent()), { message: 'progress-days should reach the server count' }).toBe(after);

    const codeEl = page.getByTestId(TID.declarationCode);
    await expect(codeEl).toBeVisible();
    await expect(codeEl).toHaveText(CODE_RE);
    run.code = ((await codeEl.textContent()) ?? '').trim();

    // Follow the link next to the code to the declaration print page (spec §13).
    await page.getByTestId(TID.declarationLink).click();
    await page.waitForURL(`**/declaration/${run.code}`);
    await expect(page.getByTestId(TID.declarationPage)).toBeVisible();
    await expect.poll(async () => intOf(await page.getByTestId(TID.declarationTotal).textContent())).toBe(after);
    const qr = page.getByTestId(TID.declarationQr);
    await expect(qr).toBeVisible();
    await expect(qr.locator('svg')).toBeVisible();
    expect(await qr.getAttribute('aria-label'), 'QR points at /verify/<code>').toContain(`/verify/${run.code}`);
    await expect(page.getByTestId(TID.printButton)).toBeVisible();
    run.hashPrefix = (await page.getByTestId(TID.declarationPage).textContent())?.match(/Hash\s+([0-9a-f]{12})/)?.[1];
    expect(run.hashPrefix, 'the declaration prints the first 12 characters of the record hash').toBeTruthy();

    expect(pageErrors, 'uncaught errors in the browser').toEqual([]);
  });

  test('/csc: the code in lower case with a space opens the declaration; a bad code shows an error', async ({ page }) => {
    expect(run.code, 'needs the code from the weekly call').toBeTruthy();
    const code = run.code!;

    await page.goto('/csc');
    const input = page.getByTestId(TID.cscInput);
    await input.fill(`${code.slice(0, 3)} ${code.slice(3)}`.toLowerCase());
    await expect(input, 'the operator box normalises to the printed code').toHaveValue(code);
    await page.getByTestId(TID.cscSubmit).click();
    await page.waitForURL(`**/declaration/${code}`);
    await expect(page.getByTestId(TID.declarationPage)).toBeVisible();
    await expect.poll(async () => intOf(await page.getByTestId(TID.declarationTotal).textContent())).toBe(run.after);

    // A well-formed code that was never issued.
    const bad = code === 'ZZZZZZ' ? 'YYYYYY' : 'ZZZZZZ';
    await page.goto('/csc');
    await page.getByTestId(TID.cscInput).fill(bad);
    await page.getByTestId(TID.cscSubmit).click();
    await expect(page.getByTestId(TID.cscError)).toBeVisible();
    await expect(page.getByTestId(TID.cscError)).toContainText(/galat ya purana/i);
    await expect(page).toHaveURL(/\/csc$/);
  });

  test('/verify/<code>: public summary without full name or phone, with the record hash', async ({ page }) => {
    expect(run.code, 'needs the code from the weekly call').toBeTruthy();
    await page.goto(`/verify/${run.code}`);

    await expect(page.getByTestId(TID.verifyPage)).toBeVisible();
    const text = (await page.locator('body').innerText()) ?? '';
    expect(text, 'no phone number on the public page').not.toContain('+91');
    for (const name of run.names) {
      expect(text, `full name "${name}" must not appear`).not.toContain(name);
      const first = name.trim().split(/\s+/)[0];
      expect(text, `first name "${first}" must not appear`).not.toContain(first);
    }

    const hash = page.getByTestId(TID.verifyHash);
    await expect(hash).toBeVisible();
    await expect(hash).toHaveText(/^[0-9a-f]{64}$/);
    expect((await hash.textContent())?.trim().startsWith(run.hashPrefix ?? '?'), 'same record as the printed declaration').toBe(true);
    await expect(page.getByTestId(TID.verifyWeeks).locator('li').first()).toBeVisible();
  });
});
