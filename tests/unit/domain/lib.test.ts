import { afterEach, describe, expect, it } from 'vitest';
import { config } from '@/lib/config';
import { sha256Hex } from '@/lib/hash';
import { isValidCode, newCode, newId } from '@/lib/ids';
import { maskPhone, normalizePhone } from '@/lib/phone';

describe('phone (E45)', () => {
  it('normalises Indian numbers to +91XXXXXXXXXX', () => {
    for (const raw of ['9876543210', '09876543210', '919876543210', '+91 98765 43210', '+91-98765-43210', '0091 9876543210']) {
      expect(normalizePhone(raw)).toBe('+919876543210');
    }
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone('+14155550123')).toBe('+14155550123');
  });
  it('masks as +91 98xxxxx321', () => {
    expect(maskPhone('+919876543321')).toBe('+91 98xxxxx321');
  });
});

describe('ids & hash', () => {
  it('codes are 6 chars without 0/O/1/I', () => {
    for (let i = 0; i < 300; i++) {
      const c = newCode();
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      expect(isValidCode(c)).toBe(true);
    }
    expect(newId()).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('sha256Hex', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('config (no keys)', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('reads env lazily; DEMO_MODE defaults on', async () => {
    delete process.env.WISPR_API_KEY;
    delete process.env.DEMO_MODE;
    delete process.env.VOICEMATCH_URL;
    expect(config.keys.wispr).toBe(false);
    expect(config.demoMode).toBe(true);
    process.env.WISPR_API_KEY = 'x';
    process.env.DEMO_MODE = '0';
    expect(config.keys.wispr).toBe(true);
    expect(config.demoMode).toBe(false);
    process.env.TWILIO_ACCOUNT_SID = 'a';
    process.env.TWILIO_AUTH_TOKEN = 'b';
    delete process.env.TWILIO_FROM_NUMBER;
    expect(config.keys.twilio).toBe(false);
  });

  it('providerStatus returns 5 rows with fallback messages', async () => {
    for (const k of ['WISPR_API_KEY', 'SARVAM_API_KEY', 'GEMINI_API_KEY', 'TWILIO_ACCOUNT_SID', 'VOICEMATCH_URL']) delete process.env[k];
    const rows = await config.providerStatus();
    expect(rows.map((r) => r.id)).toEqual(['wispr', 'sarvam', 'gemini', 'twilio', 'voicematch']);
    expect(rows.slice(0, 4).every((r) => !r.active && r.message === 'Key not set — using fallback')).toBe(true);
    expect(rows[4].message).toBe('Service off');
  });

  it('voicematch health check times out fast when unreachable', async () => {
    process.env.VOICEMATCH_URL = 'http://10.255.255.1:8000';
    const t0 = Date.now();
    const rows = await config.providerStatus();
    expect(rows[4].active).toBe(false);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
