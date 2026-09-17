module.exports = function (api) {
  api.cache(true);
  return {
    presets: [
      ['babel-preset-expo', { jsxImportSource: 'nativewind' }],
    ],
    // react-native-worklets/plugin must be last (per reanimated 4 docs)
    plugins: [
      // react-native-streamdown needs react-native-worklets Bundle Mode
      'react-native-worklets/plugin',
    ],
  };
};
