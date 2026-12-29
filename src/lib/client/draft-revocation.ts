import { clearFormalNotebookDraftsForAccount, notebookWriterKey } from "./date-companion-notebook-storage";

const dailyPrefixes = [
  "reflection:think:reading:", "reflection:think:comparison:", "daily-brief.thinking-reading.v1:",
  "daily-brief.reflection.reading.v1:", "daily-brief.reflection.memory.v1:",
  "daily-brief.reflection.return-reading.v1:", "daily-reflection:cards-a:"
];
const handoff = "daily-reflection:thinking-handoff:v2";
const seenKey = (account: string) => "daily-brief.reflection.logout:" + encodeURIComponent(account);
function dailyOwner(key: string, value?: string | null) {
  if (key.startsWith("daily-reflection:capture-context:v1:")) return key.slice("daily-reflection:capture-context:v1:".length);
  if (key === handoff) return JSON.parse(value || "null")?.accountId;
  const prefix = dailyPrefixes.find(name => key.startsWith(name));
  if (prefix) return decodeURIComponent(key.slice(prefix.length).split(":")[0]);
}

// A visible editor can miss a peer's broadcast and never receive pageshow.
// Reconcile the verified cutoff with in-memory editors before exposing drafts.
const editors = new Set<(account: string, cutoff: number) => void>();

export function observeDraftCutoff(editor: (account: string, cutoff: number) => void) {
  editors.add(editor);
  return () => { editors.delete(editor); };
}

const retired = new Map<string, number>();
let active: { account: string; cutoff: number; bus?: BroadcastChannel } | undefined;

// The logout cutoff predates any newly verified writer. Never rotate the
// notebook twice for the same receipt, even across storage and broadcast.
export function applyPrivateLogout(account: string, at: number) {
  if (!Number.isSafeInteger(at) || at <= 0) return;
  if (active?.account !== account || active.cutoff < at) {
    retired.set(account, Math.max(at, retired.get(account) ?? 0));
  }
  try {
    const current = localStorage.getItem(notebookWriterKey(account));
    if (!current?.endsWith(".logout") || Number(current.split(".")[0]) < at) {
      clearFormalNotebookDraftsForAccount(account, undefined, at);
    }
  } catch { /* The next accessible document checks again before restoring. */ }
  try {
    const key = seenKey(account);
    if (validCutoff(sessionStorage.getItem(key)) >= at) return;
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i);
      if (!name) continue;
      try {
        if (dailyOwner(name, name === handoff ? sessionStorage.getItem(name) : null) === account) {
          sessionStorage.removeItem(name);
        }
      } catch { /* A malformed record must not stop cleanup of other keys. */ }
    }
    sessionStorage.setItem(key, String(at));
  } catch { /* Storage is unavailable. Keep the in-memory writer retired. */ }
}

// All of the daily editors, including pagehide and unmount callbacks, use
// this check. Keep the drafts' existing wire formats and account keys.
export function storeDailyReading(key: string, value: string) {
  const account = dailyOwner(key, value);
  if (!account || retired.has(account) || active && active.account !== account) return;
  const at = boundary(account);
  if (at && at > (active?.cutoff ?? 0)) { applyPrivateLogout(account, at); return; }
  sessionStorage.setItem(key, value);
}

export function resumePrivateDrafts() {
  const account = active?.account;
  if (!account) return;
  const at = boundary(account);
  if (at) applyPrivateLogout(account, at);
  void fallbackReceipt(account, undefined, saved => applyPrivateLogout(account, saved));
}

export function stopDraftSession() {
  active?.bus?.close();
  active = undefined;
}

export async function bindDraftSession(account: string, current: () => boolean) {
  // A peer can have confirmed a logout with shared web storage disabled.
  // Only allow restoration after checking its fallback receipt.
  let cutoff = boundary(account) ?? 0;
  await fallbackReceipt(account, undefined, saved => { cutoff = Math.max(cutoff, saved); });
  if (!current()) return;
  cutoff = Math.max(cutoff, boundary(account) ?? 0, retired.get(account) ?? 0);
  if (cutoff) {
    applyPrivateLogout(account, cutoff);
    for (const editor of editors) editor(account, cutoff);
  }
  stopDraftSession();
  active = { account, cutoff };
  retired.delete(account);
  try {
    const bus = new BroadcastChannel(writerKey(account));
    active.bus = bus;
    bus.onmessage = ({ data }) => {
      if (active?.bus !== bus || !Number.isSafeInteger(data) || data <= cutoff) return;
      publish(account, data);
      applyPrivateLogout(account, data);
    };
  } catch { /* Storage and foreground reconciliation still apply. */ }
}

export const writerPrefix = "dailybrief.qa-paper.writer/";
export const writerKey = (account: string) => writerPrefix + encodeURIComponent(account);
// Only a locally confirmed logout advances this per-account boundary. A
// monotonic timestamp relative to the shared time origin lets a late peer
// retire old editors without touching drafts started after that receipt.
// It is never a server session identifier or a grant of access.
export const now = () => Math.floor((performance.timeOrigin + performance.now()) * 1000);
export const encoded = (n: number) => String(n).padStart(16, "0");
export function validCutoff(value: unknown) {
  const at = Number(value);
  return Number.isSafeInteger(at) && at > 0 && at < Number.MAX_SAFE_INTEGER ? at : 0;
}

export function boundary(account: string) {
  try { return validCutoff(localStorage.getItem(writerKey(account))); }
  catch { return undefined; }
}

// If the confirming tab cannot write web storage, it can close before a
// sleeping peer sees the broadcast. Keep only a cutoff in the browser's
// transactional store in that case. Never store a draft or a login token.
export function fallbackReceipt(account: string | number, at?: number, consume?: (at: number) => void): Promise<void> {
  return new Promise<void>(resolve => {
    const request = indexedDB.open("dailybrief.qa-paper.logout", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("cutoffs");
    request.onerror = request.onblocked = () => resolve();
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("cutoffs", at ? "readwrite" : "readonly");
        tx.onabort = tx.oncomplete = () => resolve();
        const store = tx.objectStore("cutoffs");
        const previous = store.get(account);
        previous.onsuccess = () => {
          const saved = validCutoff(previous.result);
          if (at && at > saved) store.put(at, account);
          if (!at && saved) consume?.(saved);
        };
      } catch { resolve(); }
      finally { db.close(); }
    };
  }).catch(() => { /* Only the synchronous receipt is available. */ });
}

export function publish(account: string, at: number) {
  const key = writerKey(account);
  // A receiver without web storage may still have an old tab-local draft.
  // Keep the same receipt available to it even if the sender has storage.
  void fallbackReceipt(account, at);
  try {
    if (validCutoff(localStorage.getItem(key)) < at) localStorage.setItem(key, encoded(at));
  } catch {
    // If this tab alone cannot reach shared storage and another document is
    // away, retry its confirmed boundary when this tab resumes the app.
    try { sessionStorage.setItem(key, encoded(Math.max(validCutoff(sessionStorage.getItem(key)), at))); }
    catch { /* Live peers may still get the scoped broadcast. */ }
  }
}

// A numeric key is disjoint from all account IDs. A delayed last 401
// cannot authorize deletion of a draft written after another tab logged in.
const loginKey = 0;
export function recordLocalLogin() {
  if (typeof indexedDB !== "undefined") void fallbackReceipt(loginKey, now());
}
export async function loggedInSince(start: number) {
  let changed = false;
  if (typeof indexedDB !== "undefined") {
    await fallbackReceipt(loginKey, undefined, time => { changed = time >= start; });
  }
  return changed;
}
