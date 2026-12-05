"""Convert CIQUAL 2020 XML (alim + compo) into a compact JSON table for the app."""
import sys, json, re, xml.etree.ElementTree as ET

alim_path, compo_path, grp_path, out_path = sys.argv[1:5]

CONST = {328: 'kcal', 333: 'kcal_jones', 25000: 'p', 31000: 'c', 40000: 'f', 34100: 'fib', 32000: 'sug', 40302: 'sat', 10004: 'salt', 60000: 'alc'}
ORDER = ['kcal', 'p', 'c', 'f', 'fib', 'sug', 'sat', 'salt', 'alc']

def parse_val(s):
    if s is None:
        return None
    s = s.strip().replace(',', '.')
    if s in ('', '-'):
        return None
    if s.lower() == 'traces':
        return 0.0
    m = re.match(r'^<\s*([0-9.]+)$', s)
    if m:
        return round(float(m.group(1)) / 2, 3)
    try:
        return float(s)
    except ValueError:
        return None

def load(path):
    raw = open(path, 'rb').read().decode('windows-1252')
    raw = re.sub(r'^<\?xml[^>]*\?>', '', raw.strip())
    raw = re.sub(r'&(?![a-zA-Z]+;|#[0-9]+;)', '&amp;', raw)  # stray ampersands
    raw = re.sub(r'<(?=[\s0-9=])', '&lt;', raw)  # CIQUAL leaves '<' unescaped in text
    return ET.fromstring(raw)

grp_names = {}
for g in load(grp_path):
    code = (g.findtext('alim_grp_code') or '').strip()
    if code and code not in grp_names:
        grp_names[code] = (g.findtext('alim_grp_nom_eng') or '').strip()

foods = {}
for a in load(alim_path):
    code = int(a.findtext('alim_code').strip())
    foods[code] = {
        'en': (a.findtext('alim_nom_eng') or '').strip(),
        'fr': (a.findtext('alim_nom_fr') or '').strip(),
        'g': (a.findtext('alim_grp_code') or '').strip(),
        'v': {},
    }

for c in load(compo_path):
    code = int(c.findtext('alim_code').strip())
    const = int(c.findtext('const_code').strip())
    if const in CONST and code in foods:
        foods[code]['v'][CONST[const]] = parse_val(c.findtext('teneur'))

rows = []
skipped = 0
for code, f in sorted(foods.items()):
    v = f['v']
    if v.get('kcal') is None and v.get('kcal_jones') is not None:
        v['kcal'] = v['kcal_jones']
    if v.get('kcal') is None and all(v.get(k) is not None for k in ('p', 'c', 'f')):
        v['kcal'] = round(4 * v['p'] + 4 * v['c'] + 9 * v['f'] + 2 * (v.get('fib') or 0) + 7 * (v.get('alc') or 0), 1)
    if v.get('kcal') is None:
        skipped += 1
        continue
    rows.append([code, f['en'], f['fr'], f['g']] + [v.get(k) for k in ORDER])

out = {
    'source': 'ANSES-CIQUAL 2020 (Table de composition nutritionnelle des aliments Ciqual)',
    'columns': ['code', 'name_en', 'name_fr', 'group'] + ORDER,
    'groups': grp_names,
    'rows': rows,
}
with open(out_path, 'w', encoding='utf-8') as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
print('foods', len(foods), 'kept', len(rows), 'skipped (no kcal)', skipped)
