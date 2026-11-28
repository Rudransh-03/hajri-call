#!/usr/bin/env python3
"""
Phrasing matrix: many natural ways of answering each question (and rubbish), each sent as a REAL
first answer to that question through the HTTP API. Checks what the call understood and what it
does next. One fresh container; each case is its own short call, abandoned (hung up) after the check.

Usage: python3 scripts/phrasing-matrix.py [image]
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
sh(f'docker run -d --name {NAME} -p {PORT}:3000 -e DEMO_MODE=1 {IMAGE}')
for _ in range(60):
    try:
        urllib.request.urlopen(BASE + '/api/health', timeout=2)
        break
    except Exception:
        time.sleep(0.5)
q = sh(f"""docker exec {NAME} node -e "const D=require('better-sqlite3');const db=new D('/app/data/hajri.db',{{readonly:true}});console.log(JSON.stringify(db.prepare('SELECT id,name_latin n FROM workers').all()))" """)
W = {x['n']: x['id'] for x in json.loads(q.stdout)}
RAMESH = W['Ramesh Kumar']

# Paths that lead up to a question (answers before it), per question.
PATHS = {
    'week_days': [],
    'week_site': ['5 din'],
    'confirm_site': ['5 din', 'Bailey Road wali site'],
    'week_more_sites': ['5 din', 'Bailey Road wali site', 'haan'],
    'week_is_construction': ['5 din', 'Bailey Road wali site', 'haan', 'nahi'],
    'week_work_type': ['5 din', 'Bailey Road wali site', 'haan', 'nahi', 'haan'],
    'readback': ['5 din', 'Bailey Road wali site', 'haan', 'nahi', 'haan', 'chunai'],
}
# (question, answer, expected parsed value or a predicate name, expected next question/outcome)
#   expect 'next:K'   → the next question asked has key K
#   expect 'reask'    → the same question is asked again (not understood), call still live, nothing saved
#   expect 'any-live' → call still live (redirect/FAQ etc.)
CASES = []


def C(q, ans, exp):
    CASES.append((q, ans, exp))


# days
for a, n in [('paanch', 5), ('5', 5), ('paanch din', 5), ('maine paanch din kaam kiya', 5), ('is hafte paanch din', 5), ('bas paanch din hi', 5),
             ('panch', 5), ('पांच', 5), ('पाँच दिन', 5), ('५', 5), ('5 दिन काम किया', 5), ('ek', 1), ('do din', 2), ('teen', 3), ('char din', 4),
             ('chhah', 6), ('chhe din', 6), ('che din', 6), ('saat din', 7), ('sat din', 7), ('hafte mein chaar din', 4), ('sirf do din mila', 2),
             ('do teen din', None), ('lagbhag paanch', None), ('pura hafta', None), ('roz', None), ('ek bhi din nahi', 0), ('nahi mila kaam', 0)]:
    C('week_days', a, f'days={n}')
for a in ['asdfgh', 'hello hello', 'kya bol rahe ho', 'mujhe nahi pata', 'aap kaun', 'blah blah', 'ठीक है', '...', 'aaaa']:
    C('week_days', a, 'reask')
# site
for a in ['Bailey Road', 'bailey road wali', 'Bailey Road pe', 'Bailey Road ki site', 'baily rod', 'बेली रोड', 'बेली रोड वाली साइट',
          'wahi Bailey Road wali', 'Sharma ji ki site Bailey Road']:
    C('week_site', a, 'next:confirm_site')
for a in ['Danapur', 'danapur naya flat', 'दानापुर']:
    C('week_site', a, 'next:confirm_site')
for a in ['Rajendra Nagar', 'Boring Road wala mall', 'naya site Anisabad']:
    C('week_site', a, 'next:week_contractor')
for a in ['pata nahi', 'yaad nahi', 'asdf', 'hmm']:
    C('week_site', a, 'reask-or-munshi')
# yes / no
YES = ['haan', 'haan ji', 'ji haan', 'han', 'ha', 'hanji', 'bilkul', 'sahi hai', 'theek hai', 'haan sahi', 'yes', 'हां', 'हाँ', 'जी हाँ', 'सही है', 'ji', 'wahi', 'haan wahi wali']
NO = ['nahi', 'nahin', 'na', 'nai', 'nahi ji', 'galat', 'galat hai', 'no', 'नहीं', 'ना', 'नहीं जी', 'gallat']
for a in YES:
    C('confirm_site', a, 'next:week_more_sites')
for a in NO:
    C('confirm_site', a, 'next:week_contractor')
for a in YES:
    C('readback', a, 'saved')
for a in NO:
    C('readback', a, 'next:which_wrong')
for a in ['shayad', 'pata nahi', 'asdf', 'phir se bolo']:
    C('readback', a, 'reask')
for a in ['haan', 'haan ek aur', 'haan Danapur mein bhi']:
    C('week_more_sites', a, 'live')
for a in ['nahi', 'bas yahi', 'nahi bas ek hi']:
    C('week_more_sites', a, 'next:week_is_construction')
for a in ['haan building ka', 'haan makaan ban raha hai', 'sadak ka kaam', 'haan']:
    C('week_is_construction', a, 'next:week_work_type')
# work type
for a, wt in [('chunai', 'chunai'), ('chinai', 'chunai'), ('int jodai', 'chunai'), ('eet ka kaam', 'chunai'), ('plaster', 'plaster'), ('palastar', 'plaster'),
              ('ढलाई', 'slab'), ('dhalai', 'slab'), ('lenter', 'slab'), ('chhat dhalai', 'slab'), ('painting', 'painting'), ('rang rogan', 'painting'),
              ('putai', 'painting'), ('tiles', 'tiles'), ('tile lagana', 'tiles'), ('sariya', 'sariya'), ('sariya bandhai', 'sariya'), ('rod bandhna', 'sariya'),
              ('mitti', 'mitti'), ('khudai', 'mitti'), ('mitti bharai', 'mitti'), ('safai', 'other'), ('helper ka kaam', 'other')]:
    C('week_work_type', a, f'work={wt}')

results = []
for qk, ans, exp in CASES:
    st, r = http('POST', '/api/call/start', {'flow': 'weekly', 'workerId': RAMESH})
    cid = r['callId']
    for a in PATHS[qk]:
        st, r = http('POST', '/api/turn', {'callId': cid, 'text': a, 'stt': 'typed'})
    asked_before = r['prompts'][-1]['key'] if r.get('prompts') else None
    st, r = http('POST', '/api/turn', {'callId': cid, 'text': ans, 'stt': 'typed'})
    keys = [p['key'] for p in r.get('prompts', [])]
    nxt = keys[-1] if keys else None
    parsed = (r.get('heard') or {}).get('parsed')
    effs = [a['type'] for a in r.get('applied', []) if a['ok']]
    ok = False
    if exp.startswith('days='):
        want = exp.split('=')[1]
        if want == 'None':
            ok = nxt in ('exact_number', 'week_days') and 'saveEntry' not in effs
        elif want == '0':
            ok = 'zero_days' in keys
        else:
            ok = parsed == int(want) and nxt == 'week_site'
    elif exp.startswith('work='):
        ok = parsed == exp.split('=')[1]
    elif exp.startswith('next:'):
        ok = nxt == exp[5:]
    elif exp == 'saved':
        ok = 'saveEntry' in effs
    elif exp == 'reask':
        ok = not r.get('done') and 'saveEntry' not in effs and nxt not in (None,) and nxt != PATHS.get(qk) and (
            nxt == asked_before or nxt in ('repeat_simpler', 'exact_number', 'button_fallback', 'not_understood', 'off_topic', 'week_days', 'readback'))
    elif exp == 'reask-or-munshi':
        ok = not r.get('done') and nxt in ('week_site', 'ask_munshi', 'week_contractor', 'repeat_simpler', 'not_understood')
    elif exp == 'live':
        ok = not r.get('done')
    results.append((ok, qk, ans, exp, parsed, keys))
    http('POST', f'/api/call/{cid}/hangup', {})

sh(f'docker rm -f {NAME}')
bad = [x for x in results if not x[0]]
for ok, qk, ans, exp, parsed, keys in results:
    print(f'{"ok  " if ok else "FAIL"} {qk:22} {ans!r:34} expect {exp:22} got parsed={parsed!r} → {keys}')
print(f'\n{len(results) - len(bad)}/{len(results)} phrasings handled as expected')
sys.exit(1 if bad else 0)
