/** Day-2 engine features on the real seeded DB: E34 code request, §4.7 consent + contractor call, F14, §4.5 merge, hangup, voice. */
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { applyEffects } from '@/domain/effects';
import { engine, hangup, BadRequestError, CallEndedError, NotFoundError } from '@/voice/engine';

process.env.HAJRI_LOG = 'silent';
delete process.env.GEMINI_API_KEY;

const ids: Record<string, string> = {};
let sharma = '';
let yadav = '';
let bailey = '';
let danapur = '';
let thisWeek = '';

beforeAll(() => {
  for (const w of repo.listWorkerSummaries()) ids[w.worker.nameLatin ?? ''] = w.worker.id;
  const db = getDb();
  sharma = (db.prepare(`SELECT id FROM contractors WHERE name_latin = 'Sharma'`).get() as { id: string }).id;
  yadav = (db.prepare(`SELECT id FROM contractors WHERE name_latin = 'Yadav'`).get() as { id: string }).id;
  bailey = (db.prepare(`SELECT id FROM sites WHERE name_latin = 'Bailey Road wali site'`).get() as { id: string }).id;
  danapur = (db.prepare(`SELECT id FROM sites WHERE name_latin LIKE 'Danapur%'`).get() as { id: string }).id;
});

async function talk(callId: string, answers: string[], extra: { voice?: 'match' | 'mismatch' } = {}) {
  let r = null as Awaited<ReturnType<typeof engine.handleTurn>> | null;
  for (const t of answers) r = await engine.handleTurn(callId, { text: t, stt: 'typed', ...extra });
  return r!;
}

describe('E34 code request', () => {
  it('reads the existing code; regenerates an expired one; explains when there is none', async () => {
    const irfan = ids['Mohammad Irfan'];
    const old = repo.latestDeclaration(irfan)!;
    let r = await engine.startCall({ flow: 'weekly', workerId: irfan });
    thisWeek = r.weekStart;
    r = await engine.handleTurn(r.callId, { text: 'mera code bataiye' });
    expect(r.prompts.map((p) => p.key)).toEqual(['code_read', 'week_days']);
    expect(r.prompts[0].text).toContain(old.code.split('').join(', '));

    getDb().prepare(`UPDATE declarations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE worker_id = ?`).run(irfan);
    r = await engine.handleTurn(r.callId, { text: 'code bhool gaya' });
    const gen = r.applied.find((a) => a.type === 'generateDeclaration');
    expect(gen?.ok).toBe(true);
    expect(gen?.data?.code).not.toBe(old.code);
    expect(r.prompts.map((p) => p.key)).toEqual(['code_read', 'week_days']);
    expect(r.prompts[0].text).toContain(String(gen?.data?.code).split('').join(', '));

    let s = await engine.startCall({ flow: 'weekly', workerId: ids['Ramesh Kumar'] });
    s = await engine.handleTurn(s.callId, { text: 'code' });
    expect(s.prompts.map((p) => p.key)).toEqual(['no_code', 'progress', 'week_days']);
    await hangup(s.callId);
  });
});

describe('§4.7 consent question, contractor call, F14', () => {
  it('asks Ali (never asked, trusted contractor) once after the save', async () => {
    const ali = ids['Ali Hussain'];
    let r = await engine.startCall({ flow: 'weekly', workerId: ali });
    r = await talk(r.callId, ['5', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'haan']);
    expect(r.prompts.at(-1)?.key).toBe('contractor_consent');
    expect(r.prompts.at(-1)?.text).toBe('Kya hum Sharma ji se aapke din confirm kar sakte hain?');
    r = await engine.handleTurn(r.callId, { text: 'haan' });
    expect(r.applied.find((a) => a.type === 'setContractorConsent')?.ok).toBe(true);
    expect(repo.contractorConsentTarget(ali)).toBeNull();
    // second call: not asked again
    let again = await engine.startCall({ flow: 'weekly', workerId: ali });
    again = await talk(again.callId, ['5', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'haan']);
    expect(again.prompts.map((p) => p.key)).not.toContain('contractor_consent');
  });

  it('contractorBatch lists consenting workers only, names only', () => {
    const b = repo.contractorBatch(sharma, bailey, thisWeek)!;
    expect(b.workers.map((w) => w.name).sort()).toEqual(['Ali Hussain', 'Suresh Paswan']);
    expect(b.contractorPhone).toBe('+919431012345');
  });

  it('contractor disputes Ali, confirms Suresh: flag raised, entry kept, Suresh upgraded', async () => {
    let r = await engine.startCall({ flow: 'contractor', contractorId: sharma, siteId: bailey });
    expect(r.prompts[0].key).toBe('contractor_batch');
    expect(r.prompts[0].text).toContain('Ali Hussain aur Suresh Paswan');
    expect(r.expects).toBe('yesno');
    r = await engine.handleTurn(r.callId, { text: 'Ali galat hai' });
    const a = r.applied.find((x) => x.type === 'contractorAnswer');
    expect(a).toMatchObject({ ok: true, data: { confirmed: 1, disputed: 1, flagged: 1, unreliable: false } });
    expect(r.done).toBe(true);
    expect(repo.listFlags({ workerId: ids['Ali Hussain'], open: true }).some((f) => f.type === 'contractor_disputed')).toBe(true);
    expect(repo.listEntries(ids['Ali Hussain']).find((e) => e.weekStart === thisWeek)).toBeTruthy(); // E37
    expect(repo.listEntries(ids['Suresh Paswan']).find((e) => e.weekStart === thisWeek)?.level).toBe('contractor_confirmed');
  });

  it('F14: > 50% disputed → contractor_unreliable; later disputes raise no flags', () => {
    const w = [ids['Ramesh Kumar'], ids['Suresh Paswan'], ids['Ali Hussain'], ids['Manoj Rai']];
    const [first] = applyEffects([{ type: 'contractorAnswer', contractorId: yadav, siteId: danapur, weekStart: thisWeek, confirmedWorkerIds: [w[0]], disputedWorkerIds: [w[1], w[2], w[3]], callId: 'x' }], { callId: 'x' });
    expect(first).toMatchObject({ ok: true, data: { unreliable: true, flagged: 0 } });
    expect(repo.listFlags({ open: true }).some((f) => f.type === 'contractor_unreliable' && f.detail.startsWith('Yadav'))).toBe(true);
    const before = repo.listFlags({ open: true }).filter((f) => f.type === 'contractor_disputed').length;
    applyEffects([{ type: 'contractorAnswer', contractorId: yadav, siteId: danapur, weekStart: thisWeek, confirmedWorkerIds: [], disputedWorkerIds: [w[0]], callId: 'y' }], { callId: 'y' });
    expect(repo.listFlags({ open: true }).filter((f) => f.type === 'contractor_disputed').length).toBe(before);
  });

  it('angry contractor → doNotCall; he is never called again (E32)', async () => {
    let r = await engine.startCall({ flow: 'contractor', contractorId: sharma, siteId: bailey });
    r = await engine.handleTurn(r.callId, { text: 'baar baar pareshan mat karo' });
    expect(r.prompts.map((p) => p.key)).toEqual(['contractor_sorry']);
    expect(repo.isDoNotCall('+919431012345')).toBe(true);
    await expect(engine.startCall({ flow: 'contractor', contractorId: sharma, siteId: bailey })).rejects.toBeInstanceOf(BadRequestError);
    await expect(engine.startCall({ flow: 'contractor', contractorId: sharma })).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('§4.5 merge on a new number', () => {
  it('matching identity + last site → new number active, old one inactive, days carried over', async () => {
    const ramesh = ids['Ramesh Kumar'];
    const days = repo.getProgress(ramesh).countedDays;
    let r = await engine.startCall({ flow: 'onboarding', phone: '9555500001' });
    r = await talk(r.callId, ['haan', 'haan', 'Ramesh Kumar', 'Shyam Lal', 'Phulwari, Patna']);
    expect(r.prompts.at(-1)?.key).toBe('merge_last_site');
    expect(JSON.stringify(r.prompts)).not.toMatch(/Bailey|Sharma/);
    r = await engine.handleTurn(r.callId, { text: 'Bailey Road par Sharma ke saath' });
    expect(r.applied[0]).toMatchObject({ type: 'linkPhone', ok: true });
    expect(r.prompts[0].text).toBe(`Aapke purane ${days} din is naye number par jud gaye.`);
    expect(r.worker?.id).toBe(ramesh);
    expect(r.done).toBe(true);
    const phones = repo.getWorkerPhones(ramesh);
    expect(phones.find((p) => p.number === '+919555500001')?.active).toBe(true);
    expect(phones.find((p) => p.number === '+919876543210')?.active).toBe(false);
    expect(repo.getCall(r.callId)?.workerId).toBe(ramesh);
  });

  it('wrong last site → fresh onboarding, nothing linked', async () => {
    let r = await engine.startCall({ flow: 'onboarding', phone: '9555500002' });
    r = await talk(r.callId, ['haan', 'haan', 'Suresh Paswan', 'Ram Lakhan Paswan', 'Naubatpur', 'Gandhi Maidan, Verma ji']);
    expect(r.prompts.map((p) => p.key)).toEqual(['merge_not_found', 'ask_age']);
    expect(r.applied).toEqual([]);
    expect(repo.findWorkerByPhone('+919555500002')).toBeNull();
  });
});

describe('hangup (E3) and voice on turns', () => {
  it('hangup closes the call without saving anything', async () => {
    const suresh = ids['Suresh Paswan'];
    const before = repo.listEntries(suresh).length;
    let r = await engine.startCall({ flow: 'weekly', workerId: suresh, weekStart: thisWeek });
    r = await talk(r.callId, ['4', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai']);
    expect(r.prompts.at(-1)?.key).toBe('readback');
    expect(await hangup(r.callId)).toEqual({ ok: true, outcome: 'dropped' });
    expect(await hangup(r.callId)).toEqual({ ok: true, outcome: 'dropped' });
    expect(repo.getCall(r.callId)?.outcome).toBe('dropped');
    expect(repo.listEntries(suresh).length).toBe(before);
    await expect(engine.handleTurn(r.callId, { text: 'haan' })).rejects.toBeInstanceOf(CallEndedError);
    await expect(hangup('nope')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('onboarding hangup wipes the draft', async () => {
    let r = await engine.startCall({ flow: 'onboarding', phone: '9555500003' });
    r = await talk(r.callId, ['haan', 'nahi', 'Gopal Singh']);
    await hangup(r.callId);
    expect(repo.loadSession(r.callId)?.draft).toEqual({});
    expect(JSON.stringify(repo.getCall(r.callId)?.turns)).not.toContain('Gopal');
  });

  it('voice mismatch on a turn → entry voice_match mismatch + voice_mismatch flag', async () => {
    const manoj = ids['Manoj Rai'];
    let r = await engine.startCall({ flow: 'weekly', workerId: manoj });
    r = await talk(r.callId, ['3', 'Kankarbagh market', 'haan'], { voice: 'match' });
    // walk to the read-back whatever the site path is, then answer haan with a mismatching voice
    for (let i = 0; i < 8 && r.prompts.at(-1)?.key !== 'readback'; i++) {
      const k = r.prompts.at(-1)?.key;
      const a = k === 'week_work_type' ? 'plaster' : k === 'week_contractor' || k === 'ask_munshi' ? 'Ansari' : k === 'week_more_sites' ? 'nahi' : 'haan';
      r = await engine.handleTurn(r.callId, { text: a, voice: 'match' });
    }
    expect(r.prompts.at(-1)?.key).toBe('readback');
    r = await engine.handleTurn(r.callId, { text: 'haan', voice: 'mismatch' });
    expect(r.applied[0]).toMatchObject({ type: 'saveEntry', ok: true });
    const e = repo.listEntries(manoj).find((x) => x.weekStart === r.weekStart);
    expect(e?.voiceMatch).toBe('mismatch');
    expect(repo.listFlags({ workerId: manoj, open: true }).some((f) => f.type === 'voice_mismatch')).toBe(true);
  });
});
