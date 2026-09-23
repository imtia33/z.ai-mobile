#!/usr/bin/env python3
"""
build-vscode-file-icons.py — regenerate the workspace's VS Code file-icon assets.

Sources (vendored, official):
  assets/vscode-seti/seti.woff               ← microsoft/vscode extensions/theme-seti/icons/seti.woff
  assets/vscode-seti/vs-seti-icon-theme.json ← microsoft/vscode extensions/theme-seti (vs-seti, 383 defs)
  assets/fonts/codicon.ttf                   ← npm @vscode/codicons dist/codicon.ttf (VS Code's build-time font)
  (VS Code renders folders/chevrons with codicons — the Seti theme itself defines no folder icon.)

Outputs:
  assets/fonts/seti.ttf                      ← decompressed woff (RN needs ttf/otf)
  assets/vscode-seti/svg/*.svg               ← every icon definition extracted from the font glyphs
  components/workbench/seti-icons.ts         ← full theme tables + resolver (generated)
  components/workbench/codicons.ts           ← full codicon name→codepoint map (generated)

Deterministic: same inputs → same outputs. Run: python3 scripts/build-vscode-file-icons.py
"""
import csv
import json
import os
import shutil

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'vscode-seti')
FONTS_DIR = os.path.join(ROOT, 'assets', 'fonts')
SVG_DIR = os.path.join(SRC, 'svg')
SETI_TS_OUT = os.path.join(ROOT, 'components', 'workbench', 'seti-icons.ts')
CODICON_TS_OUT = os.path.join(ROOT, 'components', 'workbench', 'codicons.ts')

GENERATED_NOTE = (
    ' * GENERATED FILE — do not edit by hand.\n'
    ' * Regenerate with: python3 scripts/build-vscode-file-icons.py\n'
)


# ── helpers ──────────────────────────────────────────────────────────────────

def parse_cp(font_character: str) -> int:
    # theme JSON form: "\\E023" — a backslash followed by the hex digits INCLUDING the E
    # ("E023" is the hex representation of U+E023; the E is part of the number)
    return int(font_character.lstrip('\\'), 16)


def glyph_path(font: TTFont, glyph_name: str) -> str:
    glyph_set = font.getGlyphSet()
    pen = SVGPathPen(glyph_set)
    glyph_set[glyph_name].draw(pen)
    return pen.getCommands()


def glyph_union_bbox(font: TTFont, glyph_names: list) -> tuple:
    """Union bounding box (xmin, ymin, xmax, ymax) in font units (y-up)."""
    glyph_set = font.getGlyphSet()
    inf = float('inf')
    box = [inf, inf, -inf, -inf]
    for name in glyph_names:
        if name not in glyph_set:
            continue
        pen = BoundsPen(glyph_set)
        glyph_set[name].draw(pen)
        if pen.bounds is None:
            continue
        x0, y0, x1, y1 = pen.bounds
        box[0] = min(box[0], x0)
        box[1] = min(box[1], y0)
        box[2] = max(box[2], x1)
        box[3] = max(box[3], y1)
    if box[0] == inf:
        return (0, 0, 0, 0)
    return tuple(box)


def ts_str_table(name: str, table: dict, indent: str = '  ') -> str:
    """Emit a Record<string, string> literal with sorted keys, one per line."""
    lines = [f'{indent}{json.dumps(k)}: {json.dumps(v)},' for k, v in sorted(table.items())]
    body = '\n'.join(lines)
    if not lines:
        return f'export const {name}: Record<string, string> = {{}};\n'
    return f'export const {name}: Record<string, string> = {{\n{body}\n}};\n'


# ── 1. woff → ttf ────────────────────────────────────────────────────────────

def convert_woff_to_ttf() -> TTFont:
    font = TTFont(os.path.join(SRC, 'seti.woff'))
    font.flavor = None
    out = os.path.join(FONTS_DIR, 'seti.ttf')
    font.save(out)
    print(f'[ok] wrote {os.path.relpath(out, ROOT)}')
    return font


# ── 2. per-definition SVGs ───────────────────────────────────────────────────

def slug(def_id: str) -> str:
    """'_javascript_light' → 'javascript-light'."""
    s = def_id.lstrip('_')
    if s.endswith('_light'):
        s = s[:-len('_light')] + '-light'
    return s


def extract_svgs(font: TTFont, theme: dict) -> None:
    cmap = font.getBestCmap()  # codepoint → glyph name
    defs = theme['iconDefinitions']
    if os.path.isdir(SVG_DIR):
        shutil.rmtree(SVG_DIR)
    os.makedirs(SVG_DIR, exist_ok=True)
    upm = font['head'].unitsPerEm
    ascent = font['hhea'].ascent
    descent = -font['hhea'].descent  # 0 for seti

    # shared frame: full em box, y-flipped for SVG (y-down)
    height = ascent + descent
    written = 0
    for def_id, idef in defs.items():
        cp = parse_cp(idef['fontCharacter'])
        glyph_name = cmap.get(cp)
        if glyph_name is None:
            print(f'[warn] {def_id}: codepoint U+{cp:04X} missing from font cmap')
            continue
        path = glyph_path(font, glyph_name)
        color = idef.get('fontColor', '#bfc2c7')
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {upm} {height}" width="{upm}" height="{height}">'
            f'<g transform="translate(0,{ascent}) scale(1,-1)">'
            f'<path d="{path}" fill="{color}"/>'
            f'</g></svg>\n'
        )
        fname = f'{slug(def_id)}.svg'
        with open(os.path.join(SVG_DIR, fname), 'w') as fh:
            fh.write(svg)
        written += 1
    print(f'[ok] wrote {written} SVGs → {os.path.relpath(SVG_DIR, ROOT)}/')


# ── 3. seti-icons.ts ─────────────────────────────────────────────────────────

def emit_seti_ts(font: TTFont, theme: dict) -> None:
    defs = theme['iconDefinitions']
    cmap = font.getBestCmap()
    glyph_names = [cmap[parse_cp(d['fontCharacter'])] for d in defs.values() if parse_cp(d['fontCharacter']) in cmap]
    upm = font['head'].unitsPerEm
    xmin, ymin, xmax, ymax = glyph_union_bbox(font, glyph_names)
    # Visual height of the tallest glyph at fontSize F = (ymax - ymin)/upm * F.
    # Ratio converts a desired VISUAL size into the required RN fontSize.
    glyph_h = max(ymax - ymin, 1)
    size_ratio = round(upm / glyph_h, 4)

    light = theme.get('light') or {}

    # VS Code detectLanguageId (getIconClasses.ts): for unopened files the
    # language is GUESSED from the path via the language registry — whose
    # entries are the built-in extensions' contributes.languages (harvested
    # to assets/vscode-seti/language-extensions.json by
    # scripts/harvest-language-extensions.py). Seti relies on this for ts/js/
    # py/tsx/… (their languageIds rules are the ONLY association — no plain
    # 'ts'/'tsx' fileExtensions exist in the theme).
    lang_registry_path = os.path.join(SRC, 'language-extensions.json')
    with open(lang_registry_path) as fh:
        registry = json.load(fh)
    # filename → languageId takes precedence over extensions in the registry.
    lang_filenames = {}
    lang_extensions = {}
    for lang_id, entry in registry.items():
        for fn in entry.get('filenames', []):
            lang_filenames.setdefault(fn.lower(), lang_id)  # first wins (registration order)
        for ext in entry.get('extensions', []):
            lang_extensions.setdefault(ext, lang_id)

    def with_jsonc_inherit(table):
        # fileIconThemeData.ts collectSelectors: `if (!languageIds.jsonc &&
        # languageIds.json) languageIds.jsonc = languageIds.json`
        t2 = dict(table)
        if 'jsonc' not in t2 and 'json' in t2:
            t2['jsonc'] = t2['json']
        return t2

    def def_ts(def_id: str) -> str:
        d = defs[def_id]
        return "{ cp: %d, color: '%s' }" % (parse_cp(d['fontCharacter']), d.get('fontColor', '#bfc2c7'))

    out = []
    out.append('/**')
    out.append(" * seti-icons.ts — VS Code's built-in file icon theme (vs-seti), generated for RN.")
    out.append(' * GENERATED FILE — do not edit by hand.')
    out.append(' * Regenerate with: python3 scripts/build-vscode-file-icons.py')
    out.append(' *')
    out.append(" * Source: microsoft/vscode extensions/theme-seti/icons/vs-seti-icon-theme.json (MIT,")
    out.append(" * generated by VS Code from jesseweed/seti-ui). Font: seti.ttf (from seti.woff).")
    out.append(" * Language registry: VS Code built-in extensions' package.json contributes.languages (the")
    out.append(' * actual path-based language detection — getIconClasses.ts detectLanguageId).')
    out.append(' * VS Code renders file icons as FONT GLYPHS — this port does the same via expo-font.')
    out.append(' *')
    out.append(" * Resolution mirrors VS Code's CSS-specificity model exactly (the generated")
    out.append(' * theme stylesheet emits one rule per association; competing rules are ranked')
    out.append(' * by specificity, so): fileNames (spec 5) > fileExtensions (longest dot-suffix,')
    out.append(' * spec 4) > languageIds (spec 3) > file. `light` tables override per level;')
    out.append(' * missing light entries fall back to the base (dark) def.')
    out.append(' */')
    out.append('')
    out.append("export const SETI_FONT_FAMILY = 'vscode-seti';")
    out.append('export const SETI_SIZE_RATIO = %s; // visualSize → fontSize (measured from font bbox)' % size_ratio)
    out.append('')
    out.append('export interface SetiIcon {')
    out.append('  /** Unicode codepoint of the glyph in the seti font. */')
    out.append('  cp: number;')
    out.append('  /** Theme fontColor (dark-palette unless the def is an _light variant). */')
    out.append('  color: string;')
    out.append('}')
    out.append('')
    out.append('export const SETI_DEFS: Record<string, SetiIcon> = {')
    for def_id in sorted(defs):
        out.append('  %s: %s,' % (json.dumps(def_id), def_ts(def_id)))
    out.append('};')
    out.append('')
    out.append("export const SETI_FILE = %s;" % json.dumps(theme.get('file', '_default')))
    out.append(ts_str_table('SETI_FILE_EXTENSIONS', theme.get('fileExtensions') or {}))
    out.append(ts_str_table('SETI_FILE_NAMES', theme.get('fileNames') or {}))
    out.append(ts_str_table('SETI_LANGUAGE_IDS', with_jsonc_inherit(theme.get('languageIds') or {})))
    out.append("export const SETI_LIGHT_FILE = %s;" % json.dumps(light.get('file', '_default_light')))
    out.append(ts_str_table('SETI_LIGHT_FILE_EXTENSIONS', light.get('fileExtensions') or {}))
    out.append(ts_str_table('SETI_LIGHT_FILE_NAMES', light.get('fileNames') or {}))
    out.append(ts_str_table('SETI_LIGHT_LANGUAGE_IDS', with_jsonc_inherit(light.get('languageIds') or {})))
    out.append('')
    out.append('// Path-based language detection data (VS Code built-in extension registry):')
    out.append('// filenames take precedence over extensions; extensions match longest suffix first.')
    out.append(ts_str_table('LANGUAGE_FILENAMES', lang_filenames))
    out.append(ts_str_table('LANGUAGE_EXTENSIONS', lang_extensions))
    out.append('')
    out.append("export type IconScheme = 'dark' | 'light';")
    out.append('')
    out.append('/**')
    out.append(" * Resolve a filename to its Seti glyph + color, mirroring VS Code's")
    out.append(' * explorer matcher: exact fileName → longest dot-suffix fileExtension →')
    out.append(' * detected languageId (path guess, or an explicit one) → generic file icon.')
    out.append(' */')
    out.append("export function resolveSetiIcon(fileName: string, scheme: IconScheme = 'dark', languageId?: string): SetiIcon {")
    out.append("  const lower = fileName.toLowerCase();")
    out.append('  const pick = (id: string | undefined): SetiIcon | undefined =>')
    out.append('    id ? SETI_DEFS[id] : undefined;')
    out.append('  const suffixes: string[] = [];')
    out.append("  let dot = lower.indexOf('.');")
    out.append('  while (dot !== -1) {')
    out.append('    suffixes.unshift(lower.slice(dot + 1));')
    out.append("    dot = lower.indexOf('.', dot + 1);")
    out.append('  }')
    out.append("  const isLight = scheme === 'light';")
    out.append('')
    out.append('  // 1. fileNames — exact, case-insensitive (getIconClasses pushes the')
    out.append('  //    lowercased name class; theme fileNames keys are lowercase).')
    out.append('  let hit = pick(SETI_LIGHT_FILE_NAMES[lower]) ?? pick(SETI_FILE_NAMES[lower]);')
    out.append('  if (hit) return hit;')
    out.append('')
    out.append('  // 2. fileExtensions — every dot-suffix class sits on the element; the')
    out.append('  //    longest suffix rule carries more specificity and wins.')
    out.append('  for (const ext of suffixes) {')
    out.append('    hit = pick(SETI_LIGHT_FILE_EXTENSIONS[ext]) ?? pick(SETI_FILE_EXTENSIONS[ext]);')
    out.append('    if (hit) return hit;')
    out.append('  }')
    out.append('')
    out.append('  // 3. languageId — explicit, else the path-based registry guess')
    out.append('  //    (detectLanguageId → guessLanguageIdByFilepathOrFirstLine).')
    out.append('  const lang =')
    out.append('    languageId ??')
    out.append('    LANGUAGE_FILENAMES[lower] ??')
    out.append('    suffixes.map((s) => LANGUAGE_EXTENSIONS[s]).find(Boolean);')
    out.append('  if (lang) {')
    out.append('    hit = pick(SETI_LIGHT_LANGUAGE_IDS[lang]) ?? pick(SETI_LANGUAGE_IDS[lang]);')
    out.append('    if (hit) return hit;')
    out.append('  }')
    out.append('')
    out.append('  // 4. generic file icon')
    out.append('  return SETI_DEFS[isLight ? SETI_LIGHT_FILE : SETI_FILE] ?? SETI_DEFS._default;')
    out.append('}')
    out.append('')

    with open(SETI_TS_OUT, 'w') as fh:
        fh.write('\n'.join(out))
    print('[ok] wrote %s (%d defs, %d lang filenames, %d lang extensions, size_ratio=%s)' % (os.path.relpath(SETI_TS_OUT, ROOT), len(defs), len(lang_filenames), len(lang_extensions), size_ratio))

def emit_codicons_ts() -> None:
    path = os.path.join(ROOT, 'assets', 'fonts', 'codicon.ttf')
    font = TTFont(path)
    cmap = font.getBestCmap()
    upm = font['head'].unitsPerEm
    glyph_names = [cmap[int(row['unicode'], 16)] for row in codicon_rows() if int(row['unicode'], 16) in cmap]
    xmin, ymin, xmax, ymax = glyph_union_bbox(font, glyph_names)
    glyph_h = max(ymax - ymin, 1)
    size_ratio = round(upm / glyph_h, 4)

    rows = codicon_rows()
    entries = []
    for row in rows:
        name = row['short_name'].strip()
        hexcp = row['unicode'].strip()
        if not name or not hexcp:
            continue
        try:
            cp = int(hexcp, 16)
        except ValueError:
            continue
        if cp in cmap:
            entries.append((name, cp))
    entries.sort()

    out = []
    out.append('/**')
    out.append(' * codicons.ts — VS Code\'s UI icon font (@vscode/codicons), generated for RN.')
    out.append(GENERATED_NOTE.rstrip('* ').strip())
    out.append(' *')
    out.append(' * Source: npm @vscode/codicons dist/codicon.ttf + dist/codicon.csv (MIT).')
    out.append(' * VS Code uses codicons for tree chrome: folder, folder-opened, chevron-right/down.')
    out.append(' */')
    out.append('')
    out.append(f"export const CODICON_FONT_FAMILY = 'vscode-codicon';")
    out.append(f'export const CODICON_SIZE_RATIO = {size_ratio}; // visualSize → fontSize (measured from font bbox)')
    out.append('')
    out.append('export const CODICONS: Record<string, number> = {')
    for name, cp in entries:
        out.append(f'  {json.dumps(name)}: {cp},')
    out.append('};')
    out.append('')
    out.append('/** Codepoint for a codicon name, or undefined when unknown. */')
    out.append('export function codicon(name: string): number | undefined {')
    out.append('  return CODICONS[name];')
    out.append('}')
    out.append('')

    with open(CODICON_TS_OUT, 'w') as fh:
        fh.write('\n'.join(out))
    print(f'[ok] wrote {os.path.relpath(CODICON_TS_OUT, ROOT)} ({len(entries)} codicons, size_ratio={size_ratio})')


def codicon_rows() -> list:
    path = os.path.join(SRC, 'codicon.csv')
    with open(path, newline='') as fh:
        return list(csv.DictReader(fh))


# ── main ─────────────────────────────────────────────────────────────────────

def main() -> None:
    # codicon.csv needs to sit next to the seti sources; copy from npm dist if absent
    csv_dst = os.path.join(SRC, 'codicon.csv')
    if not os.path.exists(csv_dst):
        import shutil
        shutil.copy(os.path.join(ROOT, 'assets', 'fonts', 'codicon.csv'), csv_dst)

    font = convert_woff_to_ttf()
    with open(os.path.join(SRC, 'vs-seti-icon-theme.json')) as fh:
        theme = json.load(fh)
    extract_svgs(font, theme)
    emit_seti_ts(font, theme)
    emit_codicons_ts()
    print('[done]')


if __name__ == '__main__':
    main()
