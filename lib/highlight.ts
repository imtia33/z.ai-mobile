/**
 * Code highlighting using Shiki (@shikijs/core) — works in React Native
 * via codeToTokensBase() which returns token arrays (no DOM needed).
 *
 * Per R-Dev2 research: Amplify uses Shiki for chat code blocks.
 * We use @shikijs/core (not the full shiki package) to avoid DOM dependencies.
 * The highlighter is a singleton — initialized once, reused for all blocks.
 *
 * Usage:
 *   const tokens = await highlightCode(code, 'typescript');
 *   // tokens = [{ content: 'const', color: '#569cd6' }, ...]
 *
 * [WAVE58 port — I5] Three additions ported from the Windows repo
 * (worklog Task 64, wave 58 "VS Code token parity" — mobile has a single
 * tokenize path here, so the wiring is simpler than the Windows dual
 * worker/main-thread path in shiki-shared.ts):
 *   1. markup.italic exact-theme fix appended to BOTH bundled themes
 *      (dark-plus #C586C0 / light-plus #800080), registered under the same
 *      theme ids so no call site changes;
 *   2. applySemanticApproximation (./semantic-tokens — the VS Code
 *      semantic-highlight approximation: new-chain repair + default-fg
 *      insurance) applied inside highlightCode after codeToTokensBase;
 *   3. langForFile — the file-path → grammar resolver shared by the
 *      workspace file viewer.
 */

import {
  createHighlighterCore,
  type HighlighterCore,
  type ThemedToken,
} from '@shikijs/core';
import { createNativeEngine, isNativeEngineAvailable } from 'react-native-shiki-engine';
import { applySemanticApproximation } from './semantic-tokens';

let _highlighterPromise: Promise<HighlighterCore> | null = null;

// Default theme: dark-plus (same as Amplify)
const DEFAULT_THEME = 'dark-plus';

// Static imports for common languages AND the theme — Metro doesn't support
// dynamic import() (review 3-e V13: the theme was still dynamic, inconsistent
// with the static langs and silently swallowed by .catch fallbacks).
import langTypescript from '@shikijs/langs/typescript';
import langJavascript from '@shikijs/langs/javascript';
import langJsx from '@shikijs/langs/jsx';
import langTsx from '@shikijs/langs/tsx';
import langJson from '@shikijs/langs/json';
import langHtml from '@shikijs/langs/html';
import langCss from '@shikijs/langs/css';
import langPython from '@shikijs/langs/python';
import langBash from '@shikijs/langs/bash';
import langMarkdown from '@shikijs/langs/markdown';
import themeDarkPlus from '@shikijs/themes/dark-plus';
import themeLightPlus from '@shikijs/themes/light-plus';

/* [WAVE58 port] Exact-port theme fix (Windows shiki-shared.ts:87-104, r12
 * gap analysis): the bundled @shikijs/themes dark-plus/light-plus are
 * faithful ports of VS Code's dark_plus.json/light_plus.json with ONE
 * render-relevant drift — markup.italic lost its foreground. Appending the
 * corrected rule re-declares it (TextMate tie → later rule wins), restoring
 * *italic text* → #C586C0 dark / #800080 light exactly like the reference. */
const MARKUP_ITALIC_FIX_DARK = { scope: 'markup.italic', settings: { fontStyle: 'italic', foreground: '#C586C0' } };
const MARKUP_ITALIC_FIX_LIGHT = { scope: 'markup.italic', settings: { fontStyle: 'italic', foreground: '#800080' } };

/** [WAVE58 port] Corrected themes: bundled data + the markup.italic fix,
 *  registered under the SAME ids ('dark-plus'/'light-plus') so every call
 *  site is unchanged. light-plus is inert future-proofing — chat and the
 *  viewer are dark-first today (CodeBlock keeps the Dark+ body on both
 *  schemes), but a scheme-aware viewer can now opt in for free. */
const themeDarkPlusExact = { ...themeDarkPlus, tokenColors: [...(themeDarkPlus.tokenColors ?? []), MARKUP_ITALIC_FIX_DARK] };
const themeLightPlusExact = { ...themeLightPlus, tokenColors: [...(themeLightPlus.tokenColors ?? []), MARKUP_ITALIC_FIX_LIGHT] };

const LANG_MODULES: Record<string, any> = {
  typescript: langTypescript,
  javascript: langJavascript,
  jsx: langJsx,
  tsx: langTsx,
  json: langJson,
  html: langHtml,
  css: langCss,
  python: langPython,
  bash: langBash,
  markdown: langMarkdown,
};

/**
 * Initialize the Shiki highlighter singleton.
 * Requires the native Oniguruma engine (react-native-shiki-engine, JSI/C++)
 * — @shikijs/core v3+ throws without an `engine`, which previously made
 * every highlight silently fall back to plaintext (review 3-e V13 follow-up).
 * Promise-singleton with failure reset so a transient failure can retry.
 */
async function getHighlighter(): Promise<HighlighterCore> {
  if (_highlighterPromise) return _highlighterPromise;

  if (!isNativeEngineAvailable()) {
    throw new Error('[shiki] native engine unavailable — highlighting disabled');
  }

  _highlighterPromise = createHighlighterCore({
    themes: [themeDarkPlusExact, themeLightPlusExact],
    langs: Object.values(LANG_MODULES),
    engine: createNativeEngine(),
  }).catch((err) => {
    _highlighterPromise = null; // allow retry on next call
    throw err;
  });

  return _highlighterPromise;
}

export interface HighlightToken {
  content: string;
  color?: string;
  fontStyle?: number;
}

/**
 * Highlight code and return an array of lines, each containing token spans.
 * Uses codeToTokensBase() which doesn't need a DOM — perfect for RN.
 *
 * @param code The code string to highlight
 * @param lang Language identifier (typescript, javascript, etc.)
 * @param theme Shiki theme name (default: dark-plus)
 * @returns Array of lines, each line is an array of HighlightToken
 */
export async function highlightCode(
  code: string,
  lang: string = 'typescript',
  theme: string = DEFAULT_THEME,
): Promise<HighlightToken[][]> {
  try {
    const highlighter = await getHighlighter();

    // If the language isn't loaded, fall back to plaintext
    const loadedLangs = highlighter.getLoadedLanguages();
    const safeLang = loadedLangs.includes(lang) ? lang : 'plaintext';

    // If plaintext isn't loaded either, just return the raw code
    if (!loadedLangs.includes(safeLang)) {
      return code.split('\n').map((line) => [{ content: line }]);
    }

    const result = highlighter.codeToTokensBase(code, {
      lang: safeLang,
      theme,
    });

    // result is ThemedToken[][] — array of lines, each with tokens
    const tokens: HighlightToken[][] = (result as ThemedToken[][]).map((line) =>
      line.map((token) => ({
        content: token.content,
        color: token.color,
        fontStyle: token.fontStyle,
      })),
    );

    // [WAVE58 port] VS Code semantic-highlighting approximation
    // (./semantic-tokens.ts — new-chain repair + default-fg insurance,
    // shiki-shared.ts:213-219 parity). Applied HERE — mobile's single
    // tokenize path — so every consumer (the SubagentChain CodeBlocks, the
    // workspace file viewer) renders identical colors. Returns the input
    // array identity when the lang isn't in the TS/JS family / the budget
    // is exceeded / nothing needed recoloring, so the CodeBlock token cache
    // and memo comparators stay honest.
    return applySemanticApproximation(tokens, safeLang, theme);
  } catch (err) {
    // Fallback: return raw code without highlighting
    console.warn('[shiki] highlight failed:', err);
    return code.split('\n').map((line) => [{ content: line }]);
  }
}

/**
 * Preload the highlighter (call on app boot to avoid first-render delay).
 */
export async function preloadHighlighter(): Promise<void> {
  await getHighlighter().catch(() => {
    // Silent fail — highlighting will fall back to plaintext
  });
}

/* ─────────────────────────────────────────────────────────────────────────
 * langForFile — the file-path → grammar resolver (WAVE58 port, verbatim
 * from Windows src/lib/highlight.ts:133-227; user directive: "we need
 * highlight of all the file types as in code highlight"). Shared by the
 * workspace file viewer + any consumer that maps a filename to a language.
 * Resolution order: special FILENAMES (Dockerfile, Makefile, .env…), then
 * the extension table, then plaintext.
 *
 * NOTE: the table names grammars beyond the 10-module LANG_MODULES set
 * above (rust, go, yaml, dockerfile, …) — highlightCode's safeLang
 * fallback renders those as plaintext until the grammar set is expanded
 * (A5 finding 5, Metro requires static imports), so the resolver is
 * complete today without bundle cost and unknown ids never crash.
 * ───────────────────────────────────────────────────────────────────────── */

/** Special BASENAMES (lowercased, matched exactly; dotfiles included). */
const FILENAME_TO_LANG: Record<string, string> = {
  dockerfile: 'dockerfile',
  'dockerfile.dev': 'dockerfile',
  'dockerfile.prod': 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'makefile',
  '.env': 'ini',
  '.env.local': 'ini',
  '.env.development': 'ini',
  '.env.production': 'ini',
  '.env.example': 'ini',
  '.gitignore': 'ini',
  '.gitattributes': 'ini',
  '.editorconfig': 'ini',
  '.eslintrc': 'json',
  '.prettierrc': 'json',
  '.babelrc': 'json',
  '.npmrc': 'ini',
  '.nvmrc': 'plaintext',
  license: 'plaintext',
  licence: 'plaintext',
  changelog: 'markdown',
  'code_of_conduct': 'markdown',
  'contributing.md': 'markdown',
};

/** Extension (lowercased, last dot-segment) → grammar id. */
const EXT_TO_LANG: Record<string, string> = {
  // JS / TS family
  ts: 'typescript', mts: 'typescript', cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript',
  jsx: 'jsx',
  json: 'json', jsonc: 'json', json5: 'json',
  // web
  html: 'html', htm: 'html', vue: 'html', svelte: 'svelte',
  css: 'css', scss: 'scss', sass: 'scss', less: 'less',
  // data / config
  yml: 'yaml', yaml: 'yaml',
  toml: 'toml', tml: 'toml',
  ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', env: 'ini', editorconfig: 'ini',
  xml: 'xml', svg: 'xml', plist: 'xml',
  graphql: 'graphql', gql: 'graphql',
  prisma: 'prisma',
  // backend
  py: 'python', pyi: 'python', pyw: 'python',
  rb: 'ruby', rake: 'ruby', gemspec: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin', kts: 'kotlin',
  swift: 'swift',
  php: 'php',
  cs: 'csharp',
  c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp', ino: 'cpp',
  m: 'objective-c', mm: 'objective-c',
  dart: 'dart',
  scala: 'scala', sc: 'scala',
  ex: 'elixir', exs: 'elixir',
  lua: 'lua',
  pl: 'perl', pm: 'perl',
  r: 'r',
  zig: 'zig',
  nim: 'nim',
  groovy: 'groovy', gradle: 'groovy',
  sql: 'sql',
  hcl: 'hcl', tf: 'hcl', tfvars: 'hcl',
  // shell
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash', ksh: 'bash',
  bat: 'bat', cmd: 'bat',
  ps1: 'powershell', psm1: 'powershell',
  // build
  dockerfile: 'dockerfile', docker: 'docker',
  mk: 'makefile',
  // docs
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  txt: 'plaintext', text: 'plaintext', csv: 'plaintext', log: 'plaintext',
  diff: 'diff', patch: 'diff',
};

/** Resolve a workspace-relative file path to a registered grammar id
 *  ('plaintext' when nothing matches — the viewer's raw fallback). */
export function langForFile(filepath: string): string {
  const base = (filepath.split('/').pop() ?? '').toLowerCase();
  if (!base) return 'plaintext';
  if (base in FILENAME_TO_LANG) return FILENAME_TO_LANG[base];
  // dotfiles like ".eslintrc.json" → treat the part after the FIRST dot as ext
  const ext = base.startsWith('.')
    ? base.slice(1).split('.').pop() ?? ''
    : base.split('.').pop() ?? '';
  if (!ext) return 'plaintext';
  return EXT_TO_LANG[ext] ?? 'plaintext';
}
