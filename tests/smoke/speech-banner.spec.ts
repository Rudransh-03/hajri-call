import { expect, test, type Page } from '@playwright/test';
import { TID } from '../../src/contracts/testids';

/**
 * E40 / audit A1: a browser without speech recognition (Firefox, Safari) gets one clear banner
 * "open this page in Google Chrome" and the text box is focused; a browser with it gets no banner.
 * Read-only: no call is answered, so it does not change the demo data.
 */
const CHROME_MSG = /Google Chrome mein kholiye/;

async function startRameshCall(page: Page) {
  await page.goto('/call');
  await page.getByTestId(TID.workerSelect).waitFor();
  const opt = page.getByTestId(TID.workerSelect).locator('option', { hasText: /Ramesh/ }).first();
  await page.getByTestId(TID.workerSelect).selectOption((await opt.getAttribute('value'))!);
  await page.getByTestId(TID.startWeekly).click();
  await expect(page.getByTestId(TID.callStatus)).toHaveText(/live/i);
}

async function hangUp(page: Page) {
  await page.getByRole('button', { name: 'Hang up' }).click();
  await expect(page.getByTestId(TID.callStatus)).toHaveText(/ended/i);
}

test('no SpeechRecognition (Firefox/Safari): Chrome banner on idle and in the call, text box focused, no mic help', async ({ page }) => {
  await page.addInitScript(() => {
    // @ts-expect-error simulate a browser without the Web Speech recognition API
    delete window.webkitSpeechRecognition;
    // @ts-expect-error same
    delete window.SpeechRecognition;
  });
  await page.goto('/call');
  await expect(page.getByTestId('speech-banner')).toHaveText(CHROME_MSG);
  await expect(page.getByTestId('speech-off-help')).toBeVisible();
  await expect(page.getByTestId('mic-help')).toHaveCount(0);
  await startRameshCall(page);
  await expect(page.getByTestId('speech-banner')).toHaveCount(1);
  await expect(page.getByTestId('speech-banner')).toHaveText(CHROME_MSG);
  await expect(page.getByTestId(TID.typedInput)).toBeFocused();
  await page.screenshot({ path: 'test-results/a1-no-speech-call.png' });
  // The banner stays after a typed answer (speech is still off).
  await page.getByTestId(TID.typedInput).fill('pata nahi');
  await page.getByTestId(TID.typedSend).click();
  await expect(page.getByTestId('speech-banner')).toHaveText(CHROME_MSG);
  await hangUp(page);
});

test('with SpeechRecognition (Chrome): no banner, mic help shown', async ({ page }) => {
  await page.addInitScript(() => {
    class FakeRec {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      start() {}
      stop() {}
      abort() {}
      addEventListener() {}
    }
    // @ts-expect-error stub
    window.webkitSpeechRecognition = FakeRec;
  });
  await page.goto('/call');
  await expect(page.getByTestId('mic-help')).toBeVisible();
  await expect(page.getByTestId('speech-banner')).toHaveCount(0);
  await startRameshCall(page);
  await expect(page.getByTestId('speech-banner')).toHaveCount(0);
  await expect(page.getByTestId(TID.micButton)).toHaveAttribute('data-mode', 'browser');
  await hangUp(page);
});
