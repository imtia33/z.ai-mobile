/**
 * Lazy native-module caps — R6 file pipeline (Task 39-3).
 *
 * The CURRENT dev build predates the R6 native packages: expo-image-picker,
 * expo-document-picker and expo-file-system were added to
 * package.json in the same round, but the Android binary on the device was
 * built BEFORE them (no autolinked native modules). The JS side of those
 * packages still ships in the bundle, so importing may succeed while every
 * method call throws "could not be found within the project".
 *
 * Contract: every consumer gets the module through these guards and MUST
 * handle a null return (feature degrades to a toast, never a crash), plus
 * wrap actual picker calls in try/catch for the lazily-thrown native-missing
 * invariant. After the next dev-build rebuild (`npx expo run:android` — see
 * the worklog ONE-REBUILD note) the guards resolve and the features go live.
 */

export type ImagePickerModule = typeof import('expo-image-picker');
export type DocumentPickerModule = typeof import('expo-document-picker');
export type ClipboardModule = typeof import('expo-clipboard');

let imagePickerCache: ImagePickerModule | null | undefined;

/** expo-image-picker, lazily required. null = unavailable on this build. */
export function getImagePicker(): ImagePickerModule | null {
  if (imagePickerCache !== undefined) return imagePickerCache;
  try {
    // Lazy require IS the contract: the module must not evaluate at bundle
    // time, only at first picker use (dev build may lack the native side).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    imagePickerCache = require('expo-image-picker') as ImagePickerModule;
  } catch {
    // JS import failed (native module missing at import time) — degrade.
    imagePickerCache = null;
  }
  return imagePickerCache;
}

let documentPickerCache: DocumentPickerModule | null | undefined;

/** expo-document-picker, lazily required. null = unavailable on this build. */
export function getDocumentPicker(): DocumentPickerModule | null {
  if (documentPickerCache !== undefined) return documentPickerCache;
  try {
    // See getImagePicker: call-time require keeps the bundle import-free.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    documentPickerCache = require('expo-document-picker') as DocumentPickerModule;
  } catch {
    documentPickerCache = null;
  }
  return documentPickerCache;
}

let clipboardCache: ClipboardModule | null | undefined;

/** expo-clipboard, lazily required. null = unavailable on this build. */
export function getClipboard(): ClipboardModule | null {
  if (clipboardCache !== undefined) return clipboardCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    clipboardCache = require('expo-clipboard') as ClipboardModule;
  } catch {
    clipboardCache = null;
  }
  return clipboardCache;
}
