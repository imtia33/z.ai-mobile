#!/usr/bin/env node
/* eslint-disable */
/**
 * qa-w98-mobile-registry-wipe.cjs — the W98 mobile suite: the overnight
 * dormant-account registry wipe (the Windows W98 twin, RN-adapted).
 *
 * THE DEFECT (user report: "only the currently focused account persisted"):
 *   readRaw() flattened a THROWN storage read (web: a localStorage
 *   exception; native: a SecureStore/keychain rejection — device locked,
 *   keystore error) to 'absent' → a cold-boot saveAccount rewrote the
 *   index to one row → pruneOrphanTokens deleted every other slot token.
 *
 * THE FIX: tri-state trusted reads (mutations refuse untrusted rewrites),
 * rebuild-from-slots (surviving slot keys reconstruct the registry),
 * and the global prune sweep is DEAD (orphan keys are recovery data).
 *
 * EXECUTED on the web platform branch (Platform.OS === 'web' shim → the
 * localStorage path; the native branch is the same logic over
 * readRawTri's SecureStore rejection mapping).
 */

const fs = require("fs");
const path = require("path");
const ts = require(path.join(__dirname, "..", "node_modules", "typescript"));

const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function check(name, ok, why) {
  if (ok) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (why ? "  — " + why : "")); }
}
function readRel(p) { return fs.readFileSync(path.join(ROOT, p), "utf8"); }

function transpile(rel) {
  return ts.transpileModule(readRel(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}

function makeFakeStorage() {
  const store = new Map();
  return {
    store,
    throwOnRead: false,
    getItem(k) {
      if (this.throwOnRead) throw new Error("storage read failed (transient)");
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) { store.set(String(k), String(v)); },
    removeItem(k) { store.delete(k); },
    key(i) {
      if (this.throwOnRead) throw new Error("storage read failed (transient)");
      const keys = [...store.keys()];
      return keys[i] ?? null;
    },
    get length() {
      if (this.throwOnRead) throw new Error("storage read failed (transient)");
      return store.size;
    },
  };
}

function jwt(id, email) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ id, email, name: email ? email.split("@")[0] : "Account" })}.${b64({ sig: "x" })}`;
}

function loadAccounts(storage) {
  const m = { exports: {} };
  new Function("require", "module", "exports", "localStorage", transpile("lib/accounts.ts"))(
    (name) => {
      if (name === "react-native") return { Platform: { OS: "web", select: (o) => o.web } };
      if (name === "./secure-store-weak") return { SecureStore: { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} } };
      if (name === "./api") return { chatBaseUrl: "https://chat.z.ai" };
      if (name === "./signature") return { extractUserIdFromToken: (t) => { try { return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).id ?? ""; } catch { return ""; } } };
      return require(name);
    },
    m, m.exports, storage,
  );
  return m.exports;
}

(async () => {
  /* ── A. the overnight wipe (executed repro) ─────────────────────────── */
  console.log("A. the overnight wipe — storage throws at boot (executed)");
  {
    const storage = makeFakeStorage();
    const A = loadAccounts(storage);
    const tA = jwt("user-A", "a@x.com");
    const tB = jwt("user-B", "b@x.com");
    await A.saveAccount({ userId: "user-A", email: "a@x.com", name: "A", avatar: "", authMethod: "email" }, tA);
    await A.saveAccount({ userId: "user-B", email: "b@x.com", name: "B", avatar: "", authMethod: "email" }, tB);
    check("A0 setup: two registered accounts exist", (await A.listAccounts()).length === 2);

    storage.throwOnRead = true;
    await A.saveAccount({ userId: "user-A", email: "a@x.com", name: "A", avatar: "", authMethod: "email" }, tA);
    await A.markAccountStale("user-B");
    await A.clearAccountStale("user-A");
    await A.touchLastUsed("user-A");
    await A.removeAccount("user-B");
    storage.throwOnRead = false;

    const rows = await A.listAccounts();
    check("A1 saveAccount REFUSED the untrusted rewrite (index intact)",
      rows.length === 2, "rows=" + rows.length);
    check("A2 BOTH dormant slot tokens SURVIVED the throwing boot",
      storage.store.get("account_token_user-B") === tB &&
      storage.store.get("account_token_user-A") === tA);
    check("A3 removeAccount in the window deleted NOTHING",
      storage.store.get("account_token_user-B") === tB);
  }

  /* ── B. rebuild-from-slots (executed) ────────────────────────────────── */
  console.log("B. rebuild-from-slots (executed)");
  {
    const storage = makeFakeStorage();
    storage.store.set("accounts_index", "{corrupt json!!!");
    storage.store.set("account_token_user-A", jwt("user-A", "a@x.com"));
    storage.store.set("account_token_user-B", jwt("user-B", "b@x.com"));
    const A = loadAccounts(storage);
    const rows = await A.listAccounts();
    check("B1 corrupt index: BOTH rows recovered from slots", rows.length === 2, "rows=" + rows.length);
    check("B2 recovered rows are stale-marked",
      rows.every((r) => typeof r.staleAt === "string"));
    check("B3 the corrupt blob was quarantined",
      storage.store.get("accounts_index.corrupt") === "{corrupt json!!!");

    const s2 = makeFakeStorage();
    s2.store.set("account_token_user-C", jwt("user-C", "c@x.com"));
    const A2 = loadAccounts(s2);
    check("B4 absent index + slot: the row is rebuilt",
      (await A2.listAccounts()).length === 1);

    const s3 = makeFakeStorage();
    const A3 = loadAccounts(s3);
    check("B5 fresh device: [] (not an error)",
      (await A3.listAccounts()).length === 0);
  }

  /* ── C. the sweep is dead (executed) ────────────────────────────────── */
  console.log("C. the global prune sweep is dead (executed)");
  {
    const storage = makeFakeStorage();
    const A = loadAccounts(storage);
    storage.store.set("account_token_orphan-1", jwt("orphan-1", "o@x.com"));
    await A.saveAccount({ userId: "user-A", email: "a@x.com", name: "A", avatar: "", authMethod: "email" }, jwt("user-A", "a@x.com"));
    check("C1 an orphan slot key SURVIVES a saveAccount",
      storage.store.get("account_token_orphan-1") !== undefined);
    await A.markAccountStale("user-A");
    await A.touchLastUsed("user-A");
    check("C2 the orphan survives every mutation",
      storage.store.get("account_token_orphan-1") !== undefined);
    await A.removeAccount("user-A");
    check("C3 removeAccount deletes ONLY the told key",
      storage.store.get("account_token_user-A") === undefined &&
      storage.store.get("account_token_orphan-1") !== undefined);
  }

  /* ── D. happy-path regression (executed) ────────────────────────────── */
  console.log("D. happy-path regression (executed)");
  {
    const storage = makeFakeStorage();
    const A = loadAccounts(storage);
    const t1 = jwt("user-A", "a@x.com");
    await A.saveAccount({ userId: "user-A", email: "a@x.com", name: "A", avatar: "", authMethod: "email" }, t1);
    check("D1 save + list round-trips", (await A.listAccounts()).length === 1);
    await A.markAccountStale("user-A");
    check("D2 markAccountStale flags the row",
      (await A.listAccounts())[0].staleAt !== undefined);
    await A.clearAccountStale("user-A");
    const before = storage.store.get("accounts_index");
    await A.saveAccount({ userId: "user-A", email: "a@x.com", name: "A", avatar: "", authMethod: "email" }, t1);
    check("D3 clearAccountStale re-arms; idempotent save skips the rewrite",
      (await A.listAccounts())[0].staleAt === undefined &&
      storage.store.get("accounts_index") === before);
    const tokBefore = storage.store.get("account_token_user-A");
    await A.saveAccountToken("user-A", tokBefore);
    check("D4 saveAccountToken CAS-skips an unchanged value",
      storage.store.get("account_token_user-A") === tokBefore);
    await A.saveAccount({ userId: "guest-1", email: "", name: "g", avatar: "", authMethod: "guest" }, jwt("guest-1"));
    check("D5 guest profiles are never indexed",
      (await A.listAccounts()).every((r) => r.userId !== "guest-1"));
    await Promise.all([
      A.saveAccount({ userId: "user-B", email: "b@x.com", name: "B", avatar: "", authMethod: "email" }, jwt("user-B", "b@x.com")),
      A.saveAccount({ userId: "user-C", email: "c@x.com", name: "C", avatar: "", authMethod: "email" }, jwt("user-C", "c@x.com")),
    ]);
    check("D6 concurrent saves both land (mutex intact)",
      (await A.listAccounts()).length === 3);
  }

  /* ── E. wiring (source) ─────────────────────────────────────────────── */
  console.log("E. wiring (source)");
  {
    const src = readRel("lib/accounts.ts");
    check("E1 no pruneOrphanTokens definition or call remains",
      !/async function pruneOrphanTokens/.test(src));
    check("E2 all index mutations use the trusted read",
      (src.match(/readIndexTrusted\(\)/g) || []).length === 7,
      "count=" + (src.match(/readIndexTrusted\(\)/g) || []).length);
    check("E3 the tri-state primitives exist (readRawTri handles BOTH platforms)",
      /readRawTri/.test(src) && /SecureStore.getItemAsync/.test(src.split("readRawTri")[1] ?? "") === true);
    check("E4 rotateRegisteredAccounts never deletes",
      (() => {
        const i = src.indexOf("export async function rotateRegisteredAccounts");
        const body = i === -1 ? "" : src.slice(i);
        return !/removeAccount\(/.test(body) && !/pruneOrphanTokens/.test(body);
      })());
    check("E5 the W96 mobile boot gate untouched",
      /no server verdict|WITHOUT a server verdict|never asked/i.test(readRel("lib/session.tsx")));
  }

  console.log(`\nW98 mobile registry-wipe suite: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log("  FAIL  suite threw  — " + String(e));
  process.exit(1);
});
