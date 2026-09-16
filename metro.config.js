// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Uniwind (Tailwind CSS 4 for React Native) — must be the outermost wrapper.
// Per https://docs.uniwind.dev/quickstart
module.exports = withUniwindConfig(config, {
  // global.css is at the project root
  cssEntryFile: './global.css',
  // auto-generated typings — placed at root so tsconfig picks it up
  dtsFile: './uniwind-types.d.ts',
});
