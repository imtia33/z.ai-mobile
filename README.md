# Z.ai Mobile (Zynx)

An unofficial mobile client for [chat.z.ai](https://chat.z.ai) — an
Expo / React Native app.



## ⚠️ Disclaimer — read this first

**This is an UNOFFICIAL, community-made client app. It is not affiliated
with, endorsed by, or supported by z.ai.** It is provided **as is**, without
warranty of any kind, under the [MIT License](LICENSE).

- Use of this software is entirely at your own risk. The developers are
  **not responsible** for how it is used.
- **Anyone who uses this app (or a fork of it) to abuse z.ai services,
  circumvent rate limits or quotas, or violate the z.ai terms of service
  does so under their own responsibility — not the developers'.**
- Respect the z.ai service:  Accounts that abuse the service may be suspended or
  banned by z.ai at their discretion.
- Forks of this repository carry the same disclaimer: the original
  developers are not responsible for forked versions or their use.

## Getting started

```bash
npm ci               # install exact dependencies from package-lock.json (patch-package runs on postinstall)
```

> **Why `npm ci` instead of `npm install`?**
> Use `npm ci` for initial setup and CI/EAS builds. On Windows (or across different npm minor versions), running a bare `npm install` can prune optional transitive peer dependencies such as `@emnapi/core` and `@emnapi/runtime` from `package-lock.json` and rewrite `"peer": true` flags across unrelated entries. That causes `npm ci` (including EAS Build on Linux) to fail with `EUSAGE` out-of-sync lockfile errors.
>
> - **Adding or updating a package**: run `npm install <package>` and review `git diff package-lock.json` before committing so `@emnapi/core` and `@emnapi/runtime` are not accidentally dropped.
> - **Accidentally modified `package-lock.json`**: restore it with `git checkout -- package-lock.json` and run `npm ci`.

The app requires a dev build or production build as the app requires native support.
```bash
npx eas build --platform android --profile production
```

- **Android**: `npm run android` (or scan the QR from `expo start` with the
  Expo Go app on a physical device).
- **iOS**: `npm run ios`.
- **Web**: `npm run web` — the same codebase runs as a static web app.

This project uses [file-based routing](https://docs.expo.dev/router/introduction/)
(see the `app/` directory). `npm run typecheck` runs TypeScript,
`npm run lint` runs ESLint.

## Patches (`patch-package`)

`postinstall` runs `patch-package` automatically to apply fixes stored in `patches/`:

- `metro@0.84.5`
- `metro-runtime@0.84.6`
- `react-native-shiki-engine@0.3.12`
- `uniwind@1.12.0` — fixes a Hermes startup stack overflow (`Maximum call stack size exceeded`) caused by a getter cycle between `react-native-worklets` Bundle Mode shims and `uniwind/metro`'s native resolver.

If you ever regenerate `patches/uniwind+1.12.0.patch`, make sure it only modifies `node_modules/uniwind/dist/metro/index.cjs` and **does not** include generated changes to `node_modules/uniwind/uniwind.css`. You can re-apply or verify patches manually with `npx patch-package`.

## Building a release binary

Use [EAS Build](https://docs.expo.dev/build/introduction/) (see `eas.json`)
or a local `expo prebuild` + Xcode/Android Studio run. No environment
variables or server are needed — the app talks to `https://chat.z.ai`
directly.

## License

Released under the [MIT License](LICENSE).
