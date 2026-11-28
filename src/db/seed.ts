/**
 * Demo seed (spec §15): Patna, Bihar. Every week is RELATIVE to clock.now() at seed time, so the
 * demo works on any date. Levels are never hard-coded: they come from running the real trust
 * engine over every site-week; flags come from the real fraud rules; Irfan's declaration from the
 * real declaration code; the blocked 4th worker on the family phone from the real createWorker effect.
 *
 * Key facts (asserted by tests/unit/db/seed.test.ts):
 *  - Ramesh Kumar: exactly 84 counted days over 15 weeks, ending 2 weeks before the current week, so
 *    the current AND previous weeks are open to log.
 *  - Suresh and Ali overlap Ramesh at Bailey Road (chunai) and BOTH have current-week Bailey Road chunai
 *    entries, so Ramesh logging this week there becomes coworker_confirmed live.
 *  - Sharma's phone is trusted (named by 3 independent workers, not a worker phone); a few Ramesh
 *    weeks are contractor_confirmed through contractor_confirmations rows.
 */
import type { ISODate, WorkType } from '@/contracts';
import { generate } from '@/domain/declaration';
import { applyEffects } from '@/domain/effects';
import { evaluate } from '@/domain/fraud';
import { recomputeAll } from '@/domain/trust';
import { vectorToBlob } from '@/domain/voice';
import { addDays, addWeeks, IST_OFFSET_MS, parseDate, weekStartOf } from '@/domain/week';
import { now } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { log } from '@/lib/logger';
import { getDb } from './index';

type SiteKey = 'bailey' | 'danapur' | 'kankarbagh';

const SITES: Record<SiteKey, { spoken: string; latin: string; contractor: ContractorKey }> = {
  bailey: { spoken: 'बेली रोड वाली साइट', latin: 'Bailey Road wali site', contractor: 'sharma' },
  danapur: { spoken: 'दानापुर नया फ्लैट', latin: 'Danapur naya flat', contractor: 'yadav' },
  kankarbagh: { spoken: 'कंकड़बाग मार्केट', latin: 'Kankarbagh market', contractor: 'ansari' },
};

type ContractorKey = 'sharma' | 'yadav' | 'ansari';
const CONTRACTORS: Record<ContractorKey, { spoken: string; latin: string; phone: string }> = {
  sharma: { spoken: 'शर्मा', latin: 'Sharma', phone: '+919431012345' },
  yadav: { spoken: 'यादव', latin: 'Yadav', phone: '+919546001122' },
  ansari: { spoken: 'अंसारी', latin: 'Ansari', phone: '+919334455667' },
};

/** Phone shared by a family of three (E19 cap demo). */
export const FAMILY_PHONE = '+917654321098';
export const RAMESH_PHONE = '+919876543210';

interface SeedWeek {
  k: number; // weeks before the current week (0 = current)
  site: SiteKey;
  days: number;
  work: WorkType;
}

interface SeedWorker {
  key: string;
  spoken: string;
  latin: string;
  father: string;
  age: number;
  village: string;
  phone: string;
  referral: 'ngo_patna' | 'cement_meet' | 'coworker';
  join: { k: number; dow: number; hh: number; mm?: number }; // dow 0 = Monday
  consent: boolean;
  voice?: 'own' | { like: string };
  weeks: SeedWeek[];
}

function run(site: SiteKey, work: WorkType, ks: number[], days: number[]): SeedWeek[] {
  if (ks.length !== days.length) throw new Error('seed: weeks/days length mismatch');
  return ks.map((k, i) => ({ k, site, work, days: days[i] }));
}

const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i); // from ≥ to, descending

export const SEED_WORKERS: SeedWorker[] = [
  {
    key: 'ramesh',
    spoken: 'रमेश कुमार',
    latin: 'Ramesh Kumar',
    father: 'Shyam Lal',
    age: 34,
    village: 'Phulwari',
    phone: RAMESH_PHONE,
    referral: 'ngo_patna',
    join: { k: 18, dow: 0, hh: 10 },
    consent: true,
    voice: 'own',
    // 15 weeks, k = 16 … 2, total 84 days.
    weeks: [
      ...run('danapur', 'slab', [16, 15], [6, 5]),
      ...run('bailey', 'chunai', [14, 13, 12, 11], [6, 6, 5, 6]),
      ...run('danapur', 'plaster', [10], [4]),
      ...run('bailey', 'chunai', [9, 8, 7, 6, 5, 4, 3, 2], [6, 6, 5, 6, 6, 5, 6, 6]),
    ],
  },
  {
    key: 'suresh',
    spoken: 'सुरेश पासवान',
    latin: 'Suresh Paswan',
    father: 'Ram Lakhan Paswan',
    age: 29,
    village: 'Naubatpur',
    phone: '+919835012345',
    referral: 'coworker',
    join: { k: 15, dow: 1, hh: 18 },
    consent: true,
    voice: 'own',
    weeks: [
      ...run('bailey', 'chunai', [14, 13, 12, 11, 9, 8, 7, 5, 4, 3, 2], [6, 5, 6, 6, 5, 6, 6, 5, 6, 6, 5]),
      // Last week too, so the demo contractor call (made for the previous week) has names to read.
      ...run('bailey', 'chunai', [1], [6]),
      ...run('bailey', 'chunai', [0], [4]),
    ],
  },
  {
    key: 'ali',
    spoken: 'अली हुसैन',
    latin: 'Ali Hussain',
    father: 'Mohammad Hussain',
    age: 41,
    village: 'Sabzibagh',
    phone: '+917004512398',
    referral: 'cement_meet',
    join: { k: 13, dow: 2, hh: 17 },
    consent: false,
    voice: 'own',
    weeks: [
      ...run('bailey', 'chunai', [12, 11, 10, 9, 7, 6, 5, 4, 3, 2], [5, 6, 6, 5, 6, 5, 6, 6, 5, 6]),
      ...run('bailey', 'chunai', [1], [5]),
      ...run('bailey', 'chunai', [0], [4]),
    ],
  },
  {
    key: 'irfan',
    spoken: 'मोहम्मद इरफ़ान',
    latin: 'Mohammad Irfan',
    father: 'Abdul Rashid',
    age: 38,
    village: 'Kankarbagh',
    phone: '+919431178654',
    referral: 'ngo_patna',
    join: { k: 18, dow: 3, hh: 11, mm: 30 },
    consent: true,
    voice: 'own',
    // 17 weeks, k = 18 … 2, total 96 days → eligible; gets a declaration.
    weeks: run('kankarbagh', 'plaster', range(18, 2), [6, 6, 5, 6, 6, 5, 6, 6, 5, 6, 6, 6, 5, 6, 6, 5, 5]),
  },
  {
    key: 'sunita',
    spoken: 'सुनीता देवी',
    latin: 'Sunita Devi',
    father: 'Bhola Prasad',
    age: 31,
    village: 'Gardanibagh',
    phone: '+918210334567',
    referral: 'ngo_patna',
    join: { k: 13, dow: 0, hh: 16 },
    consent: false,
    voice: 'own',
    weeks: run('kankarbagh', 'plaster', range(12, 3), [6, 5, 6, 5, 6, 5, 6, 5, 6, 5]), // 55
  },
  {
    key: 'lalan',
    spoken: 'ललन राम',
    latin: 'Lalan Ram',
    father: 'Ram Pravesh Ram',
    age: 45,
    village: 'Fatuha',
    phone: FAMILY_PHONE,
    referral: 'coworker',
    join: { k: 10, dow: 1, hh: 9 },
    consent: false,
    weeks: run('kankarbagh', 'mitti', range(9, 5), [6, 6, 5, 6, 5]), // 28
  },
  {
    key: 'deepak',
    spoken: 'दीपक राम',
    latin: 'Deepak Ram',
    father: 'Ram Pravesh Ram',
    age: 22,
    village: 'Fatuha',
    phone: FAMILY_PHONE,
    referral: 'coworker',
    join: { k: 7, dow: 0, hh: 9 },
    consent: false,
    weeks: run('kankarbagh', 'plaster', [6, 5], [6, 6]), // 12
  },
  {
    key: 'pooja',
    spoken: 'पूजा देवी',
    latin: 'Pooja Devi',
    father: 'Shiv Nath Ram',
    age: 24,
    village: 'Fatuha',
    phone: FAMILY_PHONE,
    referral: 'coworker',
    join: { k: 7, dow: 0, hh: 9, mm: 5 },
    consent: false,
    weeks: run('kankarbagh', 'other', [6, 5], [4, 4]), // 8
  },
  {
    key: 'manoj',
    spoken: 'मनोज राय',
    latin: 'Manoj Rai',
    father: 'Baleshwar Rai',
    age: 27,
    village: 'Maner',
    phone: '+919708123456',
    referral: 'cement_meet',
    join: { k: 11, dow: 4, hh: 10 },
    consent: false,
    voice: { like: 'rajesh' }, // F2 example: same voice as Rajesh on a different SIM
    weeks: run('danapur', 'slab', range(10, 4), [6, 5, 5, 6, 5, 5, 5]), // 37
  },
  {
    key: 'rajesh',
    spoken: 'राजेश महतो',
    latin: 'Rajesh Mahto',
    father: 'Jagdish Mahto',
    age: 36,
    village: 'Bihta',
    phone: '+919955667788',
    referral: 'cement_meet',
    join: { k: 15, dow: 5, hh: 12 },
    consent: false,
    voice: 'own',
    weeks: run('danapur', 'slab', range(14, 2), [5, 5, 4, 5, 5, 5, 4, 5, 5, 5, 5, 5, 5]), // 63
  },
];

/** Contractor phone claims: [contractor, worker key, phone given]. Deepak gives Rajesh's own number (F8). */
const CLAIMS: [ContractorKey, string, string][] = [
  ['sharma', 'ramesh', CONTRACTORS.sharma.phone],
  ['sharma', 'suresh', CONTRACTORS.sharma.phone],
  ['sharma', 'ali', CONTRACTORS.sharma.phone],
  ['yadav', 'manoj', CONTRACTORS.yadav.phone],
  ['yadav', 'rajesh', CONTRACTORS.yadav.phone],
  ['ansari', 'irfan', CONTRACTORS.ansari.phone],
  ['ansari', 'sunita', CONTRACTORS.ansari.phone],
  ['ansari', 'deepak', '+919955667788'],
];

/** Sharma's "haan" (§4.7): [worker key, k]. */
const SHARMA_YES: [string, number][] = [
  ['ramesh', 5],
  ['ramesh', 4],
  ['ramesh', 3],
  ['suresh', 3],
];

// ───────── helpers ─────────

/** Instant of an IST wall-clock time on an IST date. */
function istInstant(date: ISODate, hh: number, mm = 0): Date {
  return new Date(parseDate(date) + (hh * 60 + mm) * 60_000 - IST_OFFSET_MS);
}

/** Deterministic PRNG so voiceprints are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomVector(rand: () => number, dim = 192): number[] {
  return Array.from({ length: dim }, () => rand() * 2 - 1);
}

const TRANSCRIPT_Q = ['week_days', 'site', 'is_construction', 'work_type', 'readback'];

export function seedDemoData(): void {
  const db = getDb();
  const n = (db.prepare('SELECT COUNT(*) AS n FROM workers').get() as { n: number }).n;
  if (n > 0) return;

  const at = now();
  const cur = weekStartOf(at);
  const weekOf = (k: number) => addWeeks(cur, -k);
  const ids = new Map<string, string>();
  const siteIds = {} as Record<SiteKey, string>;
  const contractorIds = {} as Record<ContractorKey, string>;
  const rand = mulberry32(0x4a1e1);

  db.transaction(() => {
    // Contractors and sites
    for (const [key, c] of Object.entries(CONTRACTORS) as [ContractorKey, (typeof CONTRACTORS)[ContractorKey]][]) {
      const id = newId();
      contractorIds[key] = id;
      db.prepare('INSERT INTO contractors(id, name_spoken, name_latin, phone) VALUES (?, ?, ?, ?)').run(id, c.spoken, c.latin, c.phone);
    }
    for (const [key, s] of Object.entries(SITES) as [SiteKey, (typeof SITES)[SiteKey]][]) {
      const id = newId();
      siteIds[key] = id;
      db.prepare(`INSERT INTO sites(id, name_spoken, name_latin, district, state) VALUES (?, ?, ?, 'Patna', 'BR')`).run(id, s.spoken, s.latin);
    }

    const insWorker = db.prepare(
      `INSERT INTO workers(id, name_spoken, name_latin, father_name_spoken, age, village, district, home_state, work_state,
                           preferred_day, preferred_time, call_mode, consent_at, contractor_call_consent, referral_source, status,
                           created_at, current_site_id, current_contractor_id, current_work_type)
       VALUES (?, ?, ?, ?, ?, ?, 'Patna', 'BR', 'BR', 0, '19:00', 'weekly', ?, ?, ?, 'active', ?, ?, ?, ?)`,
    );
    const insPhone = db.prepare('INSERT INTO phones(number, worker_id, active, linked_at, pending) VALUES (?, ?, 1, ?, 0)');
    const insCall = db.prepare(
      `INSERT INTO calls(id, worker_id, phone, direction, purpose, started_at, ended_at, outcome, stt_provider, extractor, transcript_json)
       VALUES (?, ?, ?, 'simulated', ?, ?, ?, 'completed', 'typed', 'rules', ?)`,
    );
    const insEntry = db.prepare(
      `INSERT INTO entries(id, worker_id, week_start, site_id, contractor_id, contractor_unknown, days, is_construction, work_type,
                           level, voice_match, channel, call_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, 1, ?, 'self_declared', 'unknown', 'browser', ?, 'saved', ?)`,
    );
    const insVoice = db.prepare(`INSERT INTO voiceprints(worker_id, embedding, model, created_at) VALUES (?, ?, 'seed-demo-192', ?)`);
    const vectors = new Map<string, number[]>();

    SEED_WORKERS.forEach((w, idx) => {
      const id = newId();
      ids.set(w.key, id);
      const joined = istInstant(addDays(weekOf(w.join.k), w.join.dow), w.join.hh, w.join.mm ?? 0).toISOString();
      const last = w.weeks.reduce<SeedWeek | null>((best, x) => (!best || x.k < best.k ? x : best), null);
      insWorker.run(
        id,
        w.spoken,
        w.latin,
        w.father,
        w.age,
        w.village,
        joined,
        w.consent ? 1 : 0,
        w.referral,
        joined,
        last ? siteIds[last.site] : null,
        last ? contractorIds[SITES[last.site].contractor] : null,
        last ? last.work : null,
      );
      insPhone.run(w.phone, id, joined);
      // Onboarding call
      const onboardEnd = new Date(Date.parse(joined) + 2 * 60_000).toISOString();
      insCall.run(
        newId(),
        id,
        w.phone,
        'onboarding',
        joined,
        onboardEnd,
        JSON.stringify([{ q: 'consent', text: 'haan', parsed: true, confidence: 1, via: 'rules', stt: 'typed', at: joined }]),
      );
      // Weekly calls + entries
      for (const wk of w.weeks) {
        const ws = weekOf(wk.k);
        let t = istInstant(addDays(ws, 6), 19, idx);
        if (t.getTime() > at.getTime() - 30 * 60_000) {
          t = new Date(Math.max(istInstant(ws, 0, 5).getTime(), at.getTime() - (60 + idx * 7) * 60_000));
        }
        const started = new Date(t.getTime() - 90_000).toISOString();
        const callId = newId();
        const site = SITES[wk.site];
        const contractor = CONTRACTORS[site.contractor];
        const turnAt = t.toISOString();
        const turns = [
          { q: TRANSCRIPT_Q[0], text: `${wk.days} din`, parsed: wk.days, confidence: 0.95, via: 'rules', stt: 'typed', at: turnAt },
          { q: TRANSCRIPT_Q[1], text: `${site.latin}, ${contractor.latin} thekedar`, parsed: site.latin, confidence: 0.9, via: 'rules', stt: 'typed', at: turnAt },
          { q: TRANSCRIPT_Q[2], text: 'haan', parsed: true, confidence: 1, via: 'rules', stt: 'typed', at: turnAt },
          { q: TRANSCRIPT_Q[3], text: wk.work, parsed: wk.work, confidence: 0.95, via: 'rules', stt: 'typed', at: turnAt },
          { q: TRANSCRIPT_Q[4], text: 'haan', parsed: true, confidence: 1, via: 'rules', stt: 'typed', at: turnAt },
        ];
        insCall.run(callId, id, w.phone, 'weekly', started, turnAt, JSON.stringify(turns));
        insEntry.run(newId(), id, ws, siteIds[wk.site], contractorIds[site.contractor], wk.days, wk.work, callId, turnAt);
      }
      // Voiceprints (Manoj copies Rajesh's voice → F2)
      if (w.voice === 'own') vectors.set(w.key, randomVector(rand));
    });
    for (const w of SEED_WORKERS) {
      if (w.voice && w.voice !== 'own') {
        const base = vectors.get(w.voice.like);
        if (base) vectors.set(w.key, base.map((x) => x + (rand() - 0.5) * 0.1));
      }
    }
    for (const [key, v] of vectors) insVoice.run(ids.get(key)!, vectorToBlob(v), at.toISOString());

    // Contractor phone claims (F8) and Sharma's "haan" rows (§4.7)
    const insClaim = db.prepare('INSERT INTO contractor_phone_claims(contractor_id, worker_id, phone, created_at) VALUES (?, ?, ?, ?)');
    for (const [c, wk, phone] of CLAIMS) {
      const w = db.prepare('SELECT created_at FROM workers WHERE id = ?').get(ids.get(wk)!) as { created_at: string };
      insClaim.run(contractorIds[c], ids.get(wk)!, phone, w.created_at);
    }
    const insConf = db.prepare(
      `INSERT INTO contractor_confirmations(id, contractor_id, site_id, week_start, worker_id, answer, created_at) VALUES (?, ?, ?, ?, ?, 'yes', ?)`,
    );
    for (const [wk, k] of SHARMA_YES) {
      const ws = weekOf(k);
      insConf.run(newId(), contractorIds.sharma, siteIds.bailey, ws, ids.get(wk)!, istInstant(addDays(ws, 6), 20).toISOString());
    }

    // Real engines: contractor trust (F8), site establishment (F4), levels (§9.1) for every site-week.
    recomputeAll();

    // A 4th person tries to join on the family phone → blocked by the real createWorker effect (F1, E19).
    const callId = newId();
    const t = new Date(at.getTime() - 26 * 60 * 60_000).toISOString();
    db.prepare(
      `INSERT INTO calls(id, phone, direction, purpose, started_at, ended_at, outcome, transcript_json) VALUES (?, ?, 'simulated', 'onboarding', ?, ?, 'completed', '[]')`,
    ).run(callId, FAMILY_PHONE, t, t);
    applyEffects(
      [
        {
          type: 'createWorker',
          phone: FAMILY_PHONE,
          callId,
          worker: {
            nameSpoken: 'गुड्डू राम',
            nameLatin: 'Guddu Ram',
            fatherNameSpoken: 'Ram Pravesh Ram',
            age: 19,
            village: 'Fatuha',
            district: 'Patna',
            homeState: 'BR',
            workState: 'BR',
            preferredDay: 0,
            preferredTime: '19:00',
            referralSource: 'coworker',
            consentAt: t,
          },
        },
      ],
      { callId },
    );

    // Real fraud rules over every worker (F2 voice_reuse, F8 contractor_unverified, …).
    for (const id of ids.values()) evaluate(id);

    // Irfan is eligible: his declaration comes from the real generator.
    try {
      generate(ids.get('irfan')!, 'BR');
    } catch (e) {
      log.warn('seed.declaration_failed', { error: String(e) });
    }
  })();
}
