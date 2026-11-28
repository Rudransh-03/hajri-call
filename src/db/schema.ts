/**
 * SQLite schema (spec §8) as TS strings, so the Next.js standalone build bundles it
 * (no .sql file to copy at runtime). Migrations are keyed by PRAGMA user_version:
 * MIGRATIONS[i] upgrades the DB from version i to version i + 1.
 */

/** Spec §8, verbatim except `phones` (see the note below). */
const SPEC_SCHEMA = `
CREATE TABLE workers (
  id TEXT PRIMARY KEY,              -- uuid
  name_spoken TEXT NOT NULL,        -- as spoken (Devanagari if available)
  name_latin TEXT,
  father_name_spoken TEXT,
  age INTEGER,
  village TEXT, district TEXT, home_state TEXT,
  work_state TEXT,
  preferred_day INTEGER DEFAULT 0,  -- 0=Sunday
  preferred_time TEXT DEFAULT '19:00',
  call_mode TEXT DEFAULT 'weekly',  -- weekly|monthly|stopped
  consent_at TEXT NOT NULL,
  contractor_call_consent INTEGER DEFAULT 0,
  referral_source TEXT,             -- partner/campaign/coworker id
  status TEXT DEFAULT 'active',     -- active|pending_merge|deleted
  created_at TEXT NOT NULL
);

-- DEVIATION: spec has number as the PRIMARY KEY, which makes "family of 3 on one phone" (E19)
-- and the F1 cap impossible. Key is (number, worker_id) instead; see docs/decisions/A.md.
CREATE TABLE phones (
  number TEXT NOT NULL,             -- E.164
  worker_id TEXT NOT NULL REFERENCES workers(id),
  active INTEGER DEFAULT 1,
  linked_at TEXT, unlinked_at TEXT,
  PRIMARY KEY (number, worker_id)
);
CREATE INDEX idx_phones_worker ON phones(worker_id);

CREATE TABLE voiceprints (
  worker_id TEXT REFERENCES workers(id),
  embedding BLOB NOT NULL,          -- float32 vector
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  name_spoken TEXT, name_latin TEXT,
  district TEXT, state TEXT,
  first_seen_week TEXT,
  distinct_workers INTEGER DEFAULT 0,
  established INTEGER DEFAULT 0     -- 1 when >=3 distinct independent workers across >=2 weeks
);

CREATE TABLE contractors (
  id TEXT PRIMARY KEY,
  name_spoken TEXT, name_latin TEXT,
  phone TEXT,                       -- nullable
  phone_named_by INTEGER DEFAULT 0, -- distinct unrelated workers who gave this number
  phone_trusted INTEGER DEFAULT 0   -- 1 when phone_named_by >= 3 and not a worker phone
);

CREATE TABLE entries (
  id TEXT PRIMARY KEY,
  worker_id TEXT REFERENCES workers(id),
  week_start TEXT NOT NULL,         -- YYYY-MM-DD (Monday)
  site_id TEXT REFERENCES sites(id),
  contractor_id TEXT REFERENCES contractors(id),
  contractor_unknown INTEGER DEFAULT 0,
  days INTEGER NOT NULL CHECK (days BETWEEN 0 AND 7),
  is_construction INTEGER NOT NULL,
  work_type TEXT,
  level TEXT DEFAULT 'self_declared', -- self_declared|coworker_confirmed|contractor_confirmed
  voice_match TEXT DEFAULT 'unknown', -- match|mismatch|unknown
  channel TEXT,                     -- browser|phone
  call_id TEXT,
  status TEXT DEFAULT 'saved',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_entries_worker_week ON entries(worker_id, week_start);
CREATE INDEX idx_entries_site_week ON entries(site_id, week_start);

CREATE TABLE calls (
  id TEXT PRIMARY KEY,
  worker_id TEXT, phone TEXT,
  direction TEXT,                   -- outbound|inbound|simulated
  purpose TEXT,                     -- onboarding|weekly|retry|monthly|merge|contractor|coworker_vouch
  started_at TEXT, ended_at TEXT,
  outcome TEXT,                     -- completed|no_answer|dropped|declined|someone_else
  stt_provider TEXT, extractor TEXT,
  transcript_json TEXT              -- turns: [{q, text, parsed, confidence}]
);

CREATE TABLE call_schedule (
  id TEXT PRIMARY KEY,
  worker_id TEXT, due_at TEXT, purpose TEXT,
  attempt INTEGER DEFAULT 1, status TEXT DEFAULT 'pending'
);

CREATE TABLE flags (
  id TEXT PRIMARY KEY,
  worker_id TEXT, phone TEXT, site_id TEXT, entry_id TEXT,
  type TEXT NOT NULL,               -- see Section 9.3
  severity TEXT NOT NULL,           -- info|warn|block
  detail TEXT, created_at TEXT NOT NULL, resolved_at TEXT
);

CREATE TABLE declarations (
  code TEXT PRIMARY KEY,            -- 6 chars, no 0/O/1/I
  worker_id TEXT, state TEXT,
  snapshot_json TEXT NOT NULL,      -- frozen copy of entries & totals
  record_hash TEXT NOT NULL,        -- sha256 of snapshot
  created_at TEXT, expires_at TEXT
);

CREATE TABLE access_log (
  id TEXT PRIMARY KEY, code TEXT, action TEXT, ip TEXT, user_agent TEXT, at TEXT
);

CREATE TABLE state_rules (
  state TEXT PRIMARY KEY,
  mode TEXT NOT NULL,               -- self_declaration|contractor_certificate
  counts_other_states INTEGER DEFAULT 0,
  template TEXT NOT NULL,
  notes TEXT
);

CREATE TABLE referral_sources (
  id TEXT PRIMARY KEY, label TEXT, kind TEXT, flag_rate REAL DEFAULT 0, disabled INTEGER DEFAULT 0
);
`;

/** Additions agreed for the build (orchestrator + agent A); documented in docs/decisions/A.md. */
const ADDITIONS_V1 = `
-- Server-side dialog session (orchestrator decision).
ALTER TABLE calls ADD COLUMN session_json TEXT;
-- Site / contractor / work type named at onboarding (§4.1 step 8), before any entry exists.
ALTER TABLE workers ADD COLUMN current_site_id TEXT;
ALTER TABLE workers ADD COLUMN current_contractor_id TEXT;
ALTER TABLE workers ADD COLUMN current_work_type TEXT;
-- 1 while a number-change link waits for a voice/co-worker check (§4.5 step 6).
ALTER TABLE phones ADD COLUMN pending INTEGER DEFAULT 0;

CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);

-- Numbers that said "na" to consent or asked never to be called (§4.1, E32).
CREATE TABLE do_not_call (phone TEXT PRIMARY KEY, created_at TEXT NOT NULL);

-- A contractor's answer for one worker-week (§4.7). Only 'yes' from a trusted phone upgrades.
CREATE TABLE contractor_confirmations (
  id TEXT PRIMARY KEY,
  contractor_id TEXT NOT NULL REFERENCES contractors(id),
  site_id TEXT REFERENCES sites(id),
  week_start TEXT NOT NULL,
  worker_id TEXT NOT NULL REFERENCES workers(id),
  answer TEXT NOT NULL CHECK (answer IN ('yes', 'disputed')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cc_site_week ON contractor_confirmations(site_id, week_start);
CREATE INDEX idx_cc_worker ON contractor_confirmations(worker_id);

-- Which worker gave which number for a contractor (F8: trusted only when named by ≥3 unrelated workers).
CREATE TABLE contractor_phone_claims (
  contractor_id TEXT NOT NULL REFERENCES contractors(id),
  worker_id TEXT NOT NULL REFERENCES workers(id),
  phone TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (contractor_id, worker_id, phone)
);

CREATE INDEX idx_phones_number ON phones(number);
CREATE INDEX idx_entries_status_week ON entries(status, week_start);
CREATE INDEX idx_calls_worker ON calls(worker_id, started_at);
CREATE INDEX idx_flags_worker ON flags(worker_id);
CREATE INDEX idx_declarations_worker ON declarations(worker_id);
CREATE INDEX idx_access_code ON access_log(code);
CREATE INDEX idx_schedule_due ON call_schedule(status, due_at);
CREATE INDEX idx_voiceprints_worker ON voiceprints(worker_id);
`;

/** Day-2 additions by agent B (docs/decisions/B.md): contractor-consent "asked" marker (§4.7) and F14. */
const ADDITIONS_V2 = `
-- When the weekly call asked "Kya hum Sharma ji se aapke din confirm kar sakte hain?" (asked once, §4.7).
ALTER TABLE workers ADD COLUMN contractor_consent_asked_at TEXT;
-- F14: 1 once a contractor disputed > 50% of the names read to him; his disputes then stop raising flags.
ALTER TABLE contractors ADD COLUMN unreliable INTEGER DEFAULT 0;
`;

/** Helper review (record_disputed): every void-week and flag resolution is logged with a note. */
const ADDITIONS_V3 = `
CREATE TABLE IF NOT EXISTS review_log (
  id TEXT PRIMARY KEY,
  worker_id TEXT, entry_id TEXT, flag_id TEXT, week_start TEXT,
  action TEXT NOT NULL,             -- void_week | resolve_flag | merge_site | contractor_phone
  note TEXT, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_worker ON review_log(worker_id, at);
-- §4.7/F8: a worker said he doesn't know (or won't give) a contractor's number: never ask him again.
CREATE TABLE IF NOT EXISTS contractor_phone_declined (
  worker_id TEXT NOT NULL, contractor_id TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (worker_id, contractor_id)
);
-- Other names workers use for the same site ("Zoo ke paas wali site" = "Bailey Road wali site").
CREATE TABLE IF NOT EXISTS site_aliases (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  alias_spoken TEXT NOT NULL, alias_latin TEXT,
  source TEXT,                      -- worker:<id> | merge | helper
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_aliases_site ON site_aliases(site_id);
`;

export const MIGRATIONS: readonly string[] = [SPEC_SCHEMA + ADDITIONS_V1, ADDITIONS_V2, ADDITIONS_V3];

export const SCHEMA_VERSION = MIGRATIONS.length;
