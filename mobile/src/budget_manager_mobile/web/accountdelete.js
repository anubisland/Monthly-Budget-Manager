/*
 * accountdelete.js — "Delete account" for the optional sync.
 *
 * Deletes the cloud copy (Firestore budgets/{uid}) and then the Firebase Auth
 * account, and forgets this device's sync bookkeeping. The budget on this
 * device is deliberately left alone: it never needed an account, and the
 * Settings "Reset All" button already erases it for anyone who wants that.
 *
 * Kept out of sync.js because it is a separate job with its own UI state;
 * sync.js hands over the Firebase handles and two hooks — pause (stop the
 * session so nothing pushes the document back while it is being deleted) and
 * forget (drop this account's localStorage keys). The same file runs on the
 * web build and in the Android WebView, so budget.elwazir.org/#delete-account
 * is the web deletion path the store listing points at.
 */

import {
  deleteUser, reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { doc, deleteDoc, getDocFromServer } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

// Firebase refuses deleteUser for a sign-in older than a few minutes, and its
// exact window is its own business. So the password is always asked for and
// checked before anything is deleted: a refusal then lands while nothing is
// gone yet, instead of between the two deletions.
// deleteDoc on the persistent cache waits forever offline rather than failing,
// so it is bounded; an unanswered delete must read as "nothing was deleted".
const SERVER_TIMEOUT_MS = 15000;

let armed = false;
let busy = false; // one deletion at a time, whatever gets tapped twice

function el(id) { return document.getElementById(id); }

function showReauth(show) {
  const box = el("sync-reauth");
  if (box) box.style.display = show ? "" : "none";
  const pass = el("sync-reauth-pass");
  if (pass) { pass.value = ""; if (show) pass.focus(); }
}

// Two taps instead of confirm(), for the same reason as Reset All: the
// Android WebView answers confirm() false without showing anything.
function arm(btn, setStatus) {
  armed = true;
  btn.textContent = label("sync_delete_confirm", "Tap again to delete your account");
  btn.style.background = "var(--exp)";
  btn.style.color = "#fff";
  clearTimeout(btn._t);
  btn._t = setTimeout(function () { disarm(); }, 5000);
  setStatus("sync_delete_warn",
    "This deletes your account and its cloud copy. The budget on this device stays.");
}

function disarm() {
  armed = false;
  const btn = el("sync-delete");
  if (!btn) return;
  clearTimeout(btn._t);
  btn.textContent = label("sync_delete", "Delete account");
  btn.style.background = "";
  btn.style.color = "var(--exp)";
}

function label(key, fallback) {
  try {
    if (typeof t === "function") { const v = t(key); if (v && v !== key) return v; }
  } catch (e) { /* keep the fallback */ }
  return fallback;
}

function withTimeout(promise) {
  let timer;
  const late = new Promise(function (_, reject) {
    timer = setTimeout(function () { reject({ code: "unavailable" }); }, SERVER_TIMEOUT_MS);
  });
  return Promise.race([promise, late]).finally(function () { clearTimeout(timer); });
}

/** Said on the sign-in gate as well as the card: deleteUser signs out, and
 *  the gate that follows covers Settings. */
function announceDeleted(ctx) {
  ctx.setStatus("sync_deleted", "account deleted — the budget on this device was kept");
  // setGate clears gate-err when it shows the gate, which may happen after
  // this line; it reads the note back from here.
  window.__bmDeletedNote = label("sync_deleted", "account deleted — the budget on this device was kept");
  const gateMsg = el("gate-err");
  if (gateMsg) gateMsg.textContent = label("sync_deleted", "account deleted — the budget on this device was kept");
}

const isTimeout = (e) => !!e && (e.code === "unavailable" || e.code === "auth/network-request-failed");

/** After a timeout the outcome is unknown: the persistent cache may still send
 *  the queued delete later. Ask the server what actually happened.
 *  Returns "deleted", "partial" (cloud copy gone, account kept) or "unknown". */
async function verify(ctx, user) {
  try {
    await withTimeout(user.reload());
  } catch (e) {
    if (e && (e.code === "auth/user-not-found" || e.code === "auth/user-token-expired")) return "deleted";
    return "unknown";
  }
  try {
    const snap = await withTimeout(getDocFromServer(doc(ctx.db, "budgets", user.uid)));
    // Still there: the delete may yet arrive from the queue, so it is unknown.
    return snap.exists() ? "unknown" : "partial";
  } catch (e) {
    return "unknown";
  }
}

async function deleteEverything(ctx, user) {
  ctx.pause();
  try {
    await withTimeout(deleteDoc(doc(ctx.db, "budgets", user.uid)));
  } catch (e) {
    // The server refused the delete outright: nothing is queued, so the
    // session can safely carry on. A timeout is not a refusal.
    if (!isTimeout(e)) { ctx.resume(); throw e; }
    return settle(ctx, user, await verify(ctx, user));
  }
  // From here a delete of budgets/{uid} has been issued, so sync is never
  // resumed for this uid in this page: a resume would push the copy back.
  try {
    await withTimeout(deleteUser(user)); // signs out; onAuthStateChanged ends the session
  } catch (e) {
    return settle(ctx, user, isTimeout(e) ? await verify(ctx, user) : "partial");
  }
  return settle(ctx, user, "deleted");
}

/** Report an outcome. Only "deleted" ends things; the other two leave sync
 *  paused and ask for another try, which is safe because both deletes are
 *  idempotent. */
function settle(ctx, user, outcome) {
  if (outcome === "deleted") {
    ctx.forget(user.uid);
    showReauth(false);
    announceDeleted(ctx);
    return;
  }
  const msg = outcome === "partial"
    ? label("sync_delete_partial", "the cloud copy was deleted but the account was not — try again")
    : label("sync_delete_unknown", "not sure whether the account was deleted — check your connection and try again");
  ctx.setStatus(outcome === "partial" ? "sync_delete_partial" : "sync_delete_unknown", msg);
  ctx.showError(msg);
}

function reportFailure(ctx, e) {
  const code = e && e.code;
  console.error("account delete failed:", code || e);
  const why = isTimeout(e)
    ? label("sync_delete_offline", "no connection — nothing was deleted")
    : ctx.friendly(code);
  ctx.showError(why + " · " + label("sync_delete_kept", "your account was not deleted"));
}

async function run(ctx, password) {
  const user = ctx.auth.currentUser;
  ctx.showError("");
  if (!user) { ctx.showError(label("sync_delete_signin", "sign in first, then delete the account")); return; }
  if (!navigator.onLine) { ctx.showError(label("sync_delete_offline", "no connection — nothing was deleted")); return; }
  if (busy) return;
  busy = true;
  ctx.setStatus("sync_deleting", "deleting account…");
  let reauthed = false;
  try {
    await withTimeout(reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password)));
    reauthed = true;
    await deleteEverything(ctx, user);
  } catch (e) {
    // Only failures before any deletion reach here (reauth, or a refused
    // deleteDoc after which the session was resumed), so "not deleted" is true.
    reportFailure(ctx, e);
    if (!reauthed) ctx.setStatus("sync_synced", "synced");
  } finally {
    busy = false;
    password = null;
    const pass = el("sync-reauth-pass");
    if (pass) pass.value = "";
  }
}

/** Wire the button, the password step and the #delete-account deep link.
 *  ctx: { auth, db, pause, resume, forget, setStatus, showError, friendly }. */
export function wireAccountDelete(ctx) {
  const btn = el("sync-delete");
  if (!btn) return; // an older cached page without the control
  btn.addEventListener("click", function () {
    if (!armed) { arm(btn, ctx.setStatus); return; }
    disarm();
    showReauth(true);
  });
  const go = el("sync-reauth-go");
  if (go) go.addEventListener("click", function () {
    const pass = el("sync-reauth-pass");
    if (pass && pass.value) run(ctx, pass.value);
  });
  const cancel = el("sync-reauth-cancel");
  if (cancel) cancel.addEventListener("click", function () { showReauth(false); });
}
