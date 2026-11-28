#!/usr/bin/env python3
"""
Branch matrix: drives every dialog branch as a REAL call through the HTTP API of a fresh app
container, and checks what happened against what should happen (written down first).

Usage:  python3 scripts/branch-matrix.py [image] [scenario-filter]
        image defaults to hajri-call:local; each scenario runs on a fresh container (fresh seed).
Output: one line per turn and a PASS/FAIL table; exit code 1 if anything failed.

Expectations per turn (all must hold):
  ask:K     the question asked next (last prompt) has key K
  say:K     some prompt this turn has key K
  nosay:K   no prompt this turn has key K
  eff:T     an effect of type T was applied OK
  noeff:T   no effect of type T was applied
  done:O    the call ended with outcome O
  live      the call is still going
  err:N     the request failed with HTTP N
  text:S    some prompt text contains S (case-insensitive)
"""
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request

IMAGE = sys.argv[1] if len(sys.argv) > 1 else 'hajri-call:local'
ONLY = sys.argv[2] if len(sys.argv) > 2 else ''
PORT = 3410
BASE = f'http://localhost:{PORT}'
NAME = 'hajri-matrix'


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True)


def fresh():
    sh(f'docker rm -f {NAME}')
    r = sh(f'docker run -d --name {NAME} -p {PORT}:3000 -e DEMO_MODE=1 {IMAGE}')
    if r.returncode:
        raise SystemExit(r.stderr)
    for _ in range(60):
        try:
            urllib.request.urlopen(BASE + '/api/health', timeout=2)
            break
        except Exception:
            time.sleep(0.5)
    q = sh(
        f"""docker exec {NAME} node -e "const D=require('better-sqlite3');const db=new D('/app/data/hajri.db',{{readonly:true}});"""
        f"""console.log(JSON.stringify({{w:db.prepare('SELECT id,name_latin n FROM workers').all(),s:db.prepare('SELECT id,name_latin n FROM sites').all(),c:db.prepare('SELECT id,name_latin n FROM contractors').all()}}))" """
    )
    d = json.loads(q.stdout)
    return {'W': {x['n']: x['id'] for x in d['w']}, 'S': {x['n']: x['id'] for x in d['s']}, 'C': {x['n']: x['id'] for x in d['c']}}


def http(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={'Content-Type': 'application/json'})
    try:
        return 200, json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or '{}')
        except Exception:
            return e.code, {}


def check(code, r, expects):
    fails = []
    prompts = r.get('prompts', []) if code == 200 else []
    keys = [p['key'] for p in prompts]
    effs = [(a['type'], a['ok']) for a in r.get('applied', [])] if code == 200 else []
    texts = ' | '.join(p['text'] for p in prompts).lower()
    for e in expects:
        k, _, v = e.partition(':')
        ok = True
        if k == 'ask':
            ok = bool(keys) and keys[-1] == v and not r.get('done')
        elif k == 'say':
            ok = v in keys
        elif k == 'nosay':
            ok = v not in keys
        elif k == 'eff':
            ok = (v, True) in effs
        elif k == 'noeff':
            ok = all(t != v for t, _ in effs)
        elif k == 'done':
            ok = bool(r.get('done')) and r.get('outcome') == v
        elif k == 'live':
            ok = code == 200 and not r.get('done')
        elif k == 'err':
            ok = code == int(v)
        elif k == 'text':
            ok = v.lower() in texts
        if not ok:
            fails.append(e)
    return fails, keys, effs


RESULTS = []


def run(sid, title, start, turns, ids, extra=None):
    """turns: list of (answer, [expects]); answer may be a dict for dtmf/silence."""
    print(f'\n### {sid} {title}')
    start_exp = []
    if turns and turns[0][0] is None:
        start_exp = turns[0][1]
        turns = turns[1:]
    code, r = http('POST', '/api/call/start', start)
    fails, keys, effs = check(code, r, start_exp)
    print(f'  [start] -> {code} {keys} {effs} {"FAIL " + str(fails) if fails else ""}')
    all_fails = [('start', f) for f in fails]
    cid = r.get('callId')
    for ans, exp in turns:
        if not cid:
            break
        body = {'callId': cid}
        if isinstance(ans, dict):
            body.update(ans)
        else:
            body.update({'text': ans, 'stt': 'typed'})
        code, r = http('POST', '/api/turn', body)
        fails, keys, effs = check(code, r, exp)
        shown = ' / '.join(p['text'][:70] for p in r.get('prompts', [])[-2:]) if code == 200 else json.dumps(r)[:120]
        print(f'  > {json.dumps(ans, ensure_ascii=False)[:40]:42} -> {keys} {effs if effs else ""} done={r.get("done")}/{r.get("outcome")}')
        print(f'      "{shown}"')
        if fails:
            print(f'      FAIL: expected {fails}')
            all_fails += [(json.dumps(ans, ensure_ascii=False), f) for f in fails]
    if extra:
        for label, fn in extra:
            ok, info = fn(cid, ids)
            print(f'  [check] {label}: {"ok" if ok else "FAIL"} {info}')
            if not ok:
                all_fails.append((label, info))
    RESULTS.append((sid, title, all_fails))


def db(sql):
    r = sh(f"""docker exec {NAME} node -e "const D=require('better-sqlite3');const db=new D('/app/data/hajri.db',{{readonly:true}});console.log(JSON.stringify(db.prepare(\\"{sql}\\").all()))" """)
    return json.loads(r.stdout or '[]')


def progress(name):
    def f(cid, ids):
        code, r = http('GET', '/api/workers')
        w = next((x for x in r if (x.get('worker', {}).get('nameLatin') or x.get('nameLatin')) == name), None) if isinstance(r, list) else None
        return True, f'{name} countedDays={w and (w.get("progress") or {}).get("countedDays")}'
    return f


def days_of(name, expect):
    def f(cid, ids):
        code, r = http('GET', '/api/workers')
        w = next((x for x in r if (x.get('worker', {}).get('nameLatin')) == name), None)
        got = w and w['progress']['countedDays']
        return got == expect, f'{name} countedDays={got} (expected {expect})'
    return f


# ─────────────────────────── scenarios ───────────────────────────
# Seed (Patna): Ramesh Kumar 84 days (Bailey Road/Sharma + Danapur/Yadav); Suresh Paswan; Ali Hussain;
# Mohammad Irfan (eligible, has a declaration); Sunita Devi; Lalan/Deepak/Pooja share one phone;
# Manoj Rai + Rajesh Mahto share a voiceprint.

def weekly(ids, name, **kw):
    b = {'flow': 'weekly', 'workerId': ids['W'][name]}
    b.update(kw)
    return b


SCEN = []


def S(sid, title, start_fn, turns, extra=None):
    SCEN.append((sid, title, start_fn, turns, extra))


HAPPY = [('6 din', ['ask:week_site']), ('Bailey Road wali site', ['ask:confirm_site']), ('haan', ['ask:week_more_sites']),
         ('nahi', ['ask:week_is_construction']), ('haan', ['ask:week_work_type']), ('chunai', ['ask:readback', 'text:6 din'])]

# --- weekly: days question
S('W01', 'days as digits → site question', lambda i: weekly(i, 'Ramesh Kumar'), [('6 din', ['ask:week_site', 'live'])])
S('W02', 'days as a word ("chhe")', lambda i: weekly(i, 'Ramesh Kumar'), [('chhe', ['ask:week_site'])])
S('W03', 'days in Devanagari digits', lambda i: weekly(i, 'Ramesh Kumar'), [('६ दिन', ['ask:week_site'])])
S('W04', 'days in Devanagari words', lambda i: weekly(i, 'Ramesh Kumar'), [('छह दिन', ['ask:week_site'])])
S('W05', 'range "teen chaar din" → asks for an exact number, then accepts it', lambda i: weekly(i, 'Ramesh Kumar'),
  [('teen chaar din', ['ask:exact_number']), ('chaar', ['ask:week_site'])])
S('W06', '"pura hafta" is vague → exact number', lambda i: weekly(i, 'Ramesh Kumar'), [('pura hafta', ['ask:exact_number'])])
S('W07', '10 days → too many, re-ask', lambda i: weekly(i, 'Ramesh Kumar'), [('das din', ['ask:too_many_days'])])
S('W08', '"kaam nahi mila" → 0 days saved, encouraging line, ends', lambda i: weekly(i, 'Ali Hussain'),
  [('kaam nahi mila', ['say:zero_days', 'eff:saveEntry'])])
S('W09', '"0" → 0 days', lambda i: weekly(i, 'Ali Hussain'), [('0', ['say:zero_days', 'eff:saveEntry'])])
S('W10', 'unclear answer → simpler re-ask, call continues', lambda i: weekly(i, 'Ramesh Kumar'),
  [('aaj mausam accha hai', ['ask:week_days', 'live', 'noeff:saveEntry'])])
S('W11', 'unclear 3 times → button/keypad fallback, still live', lambda i: weekly(i, 'Ramesh Kumar'),
  [('hmm', ['ask:repeat_simpler']), ('arre', ['live']), ('uh', ['live', 'say:button_fallback'])])
S('W12', 'silence once → re-prompt; twice → ends, retry scheduled, nothing saved', lambda i: weekly(i, 'Ramesh Kumar'),
  [({'silence': True}, ['live', 'ask:week_days']), ({'silence': True}, ['done:dropped', 'eff:scheduleCall', 'noeff:saveEntry'])])
S('W13', '"labour card kya hai" → FAQ, then the same question', lambda i: weekly(i, 'Ramesh Kumar'),
  [('labour card kya hai', ['say:faq_labour_card', 'ask:week_days'])])
S('W14', 'asks for a human → helpline, then the same question', lambda i: weekly(i, 'Ramesh Kumar'),
  [('kisi insaan se baat karni hai', ['say:human_help', 'ask:week_days'])])
S('W15', '"band karo" → confirm twice → data deleted', lambda i: weekly(i, 'Sunita Devi'),
  [('band karo', ['live']), ('haan', ['live']), ('haan', ['eff:deleteWorker'])])
S('W16', '"band karo" then "nahi" → cancelled, back to the question', lambda i: weekly(i, 'Sunita Devi'),
  [('band karo', ['live']), ('nahi', ['say:delete_cancelled', 'ask:week_days', 'noeff:deleteWorker'])])
S('W17', 'someone else answers, hands over → greeting again', lambda i: weekly(i, 'Ramesh Kumar'),
  [('main unka beta bol raha hoon', ['ask:someone_else']), ('haan', ['ask:week_days', 'noeff:saveEntry'])])
S('W18', 'someone else, "kal shaam" → call-back tomorrow evening', lambda i: weekly(i, 'Ramesh Kumar'),
  [('main unki patni hoon', ['ask:someone_else']), ('nahi', ['ask:ask_better_time']),
   ('kal shaam', ['done:someone_else', 'eff:scheduleCall', 'text:shaam'])])
S('W19', 'abuse once → redirect; twice → polite end', lambda i: weekly(i, 'Ramesh Kumar'),
  [('bakwas band kar pagal', ['live']), ('chup kar bakwas', ['done:dropped', 'noeff:saveEntry'])])
S('W20', '"mera code" with no code → explains + progress, continues', lambda i: weekly(i, 'Ramesh Kumar'),
  [('mera code bataiye', ['say:no_code', 'ask:week_days'])])
S('W21', '"mera code" when he has one → code read twice', lambda i: weekly(i, 'Mohammad Irfan'),
  [('mera code bataiye', ['say:code_read'])])
S('W22', 'days = 1 → no "other site?" question', lambda i: weekly(i, 'Ramesh Kumar'),
  [('ek din', ['ask:week_site']), ('Bailey Road wali site', ['ask:confirm_site']), ('haan', ['ask:week_is_construction'])])
S('W24', 'unclear 5 times at the days question → polite end, retry tomorrow, nothing saved (never loops)', lambda i: weekly(i, 'Ramesh Kumar'),
  [('hmm', ['live']), ('arre', ['live']), ('uh', ['live', 'say:button_fallback']), ('umm', ['live', 'say:button_fallback']),
   ('pata nahi kya', ['done:dropped', 'say:unclear_end', 'eff:scheduleCall', 'noeff:saveEntry'])])
S('W26', 'non-construction read-back: "kyu nahi judega" → explained, read-back again; then haan saves (not counted)', lambda i: weekly(i, 'Ramesh Kumar'),
  [('6 din', ['ask:week_site']), ('Bailey Road wali site', ['ask:confirm_site']), ('haan', ['ask:week_more_sites']), ('nahi', ['ask:week_is_construction']),
   ('kheti', ['say:non_construction', 'ask:readback']), ('kyu nahi judega', ['say:explain_counting', 'ask:readback', 'noeff:saveEntry']),
   ('गिनती में नहीं आएगा', ['say:explain_counting', 'ask:readback', 'noeff:saveEntry']), ('haan', ['eff:saveEntry'])])
S('W27', '"Kya galat hai?" → "sab kuch" → the whole week asked again, then saved', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('na', ['ask:which_wrong']), ('sab kuch', ['say:restart_week', 'ask:week_days']), ('paanch din', ['ask:week_site']),
           ('Bailey Road wali site', ['ask:confirm_site']), ('haan', ['ask:week_more_sites']), ('nahi', ['ask:week_is_construction']),
           ('haan', ['ask:week_work_type']), ('plaster', ['ask:readback', 'text:5 din']), ('haan', ['eff:saveEntry'])])
S('W28', 'new site, "nahi" for thekedar and munshi → contractor unknown, never "Chunai thekedar"; saved', lambda i: weekly(i, 'Ramesh Kumar'),
  [('6 din', ['ask:week_site']), ('Gandhi Maidan ke paas nayi site', ['ask:week_contractor']), ('chunai', ['ask:week_contractor', 'say:repeat_name']),
   ('nahi', ['ask:ask_munshi']), ('koi nahi', ['ask:week_more_sites']), ('nahi', ['ask:week_is_construction']), ('haan', ['ask:week_work_type']),
   ('chunai', ['ask:readback']), ('haan', ['eff:saveEntry'])])
S('W29', 'questions back mid-call ("kitna paisa lagega?", "phir se boliye", "kyu?") → answered, same question, nothing lost', lambda i: weekly(i, 'Ramesh Kumar'),
  [('kitna paisa lagega?', ['say:faq_cost', 'ask:week_days']), ('6 din', ['ask:week_site']), ('phir se boliye', ['say:repeat_ok', 'ask:week_site']),
   ('Bailey Road wali site', ['ask:confirm_site']), ('kyu?', ['say:explain_why', 'ask:confirm_site']), ('haan', ['ask:week_more_sites'])])
S('W25', 'rubbish at the read-back 4 times → polite end, nothing saved', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('kuch bhi', ['live']), ('asdf', ['live']), ('hmm hmm', ['live']), ('blah', ['done:dropped', 'say:unclear_end', 'noeff:saveEntry'])])
S('W23', '7 days accepted (boundary)', lambda i: weekly(i, 'Ramesh Kumar'), [('saat din', ['ask:week_site'])])

# --- sites / contractors
S('S01', 'known site confirmed → contractor taken from it', lambda i: weekly(i, 'Ramesh Kumar'),
  [('5', ['ask:week_site']), ('Bailey Road', ['ask:confirm_site']), ('haan', ['ask:week_more_sites'])])
S('S02', 'known site rejected → treated as new site, asks contractor', lambda i: weekly(i, 'Ramesh Kumar'),
  [('5', ['ask:week_site']), ('Bailey Road', ['ask:confirm_site']), ('nahi', ['ask:week_contractor']),
   ('Gupta', ['ask:contractor_phone_ask']), ('nahi', ['say:contractor_phone_skip', 'ask:week_more_sites'])])
S('S03', 'new site, contractor unknown → asks munshi → unknown accepted', lambda i: weekly(i, 'Ramesh Kumar'),
  [('5', ['ask:week_site']), ('Rajendra Nagar wali site', ['ask:week_contractor']), ('pata nahi', ['ask:ask_munshi']),
   ('pata nahi', ['ask:week_more_sites'])])
S('S04', 'site answer unclear → re-asks site', lambda i: weekly(i, 'Ramesh Kumar'),
  [('5', ['ask:week_site']), ({'silence': True}, ['live', 'ask:week_site'])])
S('S05', 'two sites, days split 3+2 → read-back names both → saved', lambda i: weekly(i, 'Ramesh Kumar'),
  [('5 din', ['ask:week_site']), ('Bailey Road', ['ask:confirm_site']), ('haan', ['ask:week_more_sites']),
   ('haan', ['ask:site_days']), ('3', ['ask:week_site']), ('Danapur naya flat', ['ask:confirm_site']), ('haan', ['ask:contractor_phone_ask']),
   ('pata nahi', ['ask:site_days']), ('2', ['ask:week_is_construction']), ('haan', ['ask:week_work_type', 'say:about_site']),
   ('chunai', ['ask:week_work_type', 'say:about_site']), ('plaster', ['ask:readback', 'text:danapur', 'text:bailey']), ('haan', ['eff:saveEntry'])])
S('S06', 'two sites whose days don\'t add up → mismatch, re-asked', lambda i: weekly(i, 'Ramesh Kumar'),
  [('5 din', ['ask:week_site']), ('Bailey Road', ['ask:confirm_site']), ('haan', ['ask:week_more_sites']),
   ('haan', ['ask:site_days']), ('3', ['ask:week_site']), ('Danapur naya flat', ['ask:confirm_site']), ('haan', ['ask:contractor_phone_ask']),
   ('pata nahi', ['ask:site_days']), ('3', ['say:sites_mismatch', 'ask:week_site', 'noeff:saveEntry'])])

# --- construction / work type
S('C01', 'not construction → told it won\'t count, saved but not counted', lambda i: weekly(i, 'Ramesh Kumar'),
  [('4', ['ask:week_site']), ('Bailey Road', ['ask:confirm_site']), ('haan', ['ask:week_more_sites']), ('nahi', ['ask:week_is_construction']),
   ('nahi, dukaan mein loading', ['say:non_construction']), ('haan', ['eff:saveEntry'])], [('days unchanged', days_of('Ramesh Kumar', 84))])
S('C02', '"dhalai" → slab', lambda i: weekly(i, 'Ramesh Kumar'), HAPPY[:5] + [('lenter dhalai', ['ask:readback', 'text:slab'])])
S('C03', 'unknown work "safai" → other', lambda i: weekly(i, 'Ramesh Kumar'), HAPPY[:5] + [('safai', ['ask:readback'])])

# --- read-back
S('R01', 'read-back "haan" → saved, progress, 84→90 eligible path', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('haan', ['eff:saveEntry', 'say:saved', 'say:eligible', 'ask:eligible_confirm'])])
S('R02', 'read-back "nahi" → site wrong → re-ask site only', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('nahi', ['ask:which_wrong']), ('site', ['ask:week_site']), ('Danapur naya flat', ['ask:confirm_site']), ('haan', ['ask:readback', 'text:danapur'])])
S('R03', 'read-back "nahi" → contractor wrong → re-ask contractor only', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('nahi', ['ask:which_wrong']), ('thekedar', ['ask:week_contractor']), ('Verma', ['ask:readback', 'text:verma'])])
S('R04', 'read-back "nahi" → days wrong → re-ask days only', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('nahi', ['ask:which_wrong']), ('din', ['ask:week_days']), ('4', ['ask:readback', 'text:4 din'])])
S('R05', 'read-back "nahi" 3 times → try later, NOTHING saved', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('nahi', ['ask:which_wrong']), ('din', ['ask:week_days']), ('5', ['ask:readback']), ('nahi', ['ask:which_wrong']),
           ('din', ['ask:week_days']), ('4', ['ask:readback']), ('nahi', ['noeff:saveEntry', 'say:try_later'])])
S('R06', 'which_wrong unclear → asks again with choices', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('nahi', ['ask:which_wrong']), ('pata nahi', ['ask:which_wrong'])])
S('R07', 'which_wrong "kaam" → work type re-asked', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('nahi', ['ask:which_wrong']), ('kaam', ['live'])])

# --- 90 days
S('E01', '90 reached → summary "haan" → code read twice', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('haan', ['ask:eligible_confirm']), ('haan', ['say:code_read', 'eff:generateDeclaration', 'done:completed'])])
S('E02', 'summary "nahi" → this week wrong → fixed on the call → summary again → code', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('haan', ['ask:eligible_confirm']), ('nahi', ['ask:eligible_which']), ('haan', ['ask:which_wrong']), ('din', ['ask:week_days']),
           ('7', ['ask:readback']), ('haan', ['ask:eligible_confirm', 'eff:saveEntry']), ('haan', ['say:code_read'])])
S('E03', 'summary "nahi" → older weeks wrong → flagged for review, no code', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('haan', ['ask:eligible_confirm']), ('nahi', ['ask:eligible_which']), ('nahi', ['say:earlier_weeks_review', 'eff:flag', 'noeff:generateDeclaration'])])
S('E04', 'fix this week down to 3 days → below 90 → no summary, goodbye', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('haan', ['ask:eligible_confirm']), ('nahi', ['ask:eligible_which']), ('haan', ['ask:which_wrong']), ('din', ['ask:week_days']),
           ('3', ['ask:readback']), ('haan', ['eff:saveEntry', 'nosay:eligible', 'done:completed'])])

IRFAN = [('6 din', ['ask:week_site']), ('Kankarbagh market', ['ask:confirm_site']), ('haan', ['live']), ('nahi', ['ask:week_is_construction']),
         ('haan', ['ask:week_work_type']), ('plaster', ['ask:readback']),
         ('haan', ['eff:saveEntry', 'say:already_eligible', 'ask:code_offer', 'nosay:code_read', 'nosay:eligible', 'noeff:generateDeclaration'])]
S('E07', 'already past 90 with a code (Irfan) → no "Badhai ho", no summary, code NOT read; "nahi" to the offer → goodbye, no new code', lambda i: weekly(i, 'Mohammad Irfan'),
  IRFAN + [('nahi chahiye', ['say:goodbye', 'nosay:code_read', 'noeff:generateDeclaration', 'done:completed'])],
  [('same code as before', lambda cid, ids: same_code(cid, ids['W']['Mohammad Irfan']))])
S('E09', 'already past 90: "haan, naya code chahiye" at the offer → fresh code from the latest entries, read twice', lambda i: weekly(i, 'Mohammad Irfan'),
  IRFAN + [('haan naya code chahiye', ['say:code_read', 'eff:generateDeclaration', 'done:completed'])])
S('E10', 'already past 90: rubbish at the offer → re-asked, then "code bata do" → code', lambda i: weekly(i, 'Mohammad Irfan'),
  IRFAN + [('asdf', ['ask:code_offer']), ('code bata do', ['say:code_read', 'eff:generateDeclaration', 'done:completed'])])
S('E08', 'Ramesh gets his code, then a second call the same week → same code, no new declaration', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('haan', ['ask:eligible_confirm']), ('haan', ['say:code_read', 'eff:generateDeclaration'])],
  [('second call: same code', lambda cid, ids: second_call_same_code(ids['W']['Ramesh Kumar']))])

# --- helper review of a disputed record (record_disputed → helper → review call)
DISPUTE = HAPPY + [('haan', ['ask:eligible_confirm']), ('nahi', ['ask:eligible_which']), ('nahi', ['say:earlier_weeks_review', 'eff:flag'])]
S('E05', 'older weeks disputed → helper resolves → review call → summary → haan → code', lambda i: weekly(i, 'Ramesh Kumar'), DISPUTE,
  [('helper resolves + review call', lambda cid, ids: review_call(ids, void_current=False))])
S('E06', 'helper removes a wrong week → below 90 → review call says progress, no code', lambda i: weekly(i, 'Ramesh Kumar'), DISPUTE,
  [('helper voids week + resolves + review call', lambda cid, ids: review_call(ids, void_current=True))])

# --- weeks
S('K01', 'previous week can be logged', lambda i: weekly(i, 'Ramesh Kumar', weekStart='PREV'), [('5', ['ask:week_site'])])
S('K02', 'a week 3 weeks back is refused', lambda i: weekly(i, 'Ramesh Kumar', weekStart='OLD'), [(None, ['err:400'])])
S('K03', 'logging the same week twice replaces it (no double counting)', lambda i: weekly(i, 'Ramesh Kumar'),
  HAPPY + [('haan', ['eff:saveEntry'])], [('second call', lambda cid, ids: second_call_same_week(ids))])

# --- onboarding
NEW = lambda phone: (lambda i: {'flow': 'onboarding', 'phone': phone})
ONB = [('haan', ['ask:ask_prior']), ('nahi', ['ask:ask_name']), ('Vijay Kumar', ['ask:ask_father']), ('Ramdeo Prasad', ['ask:ask_age']),
       ('pachchis', ['ask:ask_village']), ('Maner, Patna', ['ask:ask_state']), ('Bihar', ['ask:ask_slot']), ('Ravivar shaam saat baje', ['ask:ask_current_site'])]
S('O01', 'full sign-up → worker created', NEW('+919812300101'),
  ONB + [('Bailey Road wali site', ['ask:confirm_site']), ('haan', ['ask:contractor_phone_ask']), ('9431012345', ['ask:contractor_phone_confirm', 'text:9 4 3 1 0 1 2 3 4 5']),
         ('haan', ['say:contractor_phone_saved', 'ask:week_work_type']), ('chunai', ['ask:onboard_readback']), ('haan', ['eff:createWorker', 'done:completed'])],
  [('claim stored for the new worker', lambda cid, ids: claim_for_phone('+919812300101', '+919431012345'))])
S('O02', 'consent "nahi" → do-not-call, nothing stored', NEW('+919812300102'), [('nahi', ['eff:doNotCall', 'done:declined', 'noeff:createWorker'])])
S('O03', 'consent unclear → asked again', NEW('+919812300103'), [('kya bol rahe ho', ['ask:consent'])])
S('O04', 'age 17 → refused, nothing stored', NEW('+919812300104'), ONB[:4] + [('satrah', ['say:under_18', 'noeff:createWorker'])])
S('O05', 'age 65 → told board registers up to 60, nothing stored', NEW('+919812300105'), ONB[:4] + [('painsath', ['noeff:createWorker', 'done:completed'])])
S('O06', 'age unclear → repeat age', NEW('+919812300106'), ONB[:4] + [('pata nahi', ['ask:repeat_age'])])
S('O07', '4th worker on a phone → blocked + flag, before personal questions', NEW('LALAN'), [('haan', ['say:phone_full', 'eff:flag', 'noeff:createWorker'])])
S('O08', 'sign-up read-back "nahi" → questions again from the name', NEW('+919812300108'),
  ONB + [('Bailey Road wali site', ['ask:confirm_site']), ('haan', ['ask:contractor_phone_ask']), ('nahi', ['ask:week_work_type']), ('chunai', ['ask:onboard_readback']), ('nahi', ['ask:ask_name', 'noeff:createWorker'])])
S('O09', 'call time unclear → default Sunday 7 PM, told so', NEW('+919812300109'), ONB[:7] + [('jab marzi', ['ask:ask_current_site', 'text:ravivar'])])
S('O10', 'state unclear → re-asked', NEW('+919812300110'), ONB[:6] + [('pata nahi', ['ask:repeat_state'])])
S('O11', 'no current site → skips site, still created', NEW('+919812300111'), ONB + [('abhi koi site nahi', ['live'])])
S('O12', '"band karo" during sign-up → confirms, do-not-call, nothing stored', NEW('+919812300112'),
  [('haan', ['ask:ask_prior']), ('band karo', ['live']), ('haan', ['live']), ('haan', ['noeff:createWorker'])])
S('O13', 'silence twice during sign-up → ends, nothing stored', NEW('+919812300113'),
  [('haan', ['ask:ask_prior']), ({'silence': True}, ['live']), ({'silence': True}, ['done:dropped', 'noeff:createWorker'])])
S('O15', 'age answer unclear 4 times → polite end, nothing stored (never loops)', NEW('+919812300115'),
  ONB[:4] + [('pata nahi', ['ask:repeat_age']), ('hmm', ['live']), ('umm', ['live']), ('arre', ['done:dropped', 'say:unclear_end', 'noeff:createWorker'])])
S('O14', 'sign-up fully in Devanagari (as Chrome returns speech)', NEW('+919812300114'),
  [('हां', ['ask:ask_prior']), ('नहीं', ['ask:ask_name']), ('संजय यादव', ['ask:ask_father']), ('रामनाथ यादव', ['ask:ask_age']), ('28 साल', ['ask:ask_village']),
   ('दानापुर पटना', ['ask:ask_state', 'text:patna']), ('बिहार', ['ask:ask_slot']), ('रविवार शाम 7 बजे', ['ask:ask_current_site']),
   ('बेली रोड वाली साइट', ['ask:confirm_site']), ('हां', ['ask:contractor_phone_ask']), ('नौ चार तीन एक शून्य एक दो तीन चार पांच', ['ask:contractor_phone_confirm']),
   ('हां', ['ask:week_work_type']), ('चुनाई', ['ask:onboard_readback']), ('हां', ['eff:createWorker'])])

# --- contractor phone (§4.7/F8), keyless browser path
S('P01', 'new contractor → number asked once → digits read back → haan → stored as a claim', lambda i: weekly(i, 'Sunita Devi'),
  [('4 din', ['ask:week_site']), ('Rajendra Nagar wali site', ['ask:week_contractor']), ('Gupta', ['ask:contractor_phone_ask', 'text:gupta']),
   ('98765 43210', ['ask:contractor_phone_confirm', 'text:9 8 7 6 5 4 3 2 1 0']), ('haan', ['say:contractor_phone_saved', 'ask:week_more_sites']),
   ('nahi', ['ask:week_is_construction']), ('haan', ['ask:week_work_type']), ('plaster', ['ask:readback']), ('haan', ['eff:saveEntry'])],
  [('claim stored', lambda cid, ids: claim_for_worker(ids['W']['Sunita Devi'], '+919876543210'))])
S('P02', 'number in words → read back; "nahi" at read-back → asked again → "pata nahi" → skipped, remembered', lambda i: weekly(i, 'Manoj Rai'),
  [('5 din', ['ask:week_site']), ('Anisabad naya mall', ['ask:week_contractor']), ('Verma', ['ask:contractor_phone_ask']),
   ('nau aath saat chhe paanch chaar teen do ek shunya', ['ask:contractor_phone_confirm', 'text:9 8 7 6 5 4 3 2 1 0']),
   ('nahi', ['ask:contractor_phone_retry']), ('pata nahi', ['say:contractor_phone_skip', 'ask:week_more_sites']),
   ('nahi', ['ask:week_is_construction']), ('haan', ['ask:week_work_type']), ('tiles', ['ask:readback']), ('haan', ['eff:saveEntry'])],
  [('not asked again next call', lambda cid, ids: not_asked_again(ids['W']['Manoj Rai'], ['3 din', 'Anisabad naya mall']))])
S('P03', 'rubbish instead of a number twice → skipped for now, call goes on', lambda i: weekly(i, 'Rajesh Mahto'),
  [('2 din', ['ask:week_site']), ('Boring Road wala mall', ['ask:week_contractor']), ('Mishra', ['ask:contractor_phone_ask']),
   ('asdf qwerty', ['ask:contractor_phone_retry']), ('baad mein dekhenge', ['say:contractor_phone_later', 'ask:week_more_sites'])])

# --- same site, different description (aliases) + helper merge
S('A01', '"Zoo ke paas wali site" + Sharma → "Kya yeh Sharma thekedar ki Bailey Road wali site hai?" → haan → alias; co-worker confirmed',
  lambda i: weekly(i, 'Ramesh Kumar'),
  [('6 din', ['ask:week_site']), ('Zoo ke paas wali site', ['ask:week_contractor']), ('Sharma ji', ['ask:confirm_alias_site', 'text:bailey road']),
   ('haan', ['ask:week_more_sites']), ('nahi', ['ask:week_is_construction']), ('haan', ['ask:week_work_type']), ('chunai', ['ask:readback', 'text:bailey road']),
   ('haan', ['eff:saveEntry'])],
  [('co-worker confirmed at Bailey Road', lambda cid, ids: coworker_level(ids['W']['Ramesh Kumar'])),
   ('next worker\'s "zoo ke paas wali site" matches the alias directly', lambda cid, ids: alias_direct(ids['W']['Suresh Paswan']))])
S('A02', 'alias question "nahi" → stays a new site (not merged by mistake)', lambda i: weekly(i, 'Ali Hussain'),
  [('4 din', ['ask:week_site']), ('Gandhi Maidan ke paas', ['ask:week_contractor']), ('Sharma', ['ask:confirm_alias_site']), ('nahi', ['ask:week_more_sites'])])
S('A03', 'helper merges a duplicate site on the dashboard API → entries move, old name becomes an alias', lambda i: weekly(i, 'Ramesh Kumar'),
  [(None, ['ask:week_days'])], [('merge', lambda cid, ids: merge_check(ids))])

# --- number change (merge)
S('M01', 'Ramesh from a new number, identity + last site match → linked, keeps 84 days', NEW('+919812300201'),
  [('haan', ['ask:ask_prior']), ('haan', ['ask:ask_name']), ('Ramesh Kumar', ['ask:ask_father']), ('Shyam Lal', ['ask:ask_village']),
   ('Phulwari, Patna', ['ask:merge_last_site']), ('Bailey Road wali site, Sharma thekedar', ['say:merge_linked', 'eff:linkPhone'])])
S('M02', 'identity matches but wrong last site → not linked, continues as new sign-up', NEW('+919812300202'),
  [('haan', ['ask:ask_prior']), ('haan', ['ask:ask_name']), ('Ramesh Kumar', ['ask:ask_father']), ('Shyam Lal', ['ask:ask_village']),
   ('Phulwari, Patna', ['ask:merge_last_site']), ('Kankarbagh market, Ansari', ['noeff:linkPhone', 'live'])])
S('M03', 'nobody matches → continues as new sign-up', NEW('+919812300203'),
  [('haan', ['ask:ask_prior']), ('haan', ['ask:ask_name']), ('Bholu Prasad', ['ask:ask_father']), ('Ganesh', ['ask:ask_village']),
   ('Bihta, Patna', ['noeff:linkPhone', 'live'])])

# --- contractor
CON = lambda i: {'flow': 'contractor', 'contractorId': i['C']['Sharma'], 'siteId': i['S']['Bailey Road wali site'], 'weekStart': 'PREV'}
S('T01', 'contractor says haan → names confirmed', CON, [(None, ['ask:contractor_batch']), ('haan', ['eff:contractorAnswer', 'done:completed'])])
S('T02', 'contractor names one wrong worker → that one disputed, rest confirmed', CON, [(None, ['ask:contractor_batch']), ('Suresh galat hai', ['eff:contractorAnswer'])])
S('T03', 'contractor says nahi → asks whose name → noted', CON, [(None, ['ask:contractor_batch']), ('nahi', ['ask:contractor_which']), ('Suresh', ['eff:contractorAnswer'])])  # only Suresh is in last week's batch
S('T04', 'angry contractor → apology + never called again', CON, [(None, ['ask:contractor_batch']), ('bakwas band karo, phone mat karna', ['eff:doNotCall'])])
S('T05', 'contractor silent twice → nothing changes', CON, [(None, ['ask:contractor_batch']), ({'silence': True}, ['live']), ({'silence': True}, ['noeff:contractorAnswer'])])
S('T06', 'contractor answers only "hmm" → asked again, nothing confirmed', CON,
  [(None, ['ask:contractor_batch']), ('hmm', ['live', 'noeff:contractorAnswer'])])
S('T07', 'contractor asks a question back ("kaun Suresh? kitne din?") → explained, asked again; then haan confirms', CON,
  [(None, ['ask:contractor_batch']), ('कौन सुरेश? कितने दिन काम किया?', ['say:contractor_explain', 'ask:contractor_batch', 'noeff:contractorAnswer']), ('haan', ['eff:contractorAnswer', 'done:completed'])])

# --- phone keypad
S('D01', 'keypad: 6 for days, 1 = haan', lambda i: weekly(i, 'Ramesh Kumar', channel='phone'),
  [({'dtmf': '6'}, ['ask:week_site']), ('Bailey Road', ['ask:confirm_site']), ({'dtmf': '1'}, ['ask:week_more_sites']), ({'dtmf': '2'}, ['ask:week_is_construction'])])


def review_call(ids, void_current):
    ramesh = ids['W']['Ramesh Kumar']
    flags = db("SELECT id FROM flags WHERE type='record_disputed' AND resolved_at IS NULL")
    if not flags:
        return False, 'no open record_disputed flag'
    if void_current:
        st, r0 = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': ramesh})
        st, v = http('POST', f'/api/workers/{ramesh}/void-week', {'weekStart': r0['weekStart'], 'note': 'Worker says he was at home that week'})
        http('POST', f"/api/call/{r0['callId']}/hangup", {})
        if st != 200 or v.get('voided') != 1:
            return False, f'void-week failed: {st} {v}'
    st, res = http('POST', f"/api/flags/{flags[0]['id']}/resolve", {'note': 'Phoned the worker and checked the record'})
    if st != 200 or not res.get('reviewCallScheduled'):
        return False, f'resolve failed: {st} {res}'
    st, r = http('POST', '/api/call/start', {'flow': 'review', 'workerId': ramesh})
    keys = [p['key'] for p in r.get('prompts', [])]
    if void_current:
        ok = keys == ['review_done', 'progress', 'goodbye'] and r.get('done') and '84' in r['prompts'][1]['text']
        return ok, f'review call: {keys} done={r.get("done")} "{r["prompts"][1]["text"] if len(keys) > 1 else ""}"'
    if keys[-1:] != ['eligible_confirm'] or 'eligible_summary' not in keys or keys[0] != 'review_done':
        return False, f'review call start: {keys}'
    st, r2 = http('POST', '/api/turn', {'callId': r['callId'], 'text': 'haan', 'stt': 'typed'})
    k2 = [p['key'] for p in r2.get('prompts', [])]
    code = next((a.get('data', {}).get('code') for a in r2.get('applied', []) if a['type'] == 'generateDeclaration' and a['ok']), None)
    return ('code_read' in k2 and bool(code)), f'review call: {keys} → haan → {k2} code={code}'


def claim_for_phone(worker_phone, contractor_phone):
    rows = db(f"SELECT cl.phone FROM contractor_phone_claims cl JOIN phones p ON p.worker_id = cl.worker_id WHERE p.number = '{worker_phone}'")
    return any(r['phone'] == contractor_phone for r in rows), f'claims for {worker_phone}: {rows}'


def claim_for_worker(worker_id, contractor_phone):
    rows = db(f"SELECT phone FROM contractor_phone_claims WHERE worker_id = '{worker_id}'")
    return any(r['phone'] == contractor_phone for r in rows), f'claims: {rows}'


def not_asked_again(worker_id, answers):
    st, r = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': worker_id})
    cid = r['callId']
    for a in answers:
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': a, 'stt': 'typed'})
    keys = [p['key'] for p in r.get('prompts', [])]
    if keys and keys[-1] == 'confirm_site':
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': 'haan', 'stt': 'typed'})
        keys = [p['key'] for p in r.get('prompts', [])]
    http('POST', f'/api/call/{cid}/hangup', {})
    return 'contractor_phone_ask' not in keys, f'second call: {keys}'


def coworker_level(worker_id):
    rows = db(f"SELECT e.level, s.name_latin FROM entries e JOIN sites s ON s.id = e.site_id WHERE e.worker_id = '{worker_id}' AND e.status = 'saved' ORDER BY e.created_at DESC LIMIT 1")
    return bool(rows) and rows[0]['level'] == 'coworker_confirmed' and rows[0]['name_latin'] == 'Bailey Road wali site', f'latest entry: {rows}'


def alias_direct(worker_id):
    st, r = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': worker_id})
    cid = r['callId']
    for a in ['5 din', 'zoo ke paas wali site']:
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': a, 'stt': 'typed'})
    http('POST', f'/api/call/{cid}/hangup', {})
    keys = [p['key'] for p in r.get('prompts', [])]
    text = r['prompts'][-1]['text'] if r.get('prompts') else ''
    return keys[-1:] == ['confirm_site'] and 'Bailey Road' in text, f'{keys} "{text}"'


def merge_check(ids):
    sites = db("SELECT id, name_latin FROM sites")
    bailey = next(x['id'] for x in sites if x['name_latin'] == 'Bailey Road wali site')
    # A worker logs the same place under a new name with a new contractor: a duplicate site appears.
    st, r = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': ids['W']['Rajesh Mahto']})
    cid = r['callId']
    for a in ['3 din', 'Rajapur pul ke paas', 'Pandey', 'nahi', 'nahi', 'haan', 'chunai', 'haan']:
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': a, 'stt': 'typed'})
    dup = next((x['id'] for x in db("SELECT id, name_latin FROM sites") if 'rajapur' in (x['name_latin'] or '').lower()), None)
    if not dup:
        return False, 'duplicate site was not created'
    st, m = http('POST', '/api/sites/merge', {'fromSiteId': dup, 'intoSiteId': bailey, 'note': 'Same place: Rajapur pul is next to the Bailey Road site'})
    moved = db(f"SELECT COUNT(*) AS n FROM entries WHERE site_id = '{dup}'")[0]['n']
    alias = db(f"SELECT alias_spoken FROM site_aliases WHERE site_id = '{bailey}'")
    gone = not db(f"SELECT 1 AS x FROM sites WHERE id = '{dup}'")
    ok = st == 200 and m.get('movedEntries', 0) >= 1 and moved == 0 and gone and any('rajapur' in a['alias_spoken'].lower() for a in alias)
    return ok, f'merge → {st} {m}; left on old site={moved}; aliases={alias}'


def same_code(cid, worker_id):
    rows = db(f"SELECT code FROM declarations WHERE worker_id = '{worker_id}'")
    return len(rows) == 1, f'declarations={rows} (expected exactly the seeded one)'


def second_call_same_code(worker_id):
    first = db(f"SELECT code FROM declarations WHERE worker_id = '{worker_id}'")
    st, r = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': worker_id})
    cid = r.get('callId')
    for a in ['6 din', 'Bailey Road wali site', 'haan', 'nahi', 'haan', 'chunai', 'haan']:
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': a, 'stt': 'typed'})
    keys = [p['key'] for p in r.get('prompts', [])]
    offered = 'already_eligible' in keys and keys[-1:] == ['code_offer'] and 'code_read' not in keys and 'eligible' not in keys
    st, r = http('POST', '/api/turn', {'callId': cid, 'text': 'haan', 'stt': 'typed'})  # unchanged entries → the same code
    keys += [p['key'] for p in r.get('prompts', [])]
    after = db(f"SELECT code FROM declarations WHERE worker_id = '{worker_id}'")
    code_line = next((p['text'] for p in r.get('prompts', []) if p['key'] == 'code_read'), '')
    ok = offered and len(first) == 1 and after == first and ', '.join(first[0]['code']) in code_line
    return ok, f'second call {keys}; declarations before={first} after={after}'


def second_call_same_week(ids):
    st, r = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': ids['W']['Ramesh Kumar']})
    cid = r.get('callId')
    for a in ['6 din', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'haan']:
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': a, 'stt': 'typed'})
    st, w = http('GET', '/api/workers')
    got = next(x['progress']['countedDays'] for x in w if x['worker']['nameLatin'] == 'Ramesh Kumar')
    return got == 90, f'after logging the same week twice: {got} (expected 90)'


def main():
    for sid, title, start_fn, turns, extra in SCEN:
        if ONLY and not sid.startswith(ONLY):
            continue
        ids = fresh()
        start = start_fn(ids)
        if start.get('phone') == 'LALAN':
            start['phone'] = db("SELECT number FROM phones p JOIN workers w ON w.id=p.worker_id WHERE w.name_latin='Lalan Ram' AND p.active=1")[0]['number']
        if start.get('weekStart') in ('PREV', 'OLD'):
            st, h = http('GET', '/api/health')
            cur = sh(f"""docker exec {NAME} node -e "const n=new Date(Date.now()+5.5*3600e3);const d=(n.getUTCDay()+6)%7;n.setUTCDate(n.getUTCDate()-d);console.log(n.toISOString().slice(0,10))" """).stdout.strip()
            import datetime
            c = datetime.date.fromisoformat(cur)
            start['weekStart'] = str(c - datetime.timedelta(days=7 if start['weekStart'] == 'PREV' else 21))
        run(sid, title, start, turns, ids, extra)
    sh(f'docker rm -f {NAME}')
    print('\n\n==================== SUMMARY ====================')
    bad = 0
    for sid, title, fails in RESULTS:
        if fails:
            bad += 1
        print(f'{"FAIL" if fails else "pass"}  {sid}  {title}' + (f'\n        {fails}' if fails else ''))
    print(f'\n{len(RESULTS) - bad}/{len(RESULTS)} scenarios pass')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
