import { expect, test, type Locator, type Page } from '@playwright/test';
import { TID } from '../../src/contracts/testids';
import { chooseAnswer, CODE_RE } from '../integration/answers';

/**
 * Spec §19 smoke: a full weekly call for Ramesh Kumar on /call in TYPED mode (no keys).
 * Ramesh starts at 84 counted days on a fresh database; 6 more days take him to 90, so the call
 * ends with the 90-day summary, a "haan", and a declaration code on screen.
 */
const MAX_TURNS = 20;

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

test('typed weekly call: Ramesh logs 6 days, reaches 90 and gets a declaration code', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/call');

  // Select Ramesh Kumar and start "Call as existing worker" for the current week.
  const select = page.getByTestId(TID.workerSelect);
  await expect(select).toBeVisible();
  const rameshOption = select.locator('option', { hasText: /Ramesh/i }).first();
  await expect(rameshOption).toBeAttached();
  const workerId = await rameshOption.getAttribute('value');
  expect(workerId, 'Ramesh option has a workerId value').toBeTruthy();
  await select.selectOption(workerId!);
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

  const progress = page.getByTestId(TID.progressDays);
  await expect(progress).toBeVisible();
  await expect
    .poll(async () => Number.parseInt(((await progress.textContent()) ?? '').match(/\d+/)?.[0] ?? 'NaN', 10), {
      message: 'progress-days should show at least 90 counted days',
    })
    .toBeGreaterThanOrEqual(90);

  const code = page.getByTestId(TID.declarationCode);
  await expect(code).toBeVisible();
  await expect(code).toHaveText(CODE_RE);

  expect(pageErrors, 'uncaught errors in the browser').toEqual([]);
});
