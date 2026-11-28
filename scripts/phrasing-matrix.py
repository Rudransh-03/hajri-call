#!/usr/bin/env python3
"""
Phrasing matrix: many natural ways of answering each question (Hinglish, fillers, sentences,
Devanagari as Chrome hi-IN returns it, Bhojpuri/Maithili number words, English) plus rubbish,
each sent as a REAL answer to that question through the HTTP API of a fresh app container.
Each case is its own short call, hung up after the check (nothing half-done is saved).

Usage: python3 scripts/phrasing-matrix.py [image]          → exit 1 if any case fails

Expectations:
  days=N        the call understood N days and moved on to the site question (N=0: the 0-day path)
  vague         a range / vague amount → asks for an exact number, saves nothing
  next:K        the next question asked has key K
  saved         the week was saved (only after a clear "haan" at read-back)
  reask         not understood: the same question again (or its simpler re-ask / buttons), nothing saved, call live
  redirect      off-topic or abuse: steered back (or, for abuse twice, ended politely); nothing saved
  work=T        work type T understood, then the read-back
  live          call still going
"""
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request

IMAGE = sys.argv[1] if len(sys.argv) > 1 else 'hajri-call:local'
PORT = 3411
BASE = f'http://localhost:{PORT}'
NAME = 'hajri-phrasing'

REASK_KEYS = {'repeat_simpler', 'exact_number', 'button_fallback', 'keypad_fallback', 'not_understood', 'repeat_name', 'repeat_age',
              'repeat_state', 'too_many_days'}


def sh(c):
    return subprocess.run(c, shell=True, capture_output=True, text=True)


def http(method, path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={'Content-Type': 'application/json'})
    try:
        return 200, json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or '{}')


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
q = sh(f"""docker exec {NAME} node -e "const D=require('better-sqlite3');const db=new D('/app/data/hajri.db',{{readonly:true}});console.log(JSON.stringify(db.prepare('SELECT id,name_latin n FROM workers').all()))" """)
W = {x['n']: x['id'] for x in json.loads(q.stdout)}
RAMESH = W['Ramesh Kumar']

# Answers that lead up to each question.
WEEKLY_PATHS = {
    'week_days': [],
    'week_site': ['5 din'],
    'confirm_site': ['5 din', 'Bailey Road wali site'],
    'week_more_sites': ['5 din', 'Bailey Road wali site', 'haan'],
    'week_is_construction': ['5 din', 'Bailey Road wali site', 'haan', 'nahi'],
    'week_work_type': ['5 din', 'Bailey Road wali site', 'haan', 'nahi', 'haan'],
    'readback': ['5 din', 'Bailey Road wali site', 'haan', 'nahi', 'haan', 'chunai'],
    'readback_nc': ['5 din', 'Bailey Road wali site', 'haan', 'nahi', 'nahi'],
    'week_contractor': ['5 din', 'Gandhi Maidan ke paas nayi site'],
    'ask_munshi': ['5 din', 'Gandhi Maidan ke paas nayi site', 'pata nahi'],
    'contractor_phone': ['5 din', 'Gandhi Maidan ke paas nayi site', 'Verma ji'],
    'which_wrong': ['5 din', 'Bailey Road wali site', 'haan', 'nahi', 'haan', 'chunai', 'na'],
}
ONB_PATHS = {
    'consent': [],
    'ask_prior': ['haan'],
    'ask_name': ['haan', 'nahi'],
    'ask_father': ['haan', 'nahi', 'Vijay Kumar'],
    'ask_age': ['haan', 'nahi', 'Vijay Kumar', 'Ramdeo Prasad'],
    'ask_village': ['haan', 'nahi', 'Vijay Kumar', 'Ramdeo Prasad', 'pachchis'],
    'ask_state': ['haan', 'nahi', 'Vijay Kumar', 'Ramdeo Prasad', 'pachchis', 'Maner, Patna'],
    'ask_slot': ['haan', 'nahi', 'Vijay Kumar', 'Ramdeo Prasad', 'pachchis', 'Maner, Patna', 'Bihar'],
}
CASES = []


def C(q, ans, exp):
    CASES.append((q, ans, exp))


RUBBISH = ['asdfgh', 'hello hello', 'kya bola aapne', 'hmm', '...', 'tujhe dekha to ye jaana sanam', 'awaaz nahi aa rahi', 'ek minute ruko']

# ── days ──
for a, n in [('paanch', 5), ('5', 5), ('paanch din', 5), ('maine paanch din kaam kiya', 5), ('is hafte paanch din', 5), ('bas paanch din hi', 5),
             ('panch', 5), ('पांच', 5), ('पाँच दिन', 5), ('५', 5), ('5 दिन', 5), ('5 दिन काम किया', 5), ('ek', 1), ('do din', 2), ('teen', 3),
             ('char din', 4), ('chhah', 6), ('chhe din', 6), ('che din', 6), ('saat din', 7), ('sat din', 7), ('hafte mein chaar din', 4),
             ('sirf do din mila', 2), ('arre paanch din', 5), ('matlab chaar din', 4), ('ji paanch', 5), ('five days', 5), ('three', 3),
             ('dui din', 2), ('tini din', 3), ('chhau din', 6), ('din paanch', 5), ('paanch paanch din', 5),
             ('haan bhai is hafte to chaar din hi kaam mila baaki din baarish thi', 4), ('ek bhi din nahi', 0), ('nahi mila kaam', 0),
             ('kaam nahi mila is hafte', 0)]:
    C('week_days', a, f'days={n}')
for a in ['do teen din', 'teen-chaar', '4-5 din', 'lagbhag paanch', 'pura hafta', 'hafte bhar', 'roz', 'chaar paanch din']:
    C('week_days', a, 'vague')
for a in RUBBISH + ['ठीक है', 'aaaa', 'blah blah']:
    C('week_days', a, 'reask')
for a in ['bakwas mat karo', 'cricket match dekh raha hoon']:
    C('week_days', a, 'redirect')

# ── site ──
for a in ['Bailey Road', 'bailey road wali', 'Bailey Road pe', 'Bailey Road ki site', 'baily rod', 'बेली रोड', 'बेली रोड वाली साइट',
          'wahi Bailey Road wali', 'Sharma ji ki site Bailey Road', 'arre wahi Bailey Road', 'Danapur', 'danapur naya flat', 'दानापुर']:
    C('week_site', a, 'next:confirm_site')
for a in ['Rajendra Nagar', 'Boring Road wala mall', 'naya site Anisabad', 'DLF wala tower']:
    C('week_site', a, 'next:week_contractor')
# Excluded: song lyrics ("tujhe dekha to ye jaana sanam") are real words and can't be told apart from an
# unknown place name by rules; the read-back ("... Sahi hai?") is what catches them.
NOT_LYRICS = [x for x in RUBBISH if 'sanam' not in x]
for a in ['pata nahi', 'yaad nahi', 'naam nahi pata'] + NOT_LYRICS + ['5', 'theek hai']:
    C('week_site', a, 'reask')

# ── yes / no ──
YES = ['haan', 'haan ji', 'ji haan', 'han', 'ha', 'hanji', 'bilkul', 'sahi hai', 'theek hai', 'haan sahi', 'yes', 'हां', 'हाँ', 'जी हाँ', 'सही है', 'ji',
       'haan bhai sahi hai sab', 'arre haan', 'haan haan', 'ok', 'koi galti nahi']
NO = ['nahi', 'nahin', 'na', 'nai', 'nahi ji', 'galat', 'galat hai', 'no', 'नहीं', 'ना', 'नहीं जी', 'gallat', 'galti hai', 'sahi nahi hai', 'सही नहीं है']
for a in YES + ['wahi', 'haan wahi wali', 'वही']:
    C('confirm_site', a, 'next:week_more_sites')
for a in NO:
    C('confirm_site', a, 'next:week_contractor')
for a in ['pata nahi'] + RUBBISH[:4]:
    C('confirm_site', a, 'reask')
for a in YES:
    C('readback', a, 'saved')
for a in NO:
    C('readback', a, 'next:which_wrong')
# "wahi" answers "same as last week?", not "is this all correct?"; "hmm" must not save a week.
for a in ['shayad', 'pata nahi', 'samajh nahi aaya', 'phir se bolo', 'wahi'] + RUBBISH:
    C('readback', a, 'reask')
for a in ['haan', 'haan ek aur', 'haan Danapur mein bhi']:
    C('week_more_sites', a, 'live')
for a in ['nahi', 'bas yahi', 'nahi bas ek hi', 'sirf yahi site', 'नहीं']:
    C('week_more_sites', a, 'next:week_is_construction')
for a in RUBBISH[:4]:
    C('week_more_sites', a, 'reask')
for a in ['haan building ka', 'haan makaan ban raha hai', 'sadak ka kaam', 'haan', 'building', 'हाँ बिल्डिंग']:
    C('week_is_construction', a, 'next:week_work_type')
# Not construction: he is told it won't count, and the call skips the work type (it only cross-checks co-workers).
for a in ['nahi', 'nahi dukaan mein', 'khet mein kaam', 'godown mein loading']:
    C('week_is_construction', a, 'next:readback')
for a in RUBBISH[:4]:
    C('week_is_construction', a, 'reask')

# ── work type ──
for a, wt in [('chunai', 'chunai'), ('chinai', 'chunai'), ('int jodai', 'chunai'), ('eet ka kaam', 'chunai'), ('ईंट जोड़ाई', 'chunai'), ('plaster', 'plaster'),
              ('palastar', 'plaster'), ('ढलाई', 'slab'), ('dhalai', 'slab'), ('lenter', 'slab'), ('chhat dhalai', 'slab'), ('painting', 'painting'),
              ('rang rogan', 'painting'), ('putai', 'painting'), ('tiles', 'tiles'), ('tile lagana', 'tiles'), ('sariya', 'sariya'), ('sariya bandhai', 'sariya'),
              ('rod bandhna', 'sariya'), ('mitti', 'mitti'), ('khudai', 'mitti'), ('mitti bharai', 'mitti'), ('safai', 'other'), ('helper ka kaam', 'other'),
              ('arre bhai chunai ka kaam chal raha tha', 'chunai'), ('brick work', 'chunai')]:
    C('week_work_type', a, f'work={wt}')
for a in ['hmm', 'pata nahi', 'asdfgh', 'kya bola aapne']:
    C('week_work_type', a, 'reask')

# ── questions back / "nahi" as no-name / "sab kuch" (28 Nov hardening) ──
QB = [('kyu?', 'explain_why'), ('matlab?', 'explain_why'), ('kitna paisa lagega?', 'faq_cost'), ('क्यों पूछ रहे हो', 'explain_why'),
      ('phir se boliye', 'repeat_ok'), ('फिर से बोलिए', 'repeat_ok'), ('haan ji bolo', 'repeat_ok'), ('hello', 'repeat_ok'), ('kya bola aapne', 'repeat_ok')]
for qk in ['week_days', 'week_site', 'confirm_site', 'week_contractor', 'ask_munshi', 'week_more_sites', 'week_work_type', 'readback', 'which_wrong']:
    for a, k in QB:
        C(qk, a, f'qb:{k}')
for qk in ['consent', 'ask_name', 'ask_age', 'ask_village', 'ask_slot']:
    for a, k in [('kyu?', 'explain_why'), ('kitna paisa lagega?', 'faq_cost'), ('phir se boliye', 'repeat_ok')]:
        C(qk, a, f'qb:{k}')
for a in ['kyu nahi judega', 'गिनती में नहीं आएगा', 'kyun?', 'matlab?', 'ginti mein kyu nahi']:
    C('readback_nc', a, 'qb:explain_counting')
C('week_is_construction', 'kyu?', 'qb:explain_counting')
for a in ['nahi', 'koi nahi', 'nahi hai', 'मुझे नहीं पता', 'koi thekedar nahi tha']:
    C('week_contractor', a, 'next:ask_munshi')
    C('ask_munshi', a, 'next:week_more_sites')
for a in ['chunai', 'haan', 'sab kuch', '5', 'asdfgh']:
    C('week_contractor', a, 'reask')
    C('ask_munshi', a, 'reask')
for a in ['chunai', 'sab kuch', 'plaster ka kaam']:
    C('week_site', a, 'reask')
for a in ['nahi', 'nahi pata', 'malooom nhi', 'मालूम नहीं', 'number nahi hai mere paas']:
    C('contractor_phone', a, 'next:week_more_sites')
for a in ['sab kuch', 'सब कुछ', 'sab galat', 'poora galat hai']:
    C('which_wrong', a, 'next:week_days')
for a in ['kuch nahi, sahi hai', 'sab sahi hai']:
    C('which_wrong', a, 'next:readback')
C('which_wrong', 'kaam ka type', 'next:week_is_construction')
for a in ['marammat ka kaam', 'pipeline bichhana', 'nahar ki khudai', 'kuan khodna', 'painting', 'site par safai', 'मरम्मत', 'नहर', 'pul banana', 'railway line']:
    C('week_is_construction', a, 'next:week_work_type')
for a in ['kheti', 'factory mein', 'dukaan par', 'ghar ka kaam', 'खेती']:
    C('week_is_construction', a, 'next:readback')
C('week_work_type', 'sab kuch', 'reask')

# ── sign-up ──
for a in ['haan', 'haan ji shuru karo', 'ji', 'theek hai', 'हाँ', 'ok']:
    C('consent', a, 'next:ask_prior')
for a in ['hmm', 'kya', 'asdfgh', 'pata nahi']:
    C('consent', a, 'reask')
for a in ['nahi', 'haan pehle jude the', 'pehle nahi']:
    C('ask_prior', a, 'live')
for a in ['Vijay Kumar', 'mera naam Vijay Kumar hai', 'विजय कुमार', 'ji Vijay']:
    C('ask_name', a, 'next:ask_father')
for a in ['hmm', 'pata nahi', 'kya bola aapne', 'asdfgh', 'haan']:
    C('ask_name', a, 'reask')
for a in ['Ramdeo Prasad', 'pitaji ka naam Ramdeo hai', 'रामदेव प्रसाद']:
    C('ask_father', a, 'next:ask_age')
for a in ['pachchis', '25', '25 saal', 'pachees saal', 'पच्चीस', 'umar 30 saal hai', 'tees']:
    C('ask_age', a, 'next:ask_village')
for a in ['pata nahi', 'hmm', 'asdfgh']:
    C('ask_age', a, 'reask')
for a in ['Maner, Patna', 'Maner Patna', 'gaon Maner zila Patna', 'मनेर पटना', 'Danapur']:
    C('ask_village', a, 'next:ask_state')
for a in ['pata nahi', 'hmm']:
    C('ask_village', a, 'reask')
for a in ['Bihar', 'bihar mein', 'बिहार', 'Delhi']:
    C('ask_state', a, 'next:ask_slot')
for a in ['Ravivar shaam saat baje', 'sunday 7 baje', 'shaniwar subah 8 baje', 'रविवार शाम 7 बजे', 'kabhi bhi']:
    C('ask_slot', a, 'next:ask_current_site')

results = []
phone_n = 0
for qk, ans, exp in CASES:
    if qk in WEEKLY_PATHS:
        st, r = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': RAMESH})
        path = WEEKLY_PATHS[qk]
    else:
        phone_n += 1
        st, r = http('POST', '/api/call/start', {'flow': 'onboarding', 'phone': f'+9197700{phone_n:05d}'})
        path = ONB_PATHS[qk]
    cid = r['callId']
    for a in path:
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': a, 'stt': 'typed'})
    asked = r['prompts'][-1]['key'] if r.get('prompts') else None
    st, r = http('POST', '/api/turn', {'callId': cid, 'text': ans, 'stt': 'typed'})
    keys = [p['key'] for p in r.get('prompts', [])]
    nxt = keys[-1] if keys else None
    parsed = (r.get('heard') or {}).get('parsed')
    effs = [a['type'] for a in r.get('applied', []) if a['ok']]
    saved = 'saveEntry' in effs or 'createWorker' in effs
    live = not r.get('done')
    ok = False
    if exp.startswith('days='):
        n = int(exp.split('=')[1])
        ok = ('zero_days' in keys and 'saveEntry' in effs) if n == 0 else (parsed == n and nxt == 'week_site')
    elif exp == 'vague':
        ok = live and nxt == 'exact_number' and not saved
    elif exp.startswith('work='):
        ok = parsed == exp.split('=')[1] and nxt == 'readback'
    elif exp.startswith('next:'):
        ok = live and nxt == exp[5:]
    elif exp == 'saved':
        ok = 'saveEntry' in effs
    elif exp == 'reask':
        ok = live and not saved and (nxt == asked or nxt in REASK_KEYS or any(k in REASK_KEYS for k in keys))
    elif exp == 'redirect':
        ok = not saved and ('off_topic' in keys or 'off_topic_end' in keys)
    elif exp == 'live':
        ok = live
    elif exp.startswith('qb:'):
        ok = live and not saved and exp[3:] in keys and nxt == asked
    results.append((ok, qk, ans, exp, parsed, keys))
    if live:
        http('POST', f'/api/call/{cid}/hangup', {})

sh(f'docker rm -f {NAME}')
bad = [x for x in results if not x[0]]
for ok, qk, ans, exp, parsed, keys in results:
    print(f'{"ok  " if ok else "FAIL"} {qk:22} {ans!r:52} expect {exp:24} got parsed={parsed!r} → {keys}')
print(f'\n{len(results) - len(bad)}/{len(results)} phrasings handled as expected')
sys.exit(1 if bad else 0)
