// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Native source trees inside node_modules are never resolved by Metro's JS
// bundler — excluding them keeps the file-map watcher under the sandbox's
// 8192 inotify-watch budget (ENOSPC crash otherwise: node_modules ships
// ~8.8k dirs, the native trees below are ~900 of them).
config.resolver.blockList = [
  // react-native: native cores + hermes engine binaries (sdks)
  /node_modules[\/\\]react-native[\/\\](ReactCommon|ReactAndroid|sdks|sdks\/hermes-engine)[\/\\]/,
  // gradle tooling
  /node_modules[\/\\]@react-native[\/\\]gradle-plugin[\/\\]/,
  // per-package native dirs (expo-*/ios, expo-*/android, rn packages' apple/, prebuilds/)
  /node_modules[\/\\][^\/\\]+[\/\\](ios|android|apple|macos|prebuilds)[\/\\]/,
  /node_modules[\/\\]@[^\/\\]+[\/\\][^\/\\]+[\/\\](ios|android|apple|macos|prebuilds)[\/\\]/,
];

// Uniwind (Tailwind CSS 4 for React Native) — must be the outermost wrapper.
// Per https://docs.uniwind.dev/quickstart
module.exports = withUniwindConfig(config, {
  // global.css is at the project root
  cssEntryFile: './global.css',
  // auto-generated typings — placed at root so tsconfig picks it up
  dtsFile: './uniwind-types.d.ts',
});
