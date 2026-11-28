/**
 * Applies dialog effects (contract: EffectsApi). Effects run in order; each runs in its own
 * transaction and NEVER throws: a failure becomes { ok: false, message }.
 */
import type { Effect, EffectResult, EffectsApi, NewWorker } from '@/contracts';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { REFERRAL_SOURCES } from '@/db/reference';
import { now } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { log } from '@/lib/logger';
import { maskPhone, normalizePhone } from '@/lib/phone';
import { isAgeEligible } from './counting';
import { DeclarationError, generate } from './declaration';
import { raiseFlag } from './flags';
import { evaluate, PHONE_CAP } from './fraud';
import { asWorkType, resolveContractor, resolveSite, workerPlace } from './resolve';
import { addSiteAlias, recordContractorPhone, recordPhoneDeclined } from './sites';
import { latinName } from '@/voice/parse/names';
import { recompute, recomputeContractorTrust } from './trust';
import { isLoggableWeek, shortLabel } from './week';
import { codeSmsBody, sendSms, smsConfigured } from '@/telephony/sms';

type SaveEntry = Extract<Effect, { type: 'saveEntry' }>;
type CreateWorker = Extract<Effect, { type: 'createWorker' }>;
type LinkPhone = Extract<Effect, { type: 'linkPhone' }>;
type DeleteWorker = Extract<Effect, { type: 'deleteWorker' }>;
type ContractorAnswer = Extract<Effect, { type: 'contractorAnswer' }>;

class EffectError extends Error {}

function fail(msg: string): never {
  throw new EffectError(msg);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// ───────────────────────── saveEntry ─────────────────────────

function latinOrNull(s: string): string | null {
  const l = latinName(s);
  return l && l !== s ? l : null;
}

/** §4.7/F8: numbers workers gave for contractors (or "don't know", so they're never asked again). */
function applyPhoneClaims(workerId: string, claims: { contractorId: string; phone?: string; declined?: boolean }[]): void {
  for (const c of claims) {
    try {
      if (c.phone) recordContractorPhone(workerId, c.contractorId, c.phone, 'call');
      else if (c.declined) recordPhoneDeclined(workerId, c.contractorId);
    } catch (err) {
      log.warn('contractor.phone_claim_failed', { workerId, contractorId: c.contractorId, error: String(err) });
    }
  }
}

export function saveEntry(e: SaveEntry): EffectResult {
  const db = getDb();
  const at = now();
  if (!isLoggableWeek(e.weekStart, at)) fail(`Week ${e.weekStart} can't be logged now: only the current and previous week are allowed`);
  if (!Array.isArray(e.lines) || e.lines.length === 0) fail('No site lines to save');
  for (const l of e.lines) {
    if (!Number.isInteger(l.days) || l.days < 0 || l.days > 7) fail(`Days must be a whole number 0–7 (got ${String(l.days)})`);
  }
  const total = e.lines.reduce((s, l) => s + l.days, 0);
  if (total > 7) fail(`A week has at most 7 days (lines add up to ${total})`);
  const worker = db.prepare('SELECT status FROM workers WHERE id = ?').get(e.workerId) as { status: string } | undefined;
  if (!worker) fail('Worker not found');
  if (worker.status === 'deleted') fail('Worker record was deleted');
  const place = workerPlace(e.workerId)!;

  const entryIds: string[] = [];
  const affected = new Set<string>();
  const phoneClaims: { contractorId: string; phone?: string; declined?: boolean }[] = [];
  db.transaction(() => {
    const old = db
      .prepare(`SELECT DISTINCT site_id AS s FROM entries WHERE worker_id = ? AND week_start = ? AND status = 'saved' AND site_id IS NOT NULL`)
      .all(e.workerId, e.weekStart) as { s: string }[];
    old.forEach((r) => affected.add(r.s));
    db.prepare(`UPDATE entries SET status = 'void' WHERE worker_id = ? AND week_start = ? AND status = 'saved'`).run(e.workerId, e.weekStart);

    const insert = db.prepare(
      `INSERT INTO entries(id, worker_id, week_start, site_id, contractor_id, contractor_unknown, days, is_construction,
                           work_type, level, voice_match, channel, call_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'self_declared', ?, ?, ?, 'saved', ?)`,
    );
    let mainSite: { id: string; days: number } | null = null;
    // A 0-day week is one line with days 0 (and usually no site): keep exactly one row for it.
    const lines = total === 0 ? [e.lines[0]] : e.lines.filter((l) => l.days > 0);
    for (const l of lines) {
      const siteId = resolveSite(l, place);
      const contractorId = siteId || l.contractorId ? resolveContractor(l, siteId, e.workerId) : null;
      if (siteId && l.siteAlias) addSiteAlias(siteId, l.siteAlias, latinOrNull(l.siteAlias), `worker:${e.workerId}`);
      if (contractorId && l.contractorPhone) phoneClaims.push({ contractorId, phone: l.contractorPhone });
      else if (contractorId && l.contractorPhoneDeclined) phoneClaims.push({ contractorId, declined: true });
      const id = newId();
      insert.run(
        id,
        e.workerId,
        e.weekStart,
        siteId,
        contractorId,
        l.contractorUnknown ? 1 : 0,
        l.days,
        e.isConstruction ? 1 : 0,
        asWorkType(l.workType),
        e.voiceMatch ?? 'unknown',
        e.channel,
        e.callId,
        at.toISOString(),
      );
      entryIds.push(id);
      if (siteId) {
        affected.add(siteId);
        if (!mainSite || l.days > mainSite.days) mainSite = { id: siteId, days: l.days };
      }
    }
    if (mainSite) db.prepare('UPDATE workers SET current_site_id = ? WHERE id = ?').run(mainSite.id, e.workerId);
    for (const s of affected) recompute(s, e.weekStart);
  })();

  applyPhoneClaims(e.workerId, phoneClaims);
  try {
    evaluate(e.workerId);
  } catch (err) {
    log.warn('fraud.evaluate_failed', { workerId: e.workerId, error: String(err) });
  }
  if (e.voiceMatch === 'mismatch') {
    raiseFlag({
      type: 'voice_mismatch',
      severity: 'warn',
      workerId: e.workerId,
      detail: `Voice did not match the enrolled sample for week of ${shortLabel(e.weekStart)}; entry kept`,
    });
  }
  const countedDays = repo.getProgress(e.workerId).countedDays;
  let message = `Saved ${plural(total, 'day')} for week of ${shortLabel(e.weekStart)}`;
  if (!e.isConstruction && total > 0) message += ' (not construction work, so not counted)';
  const levels = entryIds.length
    ? (db.prepare(`SELECT level FROM entries WHERE id IN (${entryIds.map(() => '?').join(',')})`).all(...entryIds) as { level: string }[])
    : [];
  const best = levels.find((r) => r.level === 'contractor_confirmed') ?? levels.find((r) => r.level === 'coworker_confirmed');
  if (best) message += ` · ${best.level.replace('_', '-')}`;
  return { type: 'saveEntry', ok: true, message, data: { entryIds, countedDays, levels: levels.map((r) => r.level) } };
}

// ───────────────────────── createWorker ─────────────────────────

function referralId(raw: string | null): string | null {
  if (!raw) return null;
  const hit = REFERRAL_SOURCES.find((s) => s.id === raw || s.label.toLowerCase() === raw.trim().toLowerCase());
  return hit ? hit.id : raw.trim();
}

export function createWorker(e: CreateWorker): EffectResult {
  const db = getDb();
  const w: NewWorker = e.worker;
  const phone = normalizePhone(e.phone);
  if (!phone) fail(`Invalid phone number: ${e.phone}`);
  if (!w?.nameSpoken?.trim()) fail('Name is required');
  if (!isAgeEligible(w.age)) fail(`Age ${w.age} is outside 18–60; no record is stored (E17/E18)`);

  // F1: a 4th active worker on one phone is blocked.
  const onPhone = repo.countActiveWorkersOnPhone(phone);
  if (onPhone >= PHONE_CAP) {
    const flag = raiseFlag(
      {
        type: 'phone_overloaded',
        severity: 'block',
        phone,
        detail: `Blocked new worker "${w.nameLatin || w.nameSpoken}": ${maskPhone(phone)} already has ${onPhone} active workers (cap ${PHONE_CAP})`,
      },
      { dedupe: false },
    );
    return {
      type: 'createWorker',
      ok: false,
      message: `Blocked: ${maskPhone(phone)} already has ${onPhone} active workers (F1 phone cap)`,
      data: { blocked: true, flagId: flag?.id ?? null },
    };
  }

  const id = newId();
  const at = now().toISOString();
  const onboardClaims: { contractorId: string; phone?: string; declined?: boolean }[] = [];
  db.transaction(() => {
    db.prepare(
      `INSERT INTO workers(id, name_spoken, name_latin, father_name_spoken, age, village, district, home_state, work_state,
                           preferred_day, preferred_time, call_mode, consent_at, contractor_call_consent, referral_source, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'weekly', ?, 0, ?, 'active', ?)`,
    ).run(
      id,
      w.nameSpoken.trim(),
      w.nameLatin?.trim() || null,
      w.fatherNameSpoken?.trim() || null,
      w.age,
      w.village?.trim() || null,
      w.district?.trim() || null,
      w.homeState?.toUpperCase() || null,
      (w.workState || w.homeState)?.toUpperCase() || null,
      Number.isInteger(w.preferredDay) ? w.preferredDay : 0,
      w.preferredTime || '19:00',
      w.consentAt || at,
      referralId(w.referralSource),
      at,
    );
    db.prepare('INSERT INTO phones(number, worker_id, active, linked_at, pending) VALUES (?, ?, 1, ?, 0)').run(phone, id, at);
    db.prepare('DELETE FROM do_not_call WHERE phone = ?').run(phone);
    if (w.currentSite && (w.currentSite.siteName || w.currentSite.siteNameLatin)) {
      const place = workerPlace(id)!;
      const siteId = resolveSite(w.currentSite, place);
      const contractorId = resolveContractor(
        { contractorId: w.currentSite.contractorId, contractorName: w.currentSite.contractorName, contractorNameLatin: w.currentSite.contractorNameLatin },
        siteId,
        id,
      );
      if (siteId && w.currentSite.siteAlias) addSiteAlias(siteId, w.currentSite.siteAlias, latinOrNull(w.currentSite.siteAlias), `worker:${id}`);
      if (contractorId && w.currentSite.contractorPhone) onboardClaims.push({ contractorId, phone: w.currentSite.contractorPhone });
      else if (contractorId && w.currentSite.contractorPhoneDeclined) onboardClaims.push({ contractorId, declined: true });
      db.prepare('UPDATE workers SET current_site_id = ?, current_contractor_id = ?, current_work_type = ? WHERE id = ?').run(
        siteId,
        contractorId,
        asWorkType(w.currentSite.workType),
        id,
      );
    }
    if (e.callId && db.prepare('SELECT 1 FROM calls WHERE id = ?').get(e.callId)) {
      db.prepare('UPDATE calls SET worker_id = ?, phone = COALESCE(phone, ?) WHERE id = ?').run(id, phone, e.callId);
    }
  })();
  applyPhoneClaims(id, onboardClaims);
  try {
    evaluate(id);
  } catch (err) {
    log.warn('fraud.evaluate_failed', { workerId: id, error: String(err) });
  }
  return {
    type: 'createWorker',
    ok: true,
    message: `Registered ${w.nameLatin || w.nameSpoken} on ${maskPhone(phone)}`,
    data: { workerId: id },
  };
}

// ───────────────────────── linkPhone ─────────────────────────

export function linkPhone(e: LinkPhone): EffectResult {
  const db = getDb();
  const phone = normalizePhone(e.phone);
  if (!phone) fail(`Invalid phone number: ${e.phone}`);
  const w = db.prepare('SELECT status FROM workers WHERE id = ?').get(e.workerId) as { status: string } | undefined;
  if (!w) fail('Worker not found');
  if (w.status === 'deleted') fail('Worker record was deleted');
  const others = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT p.worker_id) AS n FROM phones p JOIN workers wk ON wk.id = p.worker_id
          WHERE p.number = ? AND p.active = 1 AND wk.status != 'deleted' AND p.worker_id != ?`,
      )
      .get(phone, e.workerId) as { n: number }
  ).n;
  if (others >= PHONE_CAP) {
    raiseFlag(
      { type: 'phone_overloaded', severity: 'block', phone, workerId: e.workerId, detail: `Link blocked: ${maskPhone(phone)} already has ${others} active workers` },
      { dedupe: false },
    );
    return { type: 'linkPhone', ok: false, message: `Blocked: ${maskPhone(phone)} already has ${others} active workers (F1)` };
  }
  const at = now().toISOString();
  db.transaction(() => {
    if (e.mode === 'active') {
      // §4.5 step 5: the new number becomes the active one; the old ones go inactive (history kept).
      db.prepare('UPDATE phones SET active = 0, unlinked_at = ? WHERE worker_id = ? AND number != ? AND active = 1').run(at, e.workerId, phone);
      db.prepare(
        `INSERT INTO phones(number, worker_id, active, linked_at, pending) VALUES (?, ?, 1, ?, 0)
         ON CONFLICT(number, worker_id) DO UPDATE SET active = 1, pending = 0, unlinked_at = NULL`,
      ).run(phone, e.workerId, at);
      db.prepare(`UPDATE workers SET status = 'active' WHERE id = ? AND status = 'pending_merge'`).run(e.workerId);
    } else {
      // §4.5 step 6: pending link; new weeks log normally, old numbers stay until confirmed.
      db.prepare(
        `INSERT INTO phones(number, worker_id, active, linked_at, pending) VALUES (?, ?, 1, ?, 1)
         ON CONFLICT(number, worker_id) DO UPDATE SET active = 1, pending = 1, unlinked_at = NULL`,
      ).run(phone, e.workerId, at);
      db.prepare(`UPDATE workers SET status = 'pending_merge' WHERE id = ? AND status = 'active'`).run(e.workerId);
    }
  })();
  // A phone change can affect contractor trust (F8: "not a worker phone").
  for (const c of db.prepare('SELECT id FROM contractors WHERE phone = ?').all(phone) as { id: string }[]) recomputeContractorTrust(c.id);
  evaluate(e.workerId);
  return {
    type: 'linkPhone',
    ok: true,
    message: e.mode === 'active' ? `Linked ${maskPhone(phone)}; old numbers marked inactive` : `Linked ${maskPhone(phone)} as pending (re-check next week)`,
  };
}

// ───────────────────────── deleteWorker (E31) ─────────────────────────

export function deleteWorker(e: DeleteWorker): EffectResult {
  const db = getDb();
  const w = db.prepare('SELECT status FROM workers WHERE id = ?').get(e.workerId) as { status: string } | undefined;
  if (!w) fail('Worker not found');
  if (w.status === 'deleted') return { type: 'deleteWorker', ok: true, message: 'Worker data was already deleted' };
  const sites = db
    .prepare(`SELECT DISTINCT site_id AS s, week_start AS wk FROM entries WHERE worker_id = ? AND site_id IS NOT NULL AND status = 'saved'`)
    .all(e.workerId) as { s: string; wk: string }[];
  const at = now().toISOString();
  db.transaction(() => {
    db.prepare(
      `UPDATE workers SET name_spoken = 'Deleted worker', name_latin = NULL, father_name_spoken = NULL, age = NULL, village = NULL,
              status = 'deleted', call_mode = 'stopped', contractor_call_consent = 0, current_site_id = NULL,
              current_contractor_id = NULL, current_work_type = NULL
        WHERE id = ?`,
    ).run(e.workerId);
    db.prepare('DELETE FROM phones WHERE worker_id = ?').run(e.workerId);
    db.prepare('DELETE FROM voiceprints WHERE worker_id = ?').run(e.workerId);
    db.prepare('DELETE FROM declarations WHERE worker_id = ?').run(e.workerId);
    db.prepare(`UPDATE calls SET transcript_json = '[]', session_json = NULL, phone = NULL WHERE worker_id = ?`).run(e.workerId);
    db.prepare(`UPDATE call_schedule SET status = 'cancelled' WHERE worker_id = ? AND status = 'pending'`).run(e.workerId);
    db.prepare('UPDATE flags SET phone = NULL, resolved_at = COALESCE(resolved_at, ?) WHERE worker_id = ?').run(at, e.workerId);
    db.prepare(`UPDATE entries SET call_id = NULL WHERE worker_id = ?`).run(e.workerId);
    // Entries stay (anonymised counts). A deleted worker no longer confirms anyone: re-level.
    const touched = new Set<string>();
    for (const { s, wk } of sites) {
      recompute(s, wk);
      touched.add(s);
    }
  })();
  for (const c of db.prepare('SELECT DISTINCT contractor_id AS c FROM contractor_phone_claims WHERE worker_id = ?').all(e.workerId) as { c: string }[]) {
    recomputeContractorTrust(c.c);
  }
  log.info('worker.deleted', { workerId: e.workerId, reason: e.reason });
  return { type: 'deleteWorker', ok: true, message: 'Personal data deleted; anonymised day counts kept' };
}

// ───────────────────────── contractorAnswer (§4.7, E37, F14; added by agent B) ─────────────────────────

/** F14: a contractor who disputed > 50% of all names read to him (at least 3) is unreliable. */
export const F14_MIN_NAMES = 3;

export function contractorAnswer(e: ContractorAnswer): EffectResult {
  const db = getDb();
  const c = db.prepare('SELECT id, name_latin, name_spoken, unreliable FROM contractors WHERE id = ?').get(e.contractorId) as
    | { id: string; name_latin: string | null; name_spoken: string | null; unreliable: number | null }
    | undefined;
  if (!c) fail('Contractor not found');
  if (!db.prepare('SELECT 1 FROM sites WHERE id = ?').get(e.siteId)) fail('Site not found');
  const confirmed = [...new Set(e.confirmedWorkerIds ?? [])];
  const disputed = [...new Set(e.disputedWorkerIds ?? [])].filter((w) => !confirmed.includes(w));
  const at = now().toISOString();
  const cName = c.name_latin || c.name_spoken || 'Contractor';
  db.transaction(() => {
    const clear = db.prepare('DELETE FROM contractor_confirmations WHERE contractor_id = ? AND site_id = ? AND week_start = ? AND worker_id = ?');
    const ins = db.prepare(
      'INSERT INTO contractor_confirmations(id, contractor_id, site_id, week_start, worker_id, answer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const w of confirmed) {
      clear.run(e.contractorId, e.siteId, e.weekStart, w);
      ins.run(newId(), e.contractorId, e.siteId, e.weekStart, w, 'yes', at);
    }
    for (const w of disputed) {
      clear.run(e.contractorId, e.siteId, e.weekStart, w);
      ins.run(newId(), e.contractorId, e.siteId, e.weekStart, w, 'disputed', at);
    }
  })();
  // Only a "yes" from a trusted phone upgrades (trust.relevelSiteWeek); a dispute never deletes the entry (E37).
  recompute(e.siteId, e.weekStart);

  const totals = db
    .prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN answer = 'disputed' THEN 1 ELSE 0 END) AS d FROM contractor_confirmations WHERE contractor_id = ?`)
    .get(e.contractorId) as { n: number; d: number | null };
  const wasUnreliable = c.unreliable === 1;
  let unreliable = wasUnreliable;
  if (!wasUnreliable && totals.n >= F14_MIN_NAMES && (totals.d ?? 0) / totals.n > 0.5) {
    unreliable = true;
    db.prepare('UPDATE contractors SET unreliable = 1 WHERE id = ?').run(e.contractorId);
    raiseFlag({
      type: 'contractor_unreliable',
      severity: 'warn',
      siteId: e.siteId,
      detail: `${cName} disputed ${totals.d}/${totals.n} names read to him (F14); his disputes no longer raise flags`,
    });
  }
  let flagged = 0;
  if (!unreliable) {
    const site = db.prepare('SELECT name_latin, name_spoken FROM sites WHERE id = ?').get(e.siteId) as { name_latin: string | null; name_spoken: string | null };
    const entryOf = db.prepare(`SELECT id FROM entries WHERE worker_id = ? AND site_id = ? AND week_start = ? AND status = 'saved' LIMIT 1`);
    for (const w of disputed) {
      const entry = entryOf.get(w, e.siteId, e.weekStart) as { id: string } | undefined;
      const f = raiseFlag({
        type: 'contractor_disputed',
        severity: 'warn',
        workerId: w,
        siteId: e.siteId,
        entryId: entry?.id ?? null,
        detail: `${cName} said this worker did not work at ${site.name_latin || site.name_spoken} in the week of ${shortLabel(e.weekStart)}; entry kept for review (E37)`,
      });
      if (f) flagged++;
    }
  }
  let message = `${cName}: ${plural(confirmed.length, 'name')} confirmed, ${disputed.length} disputed`;
  if (unreliable && !wasUnreliable) message += ' · marked unreliable (F14)';
  else if (unreliable && disputed.length) message += ' · disputes ignored (F14)';
  return { type: 'contractorAnswer', ok: true, message, data: { confirmed: confirmed.length, disputed: disputed.length, flagged, unreliable } };
}

// ───────────────────────── SMS (§4.8 step 4) ─────────────────────────

/** Fire-and-forget SMS of the code to the worker's active phone; the status is decided synchronously. */
function smsCode(workerId: string, code: string): 'queued' | 'not_configured' | 'no_phone' {
  if (!smsConfigured()) return 'not_configured';
  const row = getDb()
    .prepare('SELECT p.number, w.name_latin FROM phones p JOIN workers w ON w.id = p.worker_id WHERE p.worker_id = ? AND p.active = 1 ORDER BY p.linked_at DESC LIMIT 1')
    .get(workerId) as { number: string; name_latin: string | null } | undefined;
  if (!row?.number) return 'no_phone';
  void sendSms(row.number, codeSmsBody(code, row.name_latin)).catch(() => {});
  return 'queued';
}

// ───────────────────────── dispatcher ─────────────────────────

function applyOne(effect: Effect): EffectResult {
  const db = getDb();
  switch (effect.type) {
    case 'saveEntry':
      return saveEntry(effect);
    case 'createWorker':
      return createWorker(effect);
    case 'linkPhone':
      return linkPhone(effect);
    case 'flag': {
      const f = raiseFlag({
        type: effect.flagType,
        severity: effect.severity,
        workerId: effect.workerId ?? null,
        phone: effect.phone ? (normalizePhone(effect.phone) ?? effect.phone) : null,
        siteId: effect.siteId ?? null,
        detail: effect.detail,
      });
      return {
        type: 'flag',
        ok: true,
        message: f ? `Flag raised: ${effect.flagType} (${effect.severity})` : `Flag already open: ${effect.flagType}`,
        data: { flagId: f?.id ?? null },
      };
    }
    case 'scheduleCall': {
      if (!db.prepare('SELECT 1 FROM workers WHERE id = ?').get(effect.workerId)) fail('Worker not found');
      const id = newId();
      db.prepare(`INSERT INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES (?, ?, ?, ?, ?, 'pending')`).run(
        id,
        effect.workerId,
        effect.dueAt,
        effect.purpose,
        effect.attempt,
      );
      return { type: 'scheduleCall', ok: true, message: `Scheduled ${effect.purpose} call (attempt ${effect.attempt}) for ${effect.dueAt}`, data: { scheduleId: id } };
    }
    case 'generateDeclaration': {
      try {
        const code = generate(effect.workerId, effect.state);
        const sms = smsCode(effect.workerId, code);
        return {
          type: 'generateDeclaration',
          ok: true,
          message: `Declaration ready: code ${code}${sms === 'queued' ? ' · SMS sent' : ''}`,
          data: { code, sms },
        };
      } catch (err) {
        if (err instanceof DeclarationError) return { type: 'generateDeclaration', ok: false, message: err.message, data: { reason: err.reason } };
        throw err;
      }
    }
    case 'deleteWorker':
      return deleteWorker(effect);
    case 'contractorAnswer':
      return contractorAnswer(effect);
    case 'doNotCall': {
      const phone = normalizePhone(effect.phone) ?? effect.phone;
      db.prepare('INSERT OR IGNORE INTO do_not_call(phone, created_at) VALUES (?, ?)').run(phone, now().toISOString());
      return { type: 'doNotCall', ok: true, message: `${maskPhone(phone)} will not be called again` };
    }
    case 'setContractorConsent': {
      // contractor_consent_asked_at: the weekly call asks this only once (§4.7; agent B).
      const r = db
        .prepare('UPDATE workers SET contractor_call_consent = ?, contractor_consent_asked_at = COALESCE(contractor_consent_asked_at, ?) WHERE id = ?')
        .run(effect.consent ? 1 : 0, now().toISOString(), effect.workerId);
      if (r.changes === 0) fail('Worker not found');
      return {
        type: 'setContractorConsent',
        ok: true,
        message: effect.consent ? 'Contractor may be called to confirm days' : 'Contractor will not be called (no penalty)',
      };
    }
    default: {
      const t = (effect as { type?: string }).type ?? 'unknown';
      return { type: t as EffectResult['type'], ok: false, message: `Unknown effect type: ${t}` };
    }
  }
}

export function applyEffects(effects: Effect[], meta: { callId: string }): EffectResult[] {
  const out: EffectResult[] = [];
  for (const effect of effects ?? []) {
    try {
      out.push(applyOne(effect));
    } catch (err) {
      const message = err instanceof EffectError ? err.message : `Could not apply ${effect?.type}: ${String(err)}`;
      if (!(err instanceof EffectError)) log.error('effect.failed', { type: effect?.type, callId: meta?.callId, error: String(err) });
      out.push({ type: effect?.type ?? 'flag', ok: false, message });
    }
  }
  return out;
}

export const effects = { applyEffects } satisfies EffectsApi;
