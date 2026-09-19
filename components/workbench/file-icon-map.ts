/**
 * file-icon-map.ts — RN port of Amplify's `app/components/workbench/file-icon-map.ts`.
 *
 * Amplify maps filenames/extensions → vscode-icons CSS classes (UnoCSS presetIcons).
 * React Native has no CSS icon classes, so every vscode-icons class is translated to a
 * `react-native-vector-icons/MaterialCommunityIcons` glyph name. The lookup ORDER is kept
 * identical to Amplify: 1) exact special-file match → 2) extension match → 3) fallback.
 */

const SPECIAL_FILES: Record<string, string> = {
  'package.json': 'language-json', // i-vscode-icons:file-type-package
  'tsconfig.json': 'language-typescript', // i-vscode-icons:file-type-tsconfig
  'jsconfig.json': 'language-javascript', // i-vscode-icons:file-type-jsconfig
  'vite.config.ts': 'flash-triangle', // i-vscode-icons:file-type-vite
  'vite.config.js': 'flash-triangle', // i-vscode-icons:file-type-vite
  'next.config.ts': 'latex', // i-vscode-icons:file-type-next
  'next.config.js': 'latex', // i-vscode-icons:file-type-next
  'next.config.mjs': 'latex', // i-vscode-icons:file-type-next
  'uno.config.ts': 'palette-outline', // i-vscode-icons:file-type-unocss
  Dockerfile: 'docker', // i-vscode-icons:file-type-docker
  'docker-compose.yml': 'docker', // i-vscode-icons:file-type-docker
  'docker-compose.yaml': 'docker', // i-vscode-icons:file-type-docker
  '.gitignore': 'git', // i-vscode-icons:file-type-git
  '.env': 'shield-keyhole-outline', // i-vscode-icons:file-type-dotenv
  '.env.local': 'shield-keyhole-outline', // i-vscode-icons:file-type-dotenv
  'README.md': 'language-markdown', // i-vscode-icons:file-type-markdown
  LICENSE: 'certificate-outline', // i-vscode-icons:file-type-license
  'pnpm-lock.yaml': 'lock-outline', // i-vscode-icons:file-type-pnpm
  'package-lock.json': 'lock-outline', // i-vscode-icons:file-type-npm
  'yarn.lock': 'lock-outline', // i-vscode-icons:file-type-yarn
  '.prettierrc': 'format-paint', // i-vscode-icons:file-type-prettier
  'eslint.config.js': 'check-decagram-outline', // i-vscode-icons:file-type-eslint
  'eslint.config.mjs': 'check-decagram-outline', // i-vscode-icons:file-type-eslint
  'eslint.config.ts': 'check-decagram-outline', // i-vscode-icons:file-type-eslint
};

const EXTENSION_MAP: Record<string, string> = {
  // TypeScript / JavaScript
  ts: 'language-typescript', // i-vscode-icons:file-type-typescript
  tsx: 'language-typescript', // i-vscode-icons:file-type-typescript
  js: 'language-javascript', // i-vscode-icons:file-type-js
  jsx: 'language-typescript', // i-vscode-icons:file-type-reactjs
  mjs: 'language-javascript', // i-vscode-icons:file-type-js
  cjs: 'language-javascript', // i-vscode-icons:file-type-js
  json: 'code-json', // i-vscode-icons:file-type-json
  json5: 'code-json', // i-vscode-icons:file-type-json5
  jsonc: 'code-json', // i-vscode-icons:file-type-json

  // Web
  html: 'language-html5', // i-vscode-icons:file-type-html
  css: 'language-css3', // i-vscode-icons:file-type-css
  scss: 'sass', // i-vscode-icons:file-type-scss
  sass: 'sass', // i-vscode-icons:file-type-sass
  less: 'less', // i-vscode-icons:file-type-less
  vue: 'vuejs', // i-vscode-icons:file-type-vue
  svelte: 'svelte', // i-vscode-icons:file-type-svelte
  astro: 'astrology', // i-vscode-icons:file-type-astro (closest glyph)

  // Backend / Languages
  py: 'language-python', // i-vscode-icons:file-type-python
  go: 'language-go', // i-vscode-icons:file-type-go
  rs: 'language-rust', // i-vscode-icons:file-type-rust
  java: 'language-java', // i-vscode-icons:file-type-java
  c: 'language-c', // i-vscode-icons:file-type-c
  cpp: 'language-cpp', // i-vscode-icons:file-type-cpp
  cc: 'language-cpp', // i-vscode-icons:file-type-cpp
  cxx: 'language-cpp', // i-vscode-icons:file-type-cpp
  cs: 'language-csharp', // i-vscode-icons:file-type-csharp
  rb: 'language-ruby', // i-vscode-icons:file-type-ruby
  php: 'language-php', // i-vscode-icons:file-type-php
  swift: 'language-swift', // i-vscode-icons:file-type-swift
  dart: 'language-dart', // i-vscode-icons:file-type-dartlang
  kt: 'language-kotlin', // i-vscode-icons:file-type-kotlin
  kts: 'language-kotlin', // i-vscode-icons:file-type-kotlin
  scala: 'language-scala', // i-vscode-icons:file-type-scala
  lua: 'language-lua', // i-vscode-icons:file-type-lua
  r: 'language-r', // i-vscode-icons:file-type-r
  ex: 'language-elixir', // i-vscode-icons:file-type-elixir
  exs: 'language-elixir', // i-vscode-icons:file-type-elixir
  hs: 'language-haskell', // i-vscode-icons:file-type-haskell
  clj: 'language-clojure', // i-vscode-icons:file-type-clojure

  // Config / Data
  toml: 'file-cog-outline', // i-vscode-icons:file-type-toml
  yaml: 'file-cog-outline', // i-vscode-icons:file-type-yaml
  yml: 'file-cog-outline', // i-vscode-icons:file-type-yaml
  xml: 'code-tags', // i-vscode-icons:file-type-xml
  sql: 'database', // i-vscode-icons:file-type-sql
  sqlite: 'database', // i-vscode-icons:file-type-sqlite
  db: 'database', // i-vscode-icons:file-type-sqlite
  graphql: 'graphql', // i-vscode-icons:file-type-graphql
  gql: 'graphql', // i-vscode-icons:file-type-graphql
  proto: 'google-cloud', // i-vscode-icons:file-type-protobuf (closest glyph)

  // Docs / Text
  md: 'language-markdown', // i-vscode-icons:file-type-markdown
  mdx: 'language-markdown', // i-vscode-icons:file-type-mdx
  txt: 'file-document-outline', // i-vscode-icons:file-type-text
  pdf: 'file-pdf-box', // i-vscode-icons:file-type-pdf2
  docx: 'file-word-box', // i-vscode-icons:file-type-word2
  xlsx: 'file-excel-box', // i-vscode-icons:file-type-excel
  pptx: 'file-powerpoint-box', // i-vscode-icons:file-type-powerpoint

  // Media / Images
  svg: 'vector-square', // i-vscode-icons:file-type-svg
  png: 'file-image', // i-vscode-icons:file-type-image
  jpg: 'file-image', // i-vscode-icons:file-type-image
  jpeg: 'file-image', // i-vscode-icons:file-type-image
  gif: 'file-image', // i-vscode-icons:file-type-image
  webp: 'file-image', // i-vscode-icons:file-type-image
  ico: 'file-image', // i-vscode-icons:file-type-image
  bmp: 'file-image', // i-vscode-icons:file-type-image

  // Archives / Binary
  zip: 'zip-box', // i-vscode-icons:file-type-zip
  tar: 'file-hidden', // i-vscode-icons:file-type-binary
  gz: 'file-hidden', // i-vscode-icons:file-type-binary
  tgz: 'file-hidden', // i-vscode-icons:file-type-binary
  wasm: 'chip', // i-vscode-icons:file-type-wasm
  bin: 'file-hidden', // i-vscode-icons:file-type-binary

  // Shells
  sh: 'console', // i-vscode-icons:file-type-shell
  bash: 'console', // i-vscode-icons:file-type-shell
  zsh: 'console', // i-vscode-icons:file-type-shell
  ps1: 'console-line', // i-vscode-icons:file-type-powershell

  // Ecosystem (Next.js is the R8 workspace layout — most common hits)
  prisma: 'database-outline', // i-vscode-icons:file-type-prisma
  tf: 'cloud-outline', // i-vscode-icons:file-type-terraform
};

/**
 * Maps a filename to a MaterialCommunityIcons glyph (Amplify: vscode-icons class).
 * Falls back to a generic file icon when nothing matches.
 */
export function getFileTypeIconClass(fileName: string): string {
  // 1. Check for exact matches (special files)
  if (SPECIAL_FILES[fileName]) {
    return SPECIAL_FILES[fileName];
  }

  // 2. Check for extension match
  const dotIdx = fileName.lastIndexOf('.');

  if (dotIdx > 0) {
    const ext = fileName.slice(dotIdx + 1).toLowerCase();

    if (EXTENSION_MAP[ext]) {
      return EXTENSION_MAP[ext];
    }
  }

  // 3. Fallbacks (Amplify: i-vscode-icons:file / i-vscode-icons:default-file)
  return fileName.includes('.') ? 'file-outline' : 'file-document-outline';
}

// ─── vscode-inspired per-glyph accents (user: "colored icons, not bland") ───
// Dark-theme-friendly versions of the vscode-icons palette, keyed by the
// RESOLVED glyph — one source of truth: whatever getFileTypeIconClass()
// returns gets its matching accent automatically.
const GLYPH_COLORS: Record<string, string> = {
  // Languages
  'language-typescript': '#3d8bfd', // TS blue
  'language-javascript': '#f1e05a', // JS yellow
  'language-json': '#cbcb41',
  'code-json': '#cbcb41',
  'language-html5': '#e34c26',
  'language-css3': '#42a5f5',
  sass: '#cf649a',
  less: '#2b5e9d',
  'language-markdown': '#7fb6ff',
  'language-python': '#4b8bbe',
  'language-go': '#00add8',
  'language-rust': '#dea584',
  'language-java': '#e76f00',
  'language-c': '#8ea9d1',
  'language-cpp': '#f34b7d',
  'language-csharp': '#3fc76f',
  'language-ruby': '#e0455a',
  'language-php': '#7377ad',
  'language-swift': '#f05138',
  'language-dartlang': '#00b4ab',
  'language-kotlin': '#a97bff',
  'language-scala': '#c22d40',
  'language-lua': '#5b7fd4',
  'language-r': '#198ce7',
  'language-elixir': '#8e6aa8',
  'language-haskell': '#9d7cd8',

  // Frameworks / tooling
  vuejs: '#41b883',
  svelte: '#ff3e00',
  astrology: '#ff5d01',
  'flash-triangle': '#f7c948', // vite.config
  latex: '#e8eaee', // next.config (B/W brand)
  'palette-outline': '#f5a623', // uno.config
  docker: '#2496ed',
  git: '#f14e32',
  'shield-keyhole-outline': '#ecd53f', // .env
  'lock-outline': '#9aa0a8',
  'certificate-outline': '#c9a86a',
  'format-paint': '#d6a2e8', // prettier
  'check-decagram-outline': '#8f7bff', // eslint

  // Docs / data / media
  'file-pdf-box': '#ef5350',
  'file-word-box': '#42a5f5',
  'file-excel-box': '#66bb6a',
  'file-powerpoint-box': '#ff7043',
  'file-image': '#b381e0',
  'vector-square': '#ffb13b', // svg
  'file-document-outline': '#9aa0a8',
  'file-outline': '#9aa0a8',

  // Shells / infra / archives
  console: '#89e051',
  'console-line': '#89e051',
  'database-outline': '#7c88e8', // prisma
  'cloud-outline': '#61b3de', // terraform
  'zip-box': '#edb43d',
  'file-hidden': '#78909c',
  chip: '#7e9cd8', // wasm
};

/** Accent color for a RESOLVED glyph (AgentOutput type-icons use this directly). */
export function getGlyphColor(glyph: string): string {
  return GLYPH_COLORS[glyph] ?? '#9aa0a8';
}

/** vscode-style color for a filename — always matches getFileTypeIconClass(). */
export function getFileTypeIconColor(fileName: string): string {
  return getGlyphColor(getFileTypeIconClass(fileName));
}
