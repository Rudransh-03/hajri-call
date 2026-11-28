/**
 * Contractor phone capture (§4.7/F8) and other names for the same site, through the real engine on
 * the seeded DB (keyless, typed). Seed: Ramesh, Suresh and Ali work at "Bailey Road wali site"
 * (Sharma); Suresh and Ali already logged the current week there; Ramesh has a Sharma number claim.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { contractorPhoneKnown, mergeSites, recordContractorPhone, SiteError } from '@/domain/sites';
import { engine, hangup } from '@/voice/engine';
import { parseSpokenPhone, spellPhone } from '@/voice/phone-number';

process.env.HAJRI_LOG = 'silent';
delete process.env.GEMINI_API_KEY;

const ids: Record<string, string> = {};
let bailey = '';
beforeAll(() => {
  for (const w of repo.listWorkerSummaries()) ids[w.worker.nameLatin ?? ''] = w.worker.id;
  bailey = (getDb().prepare(`SELECT id FROM sites WHERE name_latin = 'Bailey Road wali site'`).get() as { id: string }).id;
});

const keys = (r: { prompts: { key: string }[] }) => r.prompts.map((p) => p.key);
const last = (r: { prompts: { key: string }[] }) => r.prompts.at(-1)?.key;

async function say(callId: string, text: string) {
  return engine.handleTurn(callId, { text, stt: 'typed' });
}

describe('parseSpokenPhone', () => {
  it.each([
    ['9431012345', '+919431012345'],
    ['94310 12345', '+919431012345'],
    ['+91 94310-12345', '+919431012345'],
    ['09431012345', '+919431012345'],
    ['nau chaar teen ek shunya ek do teen chaar paanch', '+919431012345'],
    ['nau chaar teen ek zero ek do teen chaar paanch', '+919431012345'],
    ['९४३१०१२३४५', '+919431012345'],
    ['नौ चार तीन एक शून्य एक दो तीन चार पांच', '+919431012345'],
    ['double nau aath saat chhe paanch chaar teen do ek', '+919987654321'],
  ])('%s → %s', (text, want) => expect(parseSpokenPhone(text)).toBe(want));
  it.each(['nahi', 'pata nahi', '12345', '1234567890', 'haan', ''])('%s → null', (text) => expect(parseSpokenPhone(text)).toBeNull());
  it('reads back digit by digit', () => expect(spellPhone('+919431012345')).toBe('9 4 3 1 0 1 2 3 4 5'));
});

describe('contractor phone capture in the weekly call', () => {
  it('a new contractor: asked once, number read back, stored as a claim; not asked again next call', async () => {
    const sunita = ids['Sunita Devi'];
    let r = await engine.startCall({ flow: 'weekly', workerId: sunita });
    for (const t of ['4 din', 'Rajendra Nagar wali site']) r = await say(r.callId, t);
    expect(last(r)).toBe('week_contractor');
    r = await say(r.callId, 'Gupta');
    expect(last(r)).toBe('contractor_phone_ask');
    expect(r.prompts.at(-1)?.text).toContain('Gupta');
    r = await say(r.callId, 'nau aath saat chhe paanch chaar teen do ek shunya');
    expect(last(r)).toBe('contractor_phone_confirm');
    expect(r.prompts.at(-1)?.text).toContain('9 8 7 6 5 4 3 2 1 0');
    r = await say(r.callId, 'haan');
    expect(keys(r)).toContain('contractor_phone_saved');
    expect(last(r)).toBe('week_more_sites');
    for (const t of ['nahi', 'haan', 'plaster']) r = await say(r.callId, t);
    expect(last(r)).toBe('readback');
    r = await say(r.callId, 'haan');
    expect(r.applied.find((a) => a.type === 'saveEntry')?.ok).toBe(true);
    const gupta = getDb().prepare(`SELECT id, phone FROM contractors WHERE name_latin = 'Gupta' OR name_spoken = 'Gupta'`).get() as { id: string; phone: string };
    expect(gupta.phone).toBe('+919876543210');
    expect(contractorPhoneKnown(sunita)).toContain(gupta.id);

    let n = await engine.startCall({ flow: 'weekly', workerId: sunita });
    for (const t of ['3 din', 'Rajendra Nagar wali site', 'haan']) n = await say(n.callId, t);
    expect(keys(n)).not.toContain('contractor_phone_ask');
    await hangup(n.callId);
  });

  it('"pata nahi" skips with no penalty and is remembered (never asked about that contractor again)', async () => {
    const manoj = ids['Manoj Rai'];
    let r = await engine.startCall({ flow: 'weekly', workerId: manoj });
    for (const t of ['5 din', 'Anisabad naya mall', 'Verma']) r = await say(r.callId, t);
    expect(last(r)).toBe('contractor_phone_ask');
    r = await say(r.callId, 'pata nahi');
    expect(keys(r)).toEqual(['contractor_phone_skip', 'week_more_sites']);
    for (const t of ['nahi', 'haan', 'tiles', 'haan']) r = await say(r.callId, t);
    expect(r.applied.find((a) => a.type === 'saveEntry')?.ok).toBe(true);
    const verma = getDb().prepare(`SELECT id FROM contractors WHERE name_spoken = 'Verma' OR name_latin = 'Verma'`).get() as { id: string };
    expect(contractorPhoneKnown(manoj)).toContain(verma.id);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM contractor_phone_claims WHERE worker_id = ? AND contractor_id = ?').get(manoj, verma.id)).toEqual({ n: 0 });
  });

  it('an unclear number twice → skipped for now (not remembered as declined)', async () => {
    const rajesh = ids['Rajesh Mahto'];
    let r = await engine.startCall({ flow: 'weekly', workerId: rajesh });
    for (const t of ['2 din', 'Boring Road wala mall', 'Mishra']) r = await say(r.callId, t);
    expect(last(r)).toBe('contractor_phone_ask');
    r = await say(r.callId, 'das bees tees');
    expect(last(r)).toBe('contractor_phone_retry');
    r = await say(r.callId, 'woh number yaad karna padega');
    expect(keys(r)).toEqual(['contractor_phone_later', 'week_more_sites']);
    await hangup(r.callId);
  });

  it('F8: a number is trusted only after 3 independent workers give it, and never a worker phone', () => {
    const c = (getDb().prepare(`SELECT id FROM contractors WHERE name_latin = 'Yadav'`).get() as { id: string }).id;
    const own = repo.getWorkerPhones(ids['Ali Hussain'])[0].number;
    expect(recordContractorPhone(ids['Ali Hussain'], c, own).trusted).toBe(false);
    expect(() => recordContractorPhone(ids['Ali Hussain'], c, '12345')).toThrow(SiteError);
  });
});

describe('the same site described differently', () => {
  it('unmatched description + known contractor → "Kya yeh Sharma thekedar ki Bailey Road wali site hai?" → alias; co-worker confirmed', async () => {
    const ramesh = ids['Ramesh Kumar'];
    let r = await engine.startCall({ flow: 'weekly', workerId: ramesh });
    r = await say(r.callId, '6 din');
    r = await say(r.callId, 'Zoo ke paas wali site');
    expect(last(r)).toBe('week_contractor');
    r = await say(r.callId, 'Sharma ji');
    expect(last(r)).toBe('confirm_alias_site');
    expect(r.prompts.at(-1)?.text).toMatch(/Sharma thekedar ki Bailey Road wali site hai/);
    r = await say(r.callId, 'haan');
    expect(last(r)).toBe('week_more_sites'); // Ramesh already gave Sharma's number: not asked again
    for (const t of ['nahi', 'haan', 'chunai']) r = await say(r.callId, t);
    expect(r.prompts.at(-1)?.text).toContain('Bailey Road');
    r = await say(r.callId, 'haan');
    const saved = r.applied.find((a) => a.type === 'saveEntry');
    expect(saved?.ok).toBe(true);
    expect(saved?.message).toContain('coworker-confirmed'); // Suresh + Ali logged the same site and week
    const site = getDb().prepare(`SELECT site_id FROM entries WHERE worker_id = ? AND status = 'saved' ORDER BY created_at DESC LIMIT 1`).get(ramesh) as {
      site_id: string;
    };
    expect(site.site_id).toBe(bailey);
    const aliases = getDb().prepare('SELECT alias_spoken FROM site_aliases WHERE site_id = ?').all(bailey) as { alias_spoken: string }[];
    expect(aliases.map((a) => a.alias_spoken.toLowerCase())).toContain('zoo ke paas wali site');
  });

  it('the alias is matched directly next time, and confirmed with the real site name', async () => {
    const suresh = ids['Suresh Paswan'];
    let r = await engine.startCall({ flow: 'weekly', workerId: suresh });
    r = await say(r.callId, '5 din');
    r = await say(r.callId, 'zoo ke paas wali site');
    expect(last(r)).toBe('confirm_site');
    expect(r.prompts.at(-1)?.text).toContain('Bailey Road');
    await hangup(r.callId);
  });

  it('"nahi" to the alias question keeps it a new site', async () => {
    const ali = ids['Ali Hussain'];
    let r = await engine.startCall({ flow: 'weekly', workerId: ali, weekStart: (await engine.startCall({ flow: 'weekly', workerId: ali })).weekStart });
    for (const t of ['4 din', 'Gandhi Maidan ke paas', 'Sharma']) r = await say(r.callId, t);
    expect(last(r)).toBe('confirm_alias_site');
    r = await say(r.callId, 'nahi');
    expect(last(r)).not.toBe('confirm_alias_site');
    await hangup(r.callId);
  });

  it('helper merge: entries move, the old name becomes an alias, trust is recomputed, logged', () => {
    const db = getDb();
    const dup = 'dup-site-1';
    db.prepare(`INSERT INTO sites(id, name_spoken, name_latin, district, state) VALUES (?, 'Bailey Rd chowk', 'Bailey Rd chowk', 'Patna', 'BR')`).run(dup);
    const ws = (db.prepare(`SELECT MAX(week_start) AS w FROM entries WHERE site_id = ?`).get(bailey) as { w: string }).w;
    db.prepare(
      `INSERT INTO entries(id, worker_id, week_start, site_id, days, is_construction, work_type, created_at) VALUES ('dup-e1', ?, ?, ?, 3, 1, 'chunai', ?)`,
    ).run(ids['Mohammad Irfan'], ws, dup, new Date().toISOString());
    const out = mergeSites(dup, bailey, 'Same place: Bailey Road chowk is the Bailey Road site');
    expect(out.movedEntries).toBe(1);
    expect(db.prepare('SELECT site_id FROM entries WHERE id = ?').get('dup-e1')).toEqual({ site_id: bailey });
    expect(db.prepare('SELECT 1 FROM sites WHERE id = ?').get(dup)).toBeUndefined();
    expect((db.prepare('SELECT alias_spoken FROM site_aliases WHERE site_id = ?').all(bailey) as { alias_spoken: string }[]).map((a) => a.alias_spoken)).toContain(
      'Bailey Rd chowk',
    );
    expect(db.prepare(`SELECT COUNT(*) AS n FROM review_log WHERE action = 'merge_site'`).get()).toEqual({ n: 1 });
    expect(() => mergeSites(bailey, bailey, 'x reason')).toThrow(SiteError);
  });
});

describe('onboarding captures the contractor number too', () => {
  it('stores the claim for the new worker', async () => {
    let r = await engine.startCall({ flow: 'onboarding', phone: '9123400011' });
    for (const t of ['haan', 'nahi', 'Pappu Kumar', 'Bhola Kumar', 'battis', 'Bihta, Patna', 'Bihar', 'Ravivar shaam 7 baje', 'Bailey Road', 'haan']) {
      r = await say(r.callId, t);
    }
    expect(last(r)).toBe('contractor_phone_ask');
    r = await say(r.callId, '94310 12345');
    r = await say(r.callId, 'haan');
    for (const t of ['chunai', 'haan']) r = await say(r.callId, t);
    const created = r.applied.find((a) => a.type === 'createWorker');
    expect(created?.ok).toBe(true);
    const wid = String(created?.data?.workerId);
    const claim = getDb().prepare('SELECT phone FROM contractor_phone_claims WHERE worker_id = ?').get(wid) as { phone: string };
    expect(claim.phone).toBe('+919431012345');
  });
});
