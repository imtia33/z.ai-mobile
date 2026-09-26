/**
 * withFbjniPin.cjs — Expo config plugin that pins com.facebook.fbjni:fbjni
 * to 0.7.0 (the version React Native 0.86.3 ships and was built against).
 *
 * WHY THIS EXISTS
 * --------------
 * `react-native-shiki-engine@0.3.12` declares `implementation "com.facebook.fbjni:fbjni:+"`
 * in its `android/build.gradle`. The `+` is a dynamic Maven version that picks the
 * newest published release.
 *
 * fbjni 0.8.0 and 0.8.1 were published to Maven Central on 2026-09-25, both built
 * against the NDK r28c toolchain (clang 19) which references `__cxa_init_primary_exception`
 * in its `libc++_shared.so`. React Native 0.86.3 pins NDK 27.1.12297006, whose
 * `libc++_shared.so` does NOT define `__cxa_init_primary_exception` (the symbol was
 * added in NDK r28).
 *
 * The mismatch: Gradle resolves `fbjni:+` → `0.8.1`, the APK bundles the 0.8.1
 * `libfbjni.so` (built expecting NDK r28's libc++) alongside RN's NDK r27.1
 * `libc++_shared.so`. At app launch:
 *
 *   `MainApplication.onCreate`
 *   → `DefaultNewArchitectureEntryPoint.load`
 *   → `ReactNativeFeatureFlagsCxxInterop.<clinit>`
 *   → `SoLoader.loadLibrary("fbjni")`
 *   → dlopen fails: cannot locate symbol "__cxa_init_primary_exception"
 *   → SoLoaderDSONotFoundError → app crashes before any JS runs
 *
 * This happens identically on arm64-v8a phones and x86_64 emulators, regardless of
 * device Android version (the APK's bundled libc++_shared.so overrides the system's).
 *
 * THE FIX
 * -------
 * Force-override the fbjni version in the root `android/build.gradle` to 0.7.0,
 * which is what `com.facebook.react:react-android:0.86.3` was built against.
 * Pin must move with RN's fbjni when RN eventually bumps to NDK r28.
 *
 * Upstream tracking:
 *   - https://github.com/skiniks/react-native-shiki-engine/issues/273
 *   - https://github.com/pingdotgg/t3code/issues/13710
 *
 * Equivalent hand-edit (does NOT survive `expo prebuild --clean`):
 *
 *   // android/build.gradle
 *   allprojects {
 *     configurations.all {
 *       resolutionStrategy.force 'com.facebook.fbjni:fbjni:0.7.0'
 *     }
 *   }
 *
 * DEFENSE-IN-DEPTH
 * ----------------
 * A second layer exists at `patches/react-native-shiki-engine+0.3.12.patch` —
 * patch-package rewrites the buggy `fbjni:+` line in the library's own
 * `android/build.gradle` to `fbjni:0.7.0` (the version RN 0.86.3 ships).
 * If both layers agree, the APK is bulletproof; if one fails (e.g. RN bumps
 * its own fbjni to 0.8.1+ AND NDK to r28 via facebook/react-native#58650),
 * the other still pins to whatever RN's `libs.versions.toml` requires.
 *
 * WHEN TO UPDATE / REMOVE
 * -----------------------
 * - When React Native bumps its own `fbjni` dep (check
 *   `node_modules/react-native/gradle/libs.versions.toml` → `fbjni = "..."`),
 *   update BOTH this file's `FBJNI_PIN` constant AND the patch's `0.7.0`
 *   string to the new version. The two MUST agree.
 * - When `react-native-shiki-engine` ships a release that drops the `fbjni:+`
 *   declaration upstream (issue #273 closed + released):
 *     1. Delete `patches/react-native-shiki-engine+*.patch`
 *     2. Remove `"./plugins/withFbjniPin.cjs"` from `app.json` plugins array
 *     3. Delete this file (`plugins/withFbjniPin.cjs`)
 * - When RN bumps to NDK r28 (facebook/react-native#58650 lands), the symbol
 *   `__cxa_init_primary_exception` will be available in RN's libc++_shared.so
 *   and BOTH layers can be removed (no force needed if shiki-engine also
 *   stops declaring `fbjni:+`, or move the pin to whatever RN uses then).
 */
const { withProjectBuildGradle } = require('@expo/config-plugins');

// 0.7.0 = the version `com.facebook.react:react-android:0.86.3` requires.
// Update this when React Native bumps its own fbjni dep (e.g. when RN moves
// to NDK r28 via facebook/react-native#58650).
const FBJNI_PIN = '0.7.0';

const FORCE_BLOCK = `
// ─── withFbjniPin (plugins/withFbjniPin.cjs) ──────────────────────────────
// Force com.facebook.fbjni:fbjni to ${FBJNI_PIN} (the version RN 0.86.3 ships
// and was built against). react-native-shiki-engine declares "fbjni:+" which
// resolves to 0.8.1 since 2026-09-25 — that .so was built with NDK r28c and
// references __cxa_init_primary_exception, which RN's NDK 27.1 libc++_shared.so
// does not define → dlopen fails → app crashes on launch.
// Upstream: skiniks/react-native-shiki-engine#273, pingdotgg/t3code#13710
allprojects {
    configurations.all {
        resolutionStrategy.force 'com.facebook.fbjni:fbjni:${FBJNI_PIN}'
    }
}
// ─── /withFbjniPin ────────────────────────────────────────────────────────`;

/**
 * @param {import('@expo/config-plugins').Config} config
 */
module.exports = function withFbjniPin(config) {
  return withProjectBuildGradle(config, (mod) => {
    const contents = mod.modResults.contents;

    // Idempotency — don't inject twice if prebuild runs more than once
    if (contents.includes('withFbjniPin')) {
      return mod;
    }

    // Append the force block at the end of the root build.gradle.
    // Putting it last ensures `allprojects { configurations.all { ... } }`
    // is applied after every other configuration block, so the force wins.
    mod.modResults.contents = contents.trimEnd() + '\n\n' + FORCE_BLOCK + '\n';
    return mod;
  });
};

// Expose the pin version for tooling that wants to update it programmatically.
module.exports.FBJNI_PIN = FBJNI_PIN;
