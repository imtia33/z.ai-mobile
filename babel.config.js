module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // react-native-worklets/plugin must be last (per reanimated 4 docs)
    // Required by react-native-streamdown (Bundle Mode)
    plugins: [
      'react-native-worklets/plugin',
    ],
  };
};
