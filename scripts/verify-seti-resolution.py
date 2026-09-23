#!/usr/bin/env python3
"""Simulate resolveSetiIcon() against the generated tables — sanity gate.

Mirrors the emitted resolver: fileNames (exact, lowercased) → longest
dot-suffix fileExtensions → languageId (registry guess: filenames then
longest suffix) → generic file icon. Light tables override per level.
"""
import json
import re

TS = 'components/workbench/seti-icons.ts'
src = open(TS).read()


def table(name: str) -> dict:
    m = re.search(rf'export const {name}: Record<string, string> = \{{\n(.*?)\n\}};', src, re.S)
    assert m, name
    return {k.strip('"'): v.strip('"') for k, v in re.findall(r'"([^"]+)":\s*"([^"]+)",', m.group(1))}


defs = {}
m = re.search(r'export const SETI_DEFS: Record<string, SetiIcon> = \{\n(.*?)\n\};', src, re.S)
for did, cp, color in re.findall(r'"([^"]+)": \{ cp: (\d+), color: \'(#[0-9a-fA-F]+)\' \},', m.group(1)):
    defs[did] = (int(cp), color)

FN, FE = table('SETI_FILE_NAMES'), table('SETI_FILE_EXTENSIONS')
LFN, LFE = table('SETI_LIGHT_FILE_NAMES'), table('SETI_LIGHT_FILE_EXTENSIONS')
LI, LLI = table('SETI_LANGUAGE_IDS'), table('SETI_LIGHT_LANGUAGE_IDS')
LANG_FN, LANG_EXT = table('LANGUAGE_FILENAMES'), table('LANGUAGE_EXTENSIONS')


def resolve(fn: str, light: bool = False):
    lower = fn.lower()
    hit = (LFN if light else FN).get(lower) or FN.get(lower)
    suffixes = []
    dot = lower.find('.')
    while dot != -1:
        suffixes.insert(0, lower[dot + 1:])
        dot = lower.find('.', dot + 1)
    if not hit:
        for ext in suffixes:
            hit = (LFE if light else FE).get(ext) or FE.get(ext)
            if hit:
                break
    if not hit:
        lang = LANG_FN.get(lower) or next((LANG_EXT[s] for s in suffixes if s in LANG_EXT), None)
        if lang:
            hit = (LLI if light else LI).get(lang) or LI.get(lang)
    if not hit:
        hit = '_default_light' if light else '_default'
    cp, color = defs[hit]
    return hit, cp, color


CASES = [
    # file, expected dark def — all expectations VERIFIED against the vendored
    # vs-seti-icon-theme.json + harvested extension registry (not guessed)
    ('main.tsx', '_react'),            # typescriptreact -> _react
    ('app.jsx', '_react'),             # javascriptreact -> _react (same def)
    ('index.ts', '_typescript'),       # typescript (languageIds only!)
    ('package.json', '_json'),         # theme has NO package.json fileName rule
    ('spec.ts', '_typescript'),        # 'spec.ts' is a NAME class here; FE entry
                                       # 'spec.ts' only matches 'foo.spec.ts'
    ('foo.spec.ts', '_typescript_1'),  # FE['spec.ts'] via longest-suffix rule
    ('app.d.ts', '_typescript'),       # suffix walk -> ts -> lang typescript
    ('.gitignore', '_git'),            # fileNames exact
    ('README.md', '_info'),            # Seti's readme icon really is the blue info-i
    ('docker-compose.yml', '_yml'),    # no fileName rule in the theme
    ('Makefile', '_makefile'),         # fileNames exact (case-insens)
    ('main.py', '_python'),            # python via languageIds
    ('go.mod', '_xml'),                # XML extension registers .mod (VS Code truth)
    ('styles.scss', '_sass'),          # fileExtension scss
    ('slide.pptx', '_default'),        # Seti has NO ppt icon (VS Code parity)
    ('notes.md', '_markdown'),         # fileExtension md
    ('script.sh', '_shell'),           # shellscript -> _shell
    ('archive.zip', '_zip_1'),         # FE['zip'] -> _zip_1
    ('data.csv', '_csv'),              # fileExtension csv
    ('logo.svg', '_svg'),              # fileExtension svg
]
print(f'{"file":<20} {"resolved def":<18} {"cp":<8} {"color":<9} {"light def"}')
fails = 0
for fn, expected in CASES:
    d, cp, col = resolve(fn)
    l = resolve(fn, True)[0]
    mark = ''
    if expected is not None and d != expected:
        mark = f'  ← FAIL (expected {expected})'
        fails += 1
    print(f'{fn:<20} {d:<18} {cp:#06x} {col:<9} {l}{mark}')

# invariants
assert defs['_default'][0] == 0xE023, '_default should be \\E023'
light_ok = resolve('main.py', True)[0] == '_python_light'
assert light_ok, 'light scheme should resolve to _python_light'
jsonc = resolve('tsconfig.json')  # fileNames: tsconfig.json → _tsconfig
print('tsconfig.json →', jsonc[0])
# registry sanity
assert LANG_EXT.get('ts') == 'typescript'
assert LANG_EXT.get('tsx') == 'typescriptreact'
assert LANG_FN.get('jakefile') == 'javascript'
assert all(0xE000 <= cp <= 0xF8FF for cp, _ in defs.values()), 'codepoints in PUA range'
total = f'{len(defs)} defs, {len(FN)} fileNames, {len(FE)} fileExtensions, {len(LI)} languageIds, {len(LANG_FN)}/{len(LANG_EXT)} registry'
if fails:
    raise SystemExit(f'\n[{fails} FAILURES] — {total}')
print(f'\n[ok] all resolution invariants hold — {total}')
