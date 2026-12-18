/*
 * live_auth_probe.mjs — one real end-to-end check that the LIVE project's
 * email/password provider works and the deployed Firestore rules isolate a
 * user's own document. Creates a throwaway user, writes + reads + confirms a
 * second identity cannot read it, then deletes the throwaway user.
 *
 * The apiKey is the public web identifier (rules are the access control, not
 * the key). No secret is in this file. The key is restricted to the app's HTTP
 * referrers, so every Identity Toolkit call sends the live origin as Referer.
 *
 *   node scripts/live_auth_probe.mjs <apiKey>
 */

const KEY = process.argv[2];
if (!KEY) { console.error("usage: node scripts/live_auth_probe.mjs <apiKey>"); process.exit(2); }

const ID = "https://identitytoolkit.googleapis.com/v1";
const BASE = "https://firestore.googleapis.com/v1";
const PROJECT = "apps-elwz";
const DOC = (uid) => `${BASE}/projects/${PROJECT}/databases/(default)/documents/budgets/${uid}`;

const ORIGIN = "https://budget.elwazir.org/";
const JSON_H = { "Content-Type": "application/json", Referer: ORIGIN };
// Fresh per run, so no fixed password for a live project sits in the repo.
const PASSWORD = "probe-" + crypto.randomUUID();
let failed = false;
const check = (ok, label, status) => {
  if (!ok) failed = true;
  console.log((ok ? "PASS" : "FAIL") + " " + label + "  [" + status + "]");
};

async function idt(op, body) {
  return fetch(`${ID}/accounts:${op}?key=${KEY}`, { method: "POST", headers: JSON_H, body: JSON.stringify(body) });
}

async function signUp(tag) {
  const email = `probe-${tag}-${Date.now()}@example.invalid`;
  const r = await idt("signUp", { email, password: PASSWORD, returnSecureToken: true });
  if (!r.ok) throw new Error(`signUp ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  created.push(j.idToken); // registered before anything else can fail
  return { email, ...j };
}

// Every account the probe creates, deleted in main()'s finally even when a
// step throws, so a failing run does not leave real users in the project.
const created = [];

async function main() {
  try { await probe(); }
  catch (e) { failed = true; console.error("ERR", e.message); }
  finally {
    // One failed deletion must not stop the others.
    for (const t of created) {
      try {
        const r = await idt("delete", { idToken: t });
        check(r.ok, "throwaway user deleted", r.status);
      } catch (e) { failed = true; console.error("FAIL throwaway user delete", e.message); }
    }
  }
  console.log(failed ? "probe FAILED" : "probe complete");
  if (failed) process.exit(1);
}

async function probe() {
  // 1. Sign up a throwaway account (proves the provider is enabled live),
  //    then sign in with the same password (proves the credential round-trips).
  const first = await signUp("a");
  console.log("PASS signUp live  uid=" + first.localId);
  let r = await idt("signInWithPassword", { email: first.email, password: PASSWORD, returnSecureToken: true });
  check(r.ok, "signIn live", r.status);
  if (!r.ok) return;
  const u = await r.json();

  // 2. Owner writes + reads their own document on LIVE Firestore.
  const H = { "Content-Type": "application/json", Authorization: "Bearer " + u.idToken };
  const body = JSON.stringify({ fields: { data: { mapValue: { fields: { version: { integerValue: "2" } } } } } });
  r = await fetch(DOC(u.localId), { method: "PATCH", headers: H, body });
  check(r.ok, "owner writes live", r.status);

  r = await fetch(DOC(u.localId), { headers: H });
  check(r.status === 200, "owner reads live", r.status);

  // 3. Anonymous cannot read it (rules deny without request.auth).
  r = await fetch(DOC(u.localId));
  check(r.status === 403, "anonymous denied on live", r.status);

  // 4. A second signed-in user cannot read or overwrite the first user's doc.
  const other = await signUp("b");
  const OH = { "Content-Type": "application/json", Authorization: "Bearer " + other.idToken };
  r = await fetch(DOC(u.localId), { headers: OH });
  check(r.status === 403, "cross-user read denied on live", r.status);
  r = await fetch(DOC(u.localId), { method: "PATCH", headers: OH, body });
  check(r.status === 403, "cross-user write denied on live", r.status);

  // Note: the budgets/<uid> document is left (owner rule forbids this script
  // deleting it without the rules' delete path, and it is a stray uid).
}
main().catch((e) => { console.error("ERR", e.message); process.exit(1); });
