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
import { doc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

// Firebase refuses deleteUser for a sign-in older than about five minutes.
// Asking for the password up front, rather than after the cloud copy is
// already gone, keeps the two deletions from landing half-done.
const RECENT_LOGIN_MS = 4 * 60 * 1000;

let armed = false;

function el(id) { return document.getElementById(id); }

function needsReauth(user) {
  const last = Date.parse((user.metadata && user.metadata.lastSignInTime) || "");
  return !last || Date.now() - last > RECENT_LOGIN_MS;
}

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

async function deleteEverything(ctx, user) {
  ctx.pause();
  await deleteDoc(doc(ctx.db, "budgets", user.uid));
  await deleteUser(user); // signs out; onAuthStateChanged ends the session
  ctx.forget(user.uid);
  showReauth(false);
  ctx.setStatus("sync_deleted", "account deleted — the budget on this device was kept");
}

function reportFailure(ctx, e) {
  const code = e && e.code;
  if (code === "auth/requires-recent-login") { showReauth(true); return; }
  console.error("account delete failed:", code || e);
  ctx.showError(ctx.friendly(code));
  ctx.resume();
}

async function run(ctx, password) {
  const user = ctx.auth.currentUser;
  if (!user) return;
  if (password == null && needsReauth(user)) { showReauth(true); return; }
  try {
    if (password != null) {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    }
    await deleteEverything(ctx, user);
  } catch (e) {
    reportFailure(ctx, e);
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
    run(ctx, null);
  });
  const go = el("sync-reauth-go");
  if (go) go.addEventListener("click", function () {
    const pass = el("sync-reauth-pass");
    if (pass && pass.value) run(ctx, pass.value);
  });
  const cancel = el("sync-reauth-cancel");
  if (cancel) cancel.addEventListener("click", function () { showReauth(false); });
}
