# vial-qmk の quantum/keycodes.h から「キーコードの番号 → 名前」の表を作る
import re, sys, json
src, kcjs, out = sys.argv[1], sys.argv[2], sys.argv[3]
qdir = src.rsplit('/', 1)[0]
s = open(src).read()
# キーコードの式に使える関数の形のマクロ (LT(1, KC_A) など) と MOD_ の定数。
# 機能を有効にしないと使えないもの (タップダンス・Unicode・シーケンサー・スワップハンド) は入れない
fns = set()
for f in ('quantum_keycodes.h', 'keycodes.h', 'modifiers.h'):
    try: t = open(qdir + '/' + f).read()
    except OSError: continue
    fns.update(re.findall(r'^#define ([A-Z_][A-Z0-9_]*)\(', t, re.M))
fns = sorted(n for n in fns if not re.match(r'^(IS_|QK_|TD$|UC$|UM$|UP$|SQ_|SH_T$)', n))
consts = []
try:
    t = open(qdir + '/modifiers.h').read()
    consts = sorted(set(re.findall(r'\b(MOD_(?:L|R)(?:CTL|SFT|ALT|GUI)|MOD_HYPR|MOD_MEH)\b', t)))
except OSError: pass
body = s[s.index('enum qk_keycode_defines {'):]
body = body[:body.index('};')]
entries = re.findall(r'^\s+([A-Z_][A-Z0-9_]*)\s*=\s*(0x[0-9A-Fa-f]+|[A-Z_][A-Z0-9_]*)\s*,', body, re.M)
raw = dict(entries)
def val(n, depth=0):
    v = raw.get(n)
    if v is None or depth > 6: return None
    return int(v, 16) if v.startswith('0x') else val(v, depth + 1)
names = {}
for n, _ in entries:
    v = val(n)
    if v is None: continue
    names.setdefault(v, []).append(n)
app = set(re.findall(r"'((?:KC|QK|MS|RM|UG|AS|CM|DT|SH|MI|AU|MU|CK|HF|BL|OU|EE|DB|NK|CL|AG|GU|LN|SQ|JS|PB|SE|LM|TL|AC|LED|RGB)_[A-Z0-9_]+)'", open(kcjs).read()))
table = {}
for v, ns in sorted(names.items()):
    ns = [n for n in ns if not n.endswith('_MAX')]
    if not ns: continue
    pref = [n for n in ns if n in app]
    table[v] = (pref or sorted(ns, key=lambda n: (len(n), n)))[0]
# 別名 → 表の名前 (例: _______ → KC_TRNS、KC_TRANSPARENT → KC_TRNS、古い RGB_TOG → UG_TOGG)
pref_of = {}
for v, ns in names.items():
    if v in table:
        for n in ns:
            if n != table[v] and not n.endswith('_MAX'): pref_of[n] = table[v]
for f in ('quantum_keycodes.h', 'quantum_keycodes_legacy.h', 'keycodes.h'):
    try: t = open(qdir + '/' + f).read()
    except OSError: continue
    for n, target in re.findall(r'^#define ([A-Z_][A-Z0-9_]*)\s+([A-Z_][A-Za-z0-9_]*)\s*(?://.*)?$', t, re.M):
        v = val(target) if target in raw else None
        if v is not None and v in table and n != table[v]: pref_of[n] = table[v]
lines = ['/* QMK のキーコードの番号 → 名前 (vial-qmk の quantum/keycodes.h から生成: tools/gen-qmkcodes.py) */',
         '(function (root) {', "  'use strict';", '  const T = {']
items = ['0x%04X:%s' % (v, json.dumps(n)) for v, n in table.items()]
for i in range(0, len(items), 6):
    lines.append('    ' + ','.join(items[i:i+6]) + ',')
lines += ['  };',
          '  // キーコードの式に使える関数の形のマクロと、MOD_ の定数',
          '  const FNS = ' + json.dumps(fns) + ';',
          '  const CONSTS = ' + json.dumps(consts) + ';',
          '  // 別名 → 上の表の名前',
          '  const ALIASES = {'] + ['    ' + ','.join('%s:%s' % (json.dumps(k), json.dumps(v)) for k, v in sorted(pref_of.items())[i:i+5]) + ',' for i in range(0, len(pref_of), 5)] + ['  };',
          '  const api = { codes: T, fns: FNS, consts: CONSTS, aliases: ALIASES };',
          '  root.QmkCodes = api;', "  if (typeof module !== 'undefined' && module.exports) module.exports = api;",
          "})(typeof window !== 'undefined' ? window : globalThis);", '']
open(out, 'w').write('\n'.join(lines))
print(len(pref_of), 'aliases;', len(table), 'codes;', len(fns), 'fns;', consts, ';', 'app-preferred', sum(1 for v, n in table.items() if n in app))
for k in [0x0000, 0x0001, 0x0028, 0x00CD, 0x7C00, 0x00A8, 0x5220, 0x7700]:
    print(hex(k), table.get(k))
