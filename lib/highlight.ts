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
 */

import {
  createHighlighterCore,
  type HighlighterCore,
  type ThemedToken,
} from '@shikijs/core';
import { createOnigurumaEngine } from '@shikijs/core/oniguruma';

let _highlighter: HighlighterCore | null = null;

// Default theme: dark-plus (same as Amplify)
const DEFAULT_THEME = 'dark-plus';

// Static imports for common languages (Metro doesn't support dynamic imports)
import langTypescript from '@shikijs/langs/typesscript';
import langJavascript from '@shikijs/langs/javascript';
import langJsx from '@shikijs/langs/jsx';
import langTsx from '@shikijs/langs/tsx';
import langJson from '@shikijs/langs/json';
import langHtml from '@shikijs/langs/html';
import langCss from '@shikijs/langs/css';
import langPython from '@shikijs/langs/python';
import langBash from '@shikijs/langs/bash';
import langMarkdown from '@shikijs/langs/markdown';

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
 * Loads Oniguruma engine + common languages + dark-plus theme.
 */
async function getHighlighter(): Promise<HighlighterCore> {
  if (_highlighter) return _highlighter;

  _highlighter = await createHighlighterCore({
    themes: [import('@shikijs/themes/dark-plus')],
    langs: Object.values(LANG_MODULES),
    engine: createOnigurumaEngine(import('shiki/wasm')),
  });

  return _highlighter;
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
    return (result as ThemedToken[][]).map((line) =>
      line.map((token) => ({
        content: token.content,
        color: token.color,
        fontStyle: token.fontStyle,
      })),
    );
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
