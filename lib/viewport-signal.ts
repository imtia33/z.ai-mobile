/**
 * viewport-signal — chat-list scroll ticks for viewport-gated WebView spawn.
 *
 * PERF CONTRACT (user directive: "the webview opens in bg only when we need
 * the captcha token, not every time open"): opening an old chat must NOT
 * spawn the per-block rich-content WebViews (KaTeX math / Mermaid / Chart.js)
 * for rows that are nowhere near the viewport. Each of those WebViews is a
 * full browser context (~30-100 MB class), so a math-heavy history open used
 * to spawn dozens of them for off-screen rows inside the message window.
 *
 * Mechanism: the chat FlatList already runs a 16ms-throttled onScroll
 * handler (landing latch, MCP anchor, stick-to-bottom). That handler calls
 * notifyListScroll() — a negligible module-level tick — and every gated
 * RichContentWebView subscribes while it is NOT yet spawned. A gated block
 * measures itself against the window viewport (measureInWindow) after the
 * interactions settle AND on every tick it receives, and only spawns its
 * WebView once its layout position is within the spawn margin of the
 * viewport. Once spawned it unsubscribes (and stays spawned — the message
 * windowing unmounts the whole row when it leaves MESSAGE_WINDOW, so
 * spawned WebViews stay bounded).
 *
 * Throttle: notifyListScroll coalesces to one callback sweep per tick
 * interval (the onScroll source is already 16ms-throttled; subscribers do
 * their own per-instance measure throttle) so fast scrolls cost one cheap
 * synchronous loop over a handful of closed callbacks per frame — no React
 * state, no re-render, no FlatList API coupling.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

/** Called by the chat list's onScroll handler (hot path — keep sync + O(n)). */
export function notifyListScroll(): void {
  if (listeners.size === 0) return;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // a broken subscriber must never break the scroll handler
    }
  }
}

/** Subscribe a gated block; returns the unsubscribe function. */
export function subscribeViewportSignal(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
