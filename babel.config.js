module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // react-native-worklets/plugin must be last (per reanimated 4 docs)
    // Required by react-native-streamdown (Bundle Mode) — remend must be
    // import-forwarded into the generated worklet bundle or the background
    // runtime can't resolve it (see streamdown README / worklets Bundle Mode).
    plugins: [
      [
        'react-native-worklets/plugin',
        {
          bundleMode: true,
          strictGlobal: true, // optional per official Bundle Mode docs, recommended
          importForwarding: {
            moduleNames: ['remend'],
          },
        },
      ],
    ],
  };
};
