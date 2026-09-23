#!/usr/bin/env python3
"""
harvest-language-extensions.py — extract VS Code's built-in language→extension
registrations from extensions/*/package.json `contributes.languages`.

This is the exact data behind ILanguageService.guessLanguageIdByFilepathOrFirstLine
(editor/common/services/getIconClasses.ts detectLanguageId → path-based language
detection → `<langId>-lang-file-icon` class → Seti's languageIds icon rules).
Output: assets/vscode-seti/language-extensions.json (committed data artifact).

Run from repo root:  python3 scripts/harvest-language-extensions.py <vscode-clone>
"""
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLONE = sys.argv[1] if len(sys.argv) > 1 else '/home/z/my-project/staging/vscode'
OUT = os.path.join(ROOT, 'assets', 'vscode-seti', 'language-extensions.json')

merged: dict[str, dict] = {}  # languageId → {extensions: [], filenames: []}

for manifest in sorted(glob.glob(os.path.join(CLONE, 'extensions', '*', 'package.json'))):
    try:
        with open(manifest) as fh:
            pkg = json.load(fh)
    except Exception:
        continue
    langs = (pkg.get('contributes') or {}).get('languages') or []
    for lang in langs:
        lid = lang.get('id')
        if not lid:
            continue
        entry = merged.setdefault(lid, {'extensions': [], 'filenames': []})
        for ext in lang.get('extensions') or []:
            e = ext.lower().lstrip('.')
            if e and e not in entry['extensions']:
                entry['extensions'].append(e)
        for fn in lang.get('filenames') or []:
            f = fn.lower()
            if f and f not in entry['filenames']:
                entry['filenames'].append(f)

# deterministic output
for entry in merged.values():
    entry['extensions'].sort()
    entry['filenames'].sort()
merged = dict(sorted(merged.items()))

with open(OUT, 'w') as fh:
    json.dump(merged, fh, indent=1, sort_keys=True)
print(f'[ok] {len(merged)} languages → {os.path.relpath(OUT, ROOT)}')
