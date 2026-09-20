// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');
const { getBundleModeMetroConfig } = require('react-native-worklets/bundleMode');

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

// react-native-worklets Bundle Mode (required by react-native-streamdown):
// 1) watch the generated .worklets output dir (official streamdown setup step),
// 2) bundle-mode-aware resolver that preserves the blockList resolveRequest
//    above. The metro/metro-runtime patches (patches/, applied via
//    patch-package postinstall) fix "Failed to get the SHA-1" for freshly
//    generated worklet modules + Fast Refresh on worklet runtimes — per
//    docs.swmansion.com/react-native-worklets/docs/bundleMode/setup.
config.watchFolders.push(
  require('path').resolve(__dirname, 'node_modules/react-native-worklets/.worklets'),
);
const bundleModeConfig = getBundleModeMetroConfig(config);

// Uniwind (Tailwind CSS 4 for React Native) — must be the outermost wrapper.
// Per https://docs.uniwind.dev/quickstart
module.exports = withUniwindConfig(bundleModeConfig, {
  // global.css is at the project root
  cssEntryFile: './global.css',
  // auto-generated typings — placed at root so tsconfig picks it up
  dtsFile: './uniwind-types.d.ts',
});
