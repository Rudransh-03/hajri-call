/**
 * Reference data that every database needs (also when HAJRI_SKIP_SEED=1): state rules (§8) and
 * referral sources (§15). Idempotent (INSERT OR IGNORE).
 */
import type Database from 'better-sqlite3';

export interface StateRuleSeed {
  state: string;
  mode: 'self_declaration' | 'contractor_certificate';
  countsOtherStates: 0 | 1;
  template: string;
  notes: string;
}

export const STATE_RULES: StateRuleSeed[] = [
  {
    state: 'BR',
    mode: 'self_declaration',
    countsOtherStates: 0,
    template: 'self_declaration_v1',
    notes:
      'Bihar BOCW board accepts a "certificate of having worked for 90 days or self-declaration letter (with nature of work)". Source: bocw.bihar.gov.in; GramSuvidha.',
  },
  {
    state: 'OD',
    mode: 'self_declaration',
    countsOtherStates: 1,
    template: 'self_declaration_v1',
    notes: 'Odisha counts construction days worked in other states. Source: Odisha BOCW board site (bocw.odisha.gov.in).',
  },
  {
    state: 'DL',
    mode: 'contractor_certificate',
    countsOtherStates: 0,
    template: 'contractor_certificate_v1',
    notes: 'Conservative default: employer/contractor attestation. Source: Indus Action BOCW validation report (2024/25).',
  },
  {
    state: 'PB',
    mode: 'contractor_certificate',
    countsOtherStates: 0,
    template: 'contractor_certificate_v1',
    notes: 'Conservative default: employer/contractor attestation. Source: Indus Action BOCW validation report (2024/25).',
  },
  {
    state: 'UP',
    mode: 'contractor_certificate',
    countsOtherStates: 0,
    template: 'contractor_certificate_v1',
    notes:
      'Conservative default; UP rules are ambiguous and migrants must register offline. Source: Indus Action BOCW validation report (2024/25).',
  },
  {
    state: 'HR',
    mode: 'contractor_certificate',
    countsOtherStates: 0,
    template: 'contractor_certificate_v1',
    notes: 'Conservative default: employer/contractor attestation. Source: Indus Action BOCW validation report (2024/25).',
  },
];

export const REFERRAL_SOURCES = [
  { id: 'ngo_patna', label: 'Partner NGO Patna', kind: 'partner' },
  { id: 'cement_meet', label: 'Cement company mason meet', kind: 'campaign' },
  { id: 'coworker', label: 'Co-worker referral', kind: 'coworker' },
] as const;

export function seedReferenceData(db: Database.Database): void {
  const rule = db.prepare(
    'INSERT OR IGNORE INTO state_rules(state, mode, counts_other_states, template, notes) VALUES (?, ?, ?, ?, ?)',
  );
  const src = db.prepare('INSERT OR IGNORE INTO referral_sources(id, label, kind) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const r of STATE_RULES) rule.run(r.state, r.mode, r.countsOtherStates, r.template, r.notes);
    for (const s of REFERRAL_SOURCES) src.run(s.id, s.label, s.kind);
  })();
}
