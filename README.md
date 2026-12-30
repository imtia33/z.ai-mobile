# Z.ai Mobile (Zynx)

An unofficial mobile client for [chat.z.ai](https://chat.z.ai) — an
Expo / React Native app with JWT auth (email + Aliyun captcha, guest
accounts), SSE chat streaming with rich assistant blocks, agent mode with
a live workspace panel, chat history, and settings. Signed in with a
single z.ai account at a time; all traffic goes straight to the z.ai APIs
from the client (no server of our own).

> Repository: <https://github.com/imtia33/z.ai-mobile>
> Sibling desktop port: <https://github.com/imtia33/Z.ai.Windows>

## ⚠️ Disclaimer — read this first

**This is an UNOFFICIAL, community-made client app. It is not affiliated
with, endorsed by, or supported by z.ai.** It is provided **as is**, without
warranty of any kind, under the [MIT License](LICENSE).

- Use of this software is entirely at your own risk. The developers are
  **not responsible** for how it is used.
- **Anyone who uses this app (or a fork of it) to abuse z.ai services,
  circumvent rate limits or quotas, or violate the z.ai terms of service
  does so under their own responsibility — not the developers'.**
- Respect the z.ai service: one account per person, fair use, and the
  platform's terms. Accounts that abuse the service may be suspended or
  banned by z.ai at their discretion.
- Forks of this repository carry the same disclaimer: the original
  developers are not responsible for forked versions or their use.

## Getting started

```bash
npm install          # install dependencies (patch-package runs on postinstall)
npx expo start       # start Metro; then press a (Android) / i (iOS) / w (web)
```

- **Android**: `npm run android` (or scan the QR from `expo start` with the
  Expo Go app on a physical device).
- **iOS**: `npm run ios`.
- **Web**: `npm run web` — the same codebase runs as a static web app.

This project uses [file-based routing](https://docs.expo.dev/router/introduction/)
(see the `app/` directory). `npm run typecheck` runs TypeScript,
`npm run lint` runs ESLint.

## Building a release binary

Use [EAS Build](https://docs.expo.dev/build/introduction/) (see `eas.json`)
or a local `expo prebuild` + Xcode/Android Studio run. No environment
variables or server are needed — the app talks to `https://chat.z.ai`
directly.

## License

Released under the [MIT License](LICENSE).
