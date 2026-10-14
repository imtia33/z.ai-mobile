/**
 * long-prompt — over-length composer draft → attached text file.
 *
 * Mobile port of desktop src/lib/chat-helpers.ts:555-685 (commits 9f8c521
 * "convert over-length prompts to attached text files" + 8d7126e threshold
 * 2× bump; parity findings P-08 #112 / P-17 §Area 2; user-ordered feature:
 * "too long prompt → convert into text file and attach it").
 *
 * WHAT (desktop-verbatim semantics): drafts STRICTLY over
 * LONG_PROMPT_THRESHOLD_CHARS (20,000 — boundary EXCLUSIVE: exactly 20,000
 * sends as plain text) convert AT SEND CLICK — no modal, the same
 * auto-attach precedent as the paste path. The full draft becomes a
 * `prompt-YYYYMMDD-HHmmss.txt` PickedAsset handed through the SAME
 * onAssetsPicked pipeline the AttachSheet uses (identical chips, uploads,
 * 10-file/50 MB guards in the chat screen's handleAssetsPicked), and the
 * composer keeps a ~800-char lead-in + pointer line
 * (splitLongPromptLeadIn). The send-click intercept, the muted hint row and
 * the conversion toast live in ChatInputBar (desktop ChatInputBar.tsx
 * :588-653 + :1181).
 *
 * SINGLE SOURCE OF TRUTH: the composer's send intercept, the hint row gate
 * and the toast all read these constants — nothing else hardcodes the
 * threshold (WAVE16 user directive: "the range has to be increased 2 times
 * of current limit" → 10,000 → 20,000).
 *
 * MOBILE ADAPTATION: desktop mints a Blob + object URL (browser). RN has no
 * object URLs, so the native mint writes the draft into the app CACHE
 * directory through the modern expo-file-system root API
 * (lib/native-caps getFileSystemNext) — a real cache file feeds
 * uploadChatFile's File.upload transport exactly like the picker's
 * copyToCacheDirectory cache copies do. Web builds keep the desktop-verbatim
 * Blob/objectURL mint. Both paths return null when the substrate is
 * unavailable (native module missing on an old dev build / no object URLs):
 * the caller then sends the raw text unchanged — the draft is NEVER lost to
 * a failed mint. Desktop also expands W3-REF pills into the minted file
 * (expandRefs); mobile has no inline code-ref tokens (P-04 #38d), so the
 * body IS the draft.
 *
 * [WAVE47 note] the sibling mintKitZipAttachment (agent-bridge kit zip) is
 * desktop-bridge-only — mobile runs no bridges (mission scope), not ported.
 */

import { Platform } from 'react-native';

import { getFileSystemNext } from './native-caps';
import type { PickedAsset } from './files';

/** Drafts strictly longer than this convert to a text-file attachment at
 * send click (exactly 20,000 sends as plain text — boundary EXCLUSIVE). */
export const LONG_PROMPT_THRESHOLD_CHARS = 20_000;

/** How much of the original draft stays in the composer after the
 * conversion (first ~800 chars, cut back to the last newline — see
 * splitLongPromptLeadIn). */
export const LONG_PROMPT_LEAD_IN_CHARS = 800;

/** Floor for the lead-in cut (splitLongPromptLeadIn): never keep fewer than
 * 200 chars — a newline cut that would land below this is skipped and the
 * raw 800-char head is kept instead (module-private; not part of the
 * contract other files consume). */
const LONG_PROMPT_LEAD_IN_MIN_CHARS = 200;

/** Local-time stamp for the attachment name: YYYYMMDD-HHmmss (24h). */
function promptAttachmentStamp(d: Date): string {
  const p2 = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
}

/** Exact UTF-8 byte size of `text` (what the minted .txt occupies on disk —
 * PickedAsset.size feeds the 50 MB guard and the chip's size label). */
function utf8ByteLength(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) n += 1;
    else if (code < 0x800) n += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      n += 4; // high surrogate — count the (well-formed) pair once
      i++;
    } else n += 3;
  }
  return n;
}

/**
 * Mint a long composer draft into a `prompt-YYYYMMDD-HHmmss.txt` PickedAsset
 * — the exact shape the AttachSheet/paste paths hand the pipeline
 * (lib/files.ts PickedAsset contract). Returns null when neither substrate
 * is available (no object URLs on web / expo-file-system missing on an old
 * dev build) — the caller then sends the raw text unchanged; the draft is
 * never lost to a failed mint.
 */
export async function mintPromptAttachment(text: string): Promise<PickedAsset | null> {
  const name = `prompt-${promptAttachmentStamp(new Date())}.txt`;
  if (Platform.OS === 'web') {
    // Desktop-verbatim web mint (chat-helpers.ts:596): Blob + object URL,
    // fetchable by uploadChatFile's browser branch like every other asset.
    try {
      if (typeof Blob === 'undefined') return null;
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
      const blob = new Blob([text], { type: 'text/plain' });
      return {
        uri: URL.createObjectURL(blob),
        name,
        mimeType: 'text/plain',
        size: blob.size,
        kind: 'file',
      };
    } catch {
      return null;
    }
  }
  // Native: write the draft into the CACHE directory (OS-evictable — the
  // upload consumes it immediately, same lifetime as picker cache copies).
  try {
    const fs = getFileSystemNext();
    if (!fs) return null;
    const file = new fs.File(fs.Paths.cache, name);
    file.write(text);
    return {
      uri: file.uri,
      name,
      mimeType: 'text/plain',
      size: utf8ByteLength(text),
      kind: 'file',
    };
  } catch {
    return null;
  }
}

/**
 * The lead-in that replaces the composer draft after a long-prompt
 * conversion: the first LONG_PROMPT_LEAD_IN_CHARS chars, cut back to the
 * last '\n' when that keeps >= LONG_PROMPT_LEAD_IN_MIN_CHARS, plus a
 * pointer line telling the model (and the user) where the rest went.
 *
 * Surrogate pairs are never split by the cut (an IME/CJK/emoji draft keeps
 * whole characters at the boundary — one code unit is dropped back when
 * the slice would end mid-pair); trailing whitespace is trimmed before the
 * blank-line + pointer append.
 */
export function splitLongPromptLeadIn(text: string, name: string): string {
  const headFull = text.slice(0, LONG_PROMPT_LEAD_IN_CHARS);
  let lead = headFull;
  if (headFull.length > LONG_PROMPT_LEAD_IN_MIN_CHARS) {
    const cut = headFull.lastIndexOf('\n');
    if (cut >= LONG_PROMPT_LEAD_IN_MIN_CHARS) lead = headFull.slice(0, cut);
  }
  // Never end mid-surrogate-pair (lead.length > 0 here in every real case:
  // the conversion only fires for 20k+ drafts, but the guard is free).
  if (lead.length > 0) {
    const last = lead.charCodeAt(lead.length - 1);
    // High surrogate (0xD800-0xDBFF) = the pair's first half was kept.
    if (last >= 0xd800 && last <= 0xdbff) lead = lead.slice(0, -1);
  }
  lead = lead.replace(/\s+$/, '');
  return `${lead}\n\n[Full prompt (${text.length} chars) attached as ${name} — read the attached file first.]`;
}
