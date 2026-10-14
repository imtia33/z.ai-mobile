/**
 * workspace-downloads.ts — the RN save/share layer for workspace downloads
 * (Windows §6 WAVE18 port: `saveBlob`'s <a download> idiom → expo-file-system
 * write + expo-sharing share sheet).
 *
 * Windows reference (src/components/workbench/workspace-api.ts:607-694):
 *   · saveBlob — URL.createObjectURL + <a download> + 30s revoke. RN has no
 *     <a download>: the byte-identical equivalent is writing the RAW response
 *     bytes to the app cache dir (expo-file-system modern File API) and
 *     surfacing the OS share sheet (expo-sharing shareAsync) — the user picks
 *     "Save to Files" / "Save to Downloads" / any app, which is how RN apps
 *     download. The file:// URI is what shareAsync receives.
 *   · downloadWorkspaceFile — POST /files/content, timeout 0, saved by the
 *     LAST PATH SEGMENT; text re-blobbed on web, binaries passed through —
 *     the RN save writes the same Uint8Array bytes either way.
 *   · downloadWorkspaceArchive — POST /files/archive, timeout 0, RAW tar
 *     saved UNTOUCHED as `workspace-<chatId>.tar` (the z.ai web's S0e,
 *     byte-identical — the only shape that can never drop files). The opt-in
 *     zip repack (JSZip, desktop-only) is intentionally NOT ported.
 *
 * Native-module caps contract (lib/native-caps.ts pattern — that file is
 * frozen for this fleet): both modules are LAZILY REQUIRED here, never
 * imported at bundle time; null ⇒ the caller degrades to a toast, never a
 * crash (a dev build predating the autolinked modules must not brick the
 * workbench). All native calls are wrapped in try/catch for the
 * lazily-thrown "could not be found within the project" invariant.
 *
 * Android/iOS sharing quirks (expo-sharing docs):
 *   · mimeType MUST be passed on Android — the sheet routes apps by type;
 *     unknown binaries fall back to 'application/octet-stream'.
 *   · UTI is iOS-only; PDF gets 'com.adobe.pdf' so Files/preview apps light
 *     up (harmless elsewhere).
 *   · Cache-dir URIs are shareable on both platforms (no scoped-storage
 *     copy needed — Sharing reads through the app sandbox).
 */

import { Platform } from 'react-native';

import {
  fetchWorkspaceArchiveBytes,
  fetchWorkspaceFileBytes,
} from './workspace-api';

type FileSystemModule = typeof import('expo-file-system');

/**
 * expo-sharing's shipped typings are absent in this workspace's install
 * (build/ carries .d.ts.map only), so the module shape is declared HERE
 * (the shareAsync/ShareOptions surface from the SDK docs — url + optional
 * mimeType/dialogTitle/UTI). Structural, minimal, and exactly what this
 * module calls; `require` stays lazy (native-caps contract).
 */
interface SharingModule {
  shareAsync: (
    url: string,
    options?: { mimeType?: string; dialogTitle?: string; UTI?: string },
  ) => Promise<void>;
  isAvailableAsync?: () => Promise<boolean>;
}

let fsCache: FileSystemModule | null | undefined;
let sharingCache: SharingModule | null | undefined;

/** expo-file-system (modern root API — SDK 54+, never the legacy entry),
 *  lazily required. null = unavailable on this build. */
function getFileSystem(): FileSystemModule | null {
  if (fsCache !== undefined) return fsCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    fsCache = require('expo-file-system') as FileSystemModule;
  } catch {
    fsCache = null;
  }
  return fsCache;
}

/** expo-sharing, lazily required. null = unavailable on this build. */
function getSharing(): SharingModule | null {
  if (sharingCache !== undefined) return sharingCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    sharingCache = require('expo-sharing') as SharingModule;
  } catch {
    sharingCache = null;
  }
  return sharingCache;
}

/** Thrown when the native save/share layer is missing from the build (the
 *  native-caps degrade path — surfaced as an actionable toast by callers). */
export class WorkspaceDownloadUnavailableError extends Error {
  constructor() {
    super('Downloads are unavailable on this build — rebuild the app with expo-file-system and expo-sharing.');
    this.name = 'WorkspaceDownloadUnavailableError';
  }
}

/** Last path segment of a workspace path — the save filename (Windows QC:
 *  `filepath.split('/').pop() || 'file'`). Also strips any residue a hostile
 *  path could smuggle past the split (extra separators, NULs, traversal
 *  dots) so the name can never escape the cache directory. */
export function downloadFilenameFor(filepath: string): string {
  const raw = filepath.split('/').pop() || 'file';
  const safe = raw.replace(/[\0/\\"<>:|?*]+/g, '_').replace(/^\.+$/, '_').slice(0, 120);
  return safe || 'file';
}

/**
 * Write raw bytes to a cache-dir file — the viewer's temp-file pipeline
 * (image/PDF/media rendering needs a file:// URI; Windows hands a blob URL to
 * the same viewers). Byte-identical to the server response. Returns the
 * file:// URI. Caller owns cleanup (deleteCacheFile) — the Windows port
 * revokes its blob URLs on path change/unmount; this is the RN equivalent.
 */
export async function writeCacheFile(bytes: Uint8Array, filename: string): Promise<string> {
  const fs = getFileSystem();
  if (!fs) throw new WorkspaceDownloadUnavailableError();
  const file = new fs.File(fs.Paths.cache, filename);
  file.create({ overwrite: true, intermediates: true });
  // Uint8Array overload = raw bytes, no re-encoding hop.
  file.write(bytes);
  return file.uri;
}

/** Delete a cache file produced by writeCacheFile (viewer unmount / path
 *  change — blob-URL-revoke parity). Missing files are a no-op. */
export async function deleteCacheFile(uri: string): Promise<void> {
  const fs = getFileSystem();
  if (!fs) return;
  try {
    new fs.File(uri).delete();
  } catch {
    // already gone / locked — harmless.
  }
}

/**
 * Write raw bytes to a cache-dir file and surface the OS share sheet.
 * Returns the saved filename (Windows saveBlob callers get the same string
 * back for their toasts).
 */
export async function saveAndShareBytes(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
): Promise<string> {
  const fs = getFileSystem();
  const sharing = getSharing();
  if (!fs || !sharing) throw new WorkspaceDownloadUnavailableError();

  const file = new fs.File(fs.Paths.cache, filename);
  file.create({ overwrite: true, intermediates: true });
  // Uint8Array overload = raw bytes, byte-identical to the server response
  // (the <a download> parity requirement — no re-encoding hop).
  file.write(bytes);

  try {
    await sharing.shareAsync(file.uri, {
      mimeType,
      dialogTitle: filename,
      // iOS-only hint; the PDF UTI lets Files/Preview-app targets light up.
      ...(Platform.OS === 'ios' && mimeType === 'application/pdf' ? { UTI: 'com.adobe.pdf' } : {}),
    });
  } finally {
    // Cache-dir hygiene: the shared file is a copy in the receiver's hands
    // once the sheet resolves — drop ours (a kept file would leak MBs across
    // repeated downloads; the OS keeps what the user explicitly saved).
    try {
      file.delete();
    } catch {
      // already gone / locked — harmless.
    }
  }
  return filename;
}

/**
 * [Affordances #2/#3] Download ONE workspace file (tree row icon / viewer
 * header button) → cache file + share sheet. Windows downloadWorkspaceFile
 * (workspace-api.ts:671-694) — timeout 0, saved by last path segment; the
 * fetch half lives in workspace-api.ts (fetchWorkspaceFileBytes). Returns
 * the saved filename.
 */
export async function downloadWorkspaceFile(
  chatId: string,
  filepath: string,
  workspaceId?: string,
): Promise<string> {
  const { bytes, contentType } = await fetchWorkspaceFileBytes(chatId, filepath, workspaceId);
  const filename = downloadFilenameFor(filepath);
  return saveAndShareBytes(bytes, filename, contentType || 'application/octet-stream');
}

/**
 * [Affordance #1] Download the FULL workspace — [WAVE18] WEB-IDENTICAL: the
 * raw server tar is saved byte-untouched as `workspace-<chatId>.tar`, the
 * exact file the z.ai web saves (S0e) and the only shape that can never drop
 * entries. The fetch half lives in workspace-api.ts
 * (fetchWorkspaceArchiveBytes — NO timeout, the web aborts only via the
 * user). Returns the saved filename.
 */
export async function downloadWorkspaceArchive(
  chatId: string,
  workspaceId?: string,
): Promise<string> {
  const { bytes } = await fetchWorkspaceArchiveBytes(chatId, workspaceId);
  const tarName = `workspace-${chatId}.tar`;
  return saveAndShareBytes(bytes, tarName, 'application/x-tar');
}
