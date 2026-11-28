import { describe, expect, it } from 'vitest';
import { parseVillage } from '@/voice/parse/place';

describe('parseVillage without a comma (speech recognisers drop punctuation)', () => {
  it('splits a known district off the end, in Devanagari', () => {
    const r = parseVillage('दानापुर पटना');
    expect(r.district).toBe('Patna'); // canonical Latin, so sites in "Patna" are found
    expect(r.village).toBeTruthy();
  });
  it('splits a known district off the end, romanised', () => {
    expect(parseVillage('Maner Patna')).toEqual({ village: 'Maner', district: 'Patna' });
  });
  it('canonicalises a Devanagari district after "zila"', () => {
    expect(parseVillage('मनेर, जिला पटना').district).toBe('Patna');
  });
  it('keeps the old behaviour with a comma or "zila"', () => {
    expect(parseVillage('gaon Bihta, zila Patna')).toEqual({ village: 'Bihta', district: 'Patna' });
  });
  it('leaves an unknown two-word village alone', () => {
    expect(parseVillage('Naya Tola').district).toBeNull();
  });
});
