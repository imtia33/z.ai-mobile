/**
 * RowReadyContext — Round 42 ("extend the loader until text has rendered;
 * render the text first, then todos/tables/tools").
 *
 * The chat-open reveal mask (index.tsx armListReveal / handleRowMounted)
 * used to lift when a row MOUNTED — but mounting ≠ rendered: plain JS views
 * (todo cards, tool accordions, status chips) exist in the first commit,
 * while the answer text goes through the native pipeline (StreamdownText →
 * md4c C parse → native TextKit layout) and paints LAST. The user saw the
 * loader lift onto tool cards and empty text, then the text popping in.
 *
 * The reporter wrapper (RowMountReporter in index.tsx) now provides the
 * row's report callback through this context; the bubble (ChatMessageBubble)
 * calls it when the row's TEXT is actually laid out (onLayout of the text
 * wrapper) — or immediately at mount for rows with no deferred anatomy
 * (user rows, tool-only rows, the live streaming row). The mask lifts on
 * content-ready, never on bare mount.
 *
 * Context (not props) on purpose: the value is per-row stable and flows
 * through memoized subtrees (ChatMessageBubble is memo'd on message
 * identity) without touching the streaming-safe memo contract.
 */
import { createContext, useContext } from 'react';

export const RowReadyContext = createContext<(() => void) | null>(null);

/** Report this row's content as ready (text laid out / light row mounted).
 *  Null when the row renders outside a reporter (defensive no-op). */
export function useRowReady(): (() => void) | null {
  return useContext(RowReadyContext);
}
