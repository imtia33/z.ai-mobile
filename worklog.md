
---
Task ID: W75 (mobile parity — usage endpoints missing the /api/v1 prefix)
Agent: Super Z (session web-f9900ad2)
Task: While fixing the Windows "usage surface never rendered" report, the same five-path bug was found in the mobile port.

Work Log:
- lib/usage-api.ts carried the identical defect as the Windows wave: api.request fetches `${base}${path}` with no /api/v1 auto-prefix and the five usage paths omitted it (plan-usage, feature-quota/summary, token-usage/summary, plan/credit-usage, subscription) — every call served the SPA's HTML shell, json() threw, catch → null, and the usage widget silently hid on live accounts.
- FIX: all five paths prefixed + the W75 contract comment at the import site (same wording as the Windows fix).
- VERIFICATION: npx tsc --noEmit exit 0. QA scripts grep code, not the wire — the Windows repo's qa-w73 A5 regression check now guards this class; the mobile QA gained no equivalent this wave (flagged as follow-up).
