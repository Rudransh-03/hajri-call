import { expect, test } from '@playwright/test';
import { TID, type HealthResponse, type ProviderId } from '../../src/contracts';

/** Spec §1 rule 2 + §11 + §19: the main screen renders with NO keys and shows the provider panel. */
const PROVIDER_IDS: ProviderId[] = ['wispr', 'sarvam', 'gemini', 'twilio', 'voicematch'];

test.describe('landing page /', () => {
  test('shows the provider panel with a message on every row, without crashing', async ({ page, request }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const response = await page.goto('/');
    expect(response?.status(), 'GET / must not be an error page').toBeLessThan(400);

    const panel = page.getByTestId(TID.providerPanel);
    await expect(panel).toBeVisible();

    // The server's view of each provider; every row must show that provider's message.
    const healthRes = await request.get('/api/health');
    expect(healthRes.ok(), '/api/health must answer 200').toBeTruthy();
    const health = (await healthRes.json()) as HealthResponse;
    expect(health.ok).toBe(true);
    expect(health.providers.map((p) => p.id).sort()).toEqual([...PROVIDER_IDS].sort());

    for (const p of health.providers) {
      const row = panel.getByTestId(TID.providerRow(p.id));
      await expect(row, `provider row ${p.id}`).toBeVisible();
      expect(p.message.trim().length, `provider ${p.id} has a message`).toBeGreaterThan(0);
      await expect(row).toContainText(p.message);
      // With no keys a provider must say so (spec §11: grey "key not set — using fallback").
      if (!p.active) await expect(row).toContainText(/key not set|service off|fallback/i);
    }

    await expect(page.getByTestId(TID.startCallLink)).toBeVisible();
    // No React error boundary / Next error overlay text on the page.
    await expect(page.locator('body')).not.toContainText(/Application error|Unhandled Runtime Error|Internal Server Error/i);
    expect(pageErrors, 'uncaught errors in the browser').toEqual([]);
  });
});
