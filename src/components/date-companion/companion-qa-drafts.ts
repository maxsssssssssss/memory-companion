import {
  applyPrivateLogout, boundary, encoded, fallbackReceipt, now, observeDraftCutoff, publish, resumePrivateDrafts,
  stopDraftSession, validCutoff, writerKey, writerPrefix
} from "@/lib/client/draft-revocation";

type Direction = "forward" | "backward" | "none";
export type QaDraft = { text: string; start: number; end: number; direction: Direction };
export const emptyQaDraft: QaDraft = { text: "", start: 0, end: 0, direction: "none" };
const prefix = "dailybrief.qa-paper.draft.v1/";
const activeAccountKey = "dailybrief.qa-paper.active-account";
const ownerOf = (key: string) => decodeURIComponent(key.slice(prefix.length).split("/")[0]);
const memory = new Map<string, QaDraft>();
type Writer = { account: string; since: number };
let writer: Writer | undefined;
let channel: BroadcastChannel | undefined;

export function qaDraftKey(account: string, ...scope: (string | number)[]) {
  return prefix + [account, ...scope].map(value => encodeURIComponent(String(value))).join("/");
}

function forget(account: string, before = Infinity) {
  if (Number.isFinite(before)) applyPrivateLogout(account, before);
  discardOlderQuestions(account, before);
}

function discardOlderQuestions(account: string, before: number) {
  if (writer?.account === account && writer.since < before) {
    channel?.close();
    channel = undefined;
    writer = undefined;
    memory.clear();
  }
  try {
    const owner = qaDraftKey(account) + "/";
    let retained = false;
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(owner)) continue;
      if (Number.isFinite(before)) {
        try {
          const saved = JSON.parse(sessionStorage.getItem(key) || "null");
          if ((saved?.since ?? 0) >= before) { retained = true; continue; }
        } catch { /* An invalid draft cannot be restored. */ }
      }
      sessionStorage.removeItem(key);
    }
    if (!retained && writer?.account !== account && sessionStorage.getItem(activeAccountKey) === account) {
      sessionStorage.removeItem(activeAccountKey);
    }
  } catch { /* Check the boundary again before every restore. */ }
}

export function clearQaDrafts(account: string) {
  forget(account);
}

function reconcile() {
  let account = writer?.account;
  try {
    account ??= sessionStorage.getItem(activeAccountKey) ?? undefined;
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(writerPrefix)) continue;
      const at = validCutoff(sessionStorage.getItem(key));
      if (validCutoff(localStorage.getItem(key)) < at) localStorage.setItem(key, encoded(at));
      sessionStorage.removeItem(key);
    }
  } catch { /* Storage access is rechecked on the next visit. */ }
  if (account) {
    const at = boundary(account);
    if (at) forget(account, at);
  }
}

// The local menu can be used outside the date shell. Reread the current
// boundary rather than acting on the payload of a delayed storage event.
export function watchQaDraftRevocation() {
  const stopObserving = observeDraftCutoff(discardOlderQuestions);
  const changed = (e: StorageEvent) => {
    if (e.key?.startsWith(writerPrefix)) { reconcile(); resumePrivateDrafts(); }
  };
  const resume = () => {
    reconcile();
    resumePrivateDrafts();
    if (writer && memory.size && !document.hidden) {
      const { account } = writer;
      void fallbackReceipt(account, undefined, at => forget(account, at));
    }
  };
  window.addEventListener("storage", changed);
  // A window can regain focus without changing its visibility.
  window.addEventListener("focus", resume);
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", resume);
  document.addEventListener("resume", resume);
  reconcile();
  return () => {
    stopObserving();
    stopDraftSession();
    window.removeEventListener("storage", changed);
    window.removeEventListener("focus", resume);
    window.removeEventListener("pageshow", resume);
    document.removeEventListener("visibilitychange", resume);
    document.removeEventListener("resume", resume);
    channel?.close();
    channel = undefined;
  };
}

// Called only after the normal logout receipt and both login fences pass.
export function revokeQaDrafts(account: string) {
  const at = Math.max(now(), (boundary(account) ?? 0) + 1, writer?.account === account ? writer.since + 1 : 0);
  publish(account, at);
  applyPrivateLogout(account, at);
  clearQaDrafts(account);
  try {
    const peer = new BroadcastChannel(writerKey(account));
    try { peer.postMessage(at); } finally { peer.close(); }
  } catch { /* Storage also covers frozen tabs. */ }
}

export function activateQaDraftAccount(account: string) {
  if (writer && writer.account !== account) clearQaDrafts(writer.account);
  reconcile();
  try {
    const previous = sessionStorage.getItem(activeAccountKey);
    if (previous && previous !== account) clearQaDrafts(previous);
    sessionStorage.setItem(activeAccountKey, account);
  } catch { /* Memory only. */ }
  writer ??= { account, since: Math.max(now(), boundary(account) ?? 0) };
  if (channel || typeof BroadcastChannel === "undefined") return;
  try {
    channel = new BroadcastChannel(writerKey(account));
    channel.onmessage = ({ data }) => {
      if (writer?.account !== account || !Number.isSafeInteger(data) || data <= writer.since) return;
      publish(account, data);
      forget(account, data);
    };
  } catch { /* BroadcastChannel may be disabled. */ }
}

export function qaDraftWriter(key: string) {
  const account = ownerOf(key);
  if (writer?.account !== account || writer.since < (boundary(account) ?? 0)) activateQaDraftAccount(account);
  return writer!;
}

export function readQaDraft(key: string): QaDraft {
  const account = ownerOf(key);
  const at = boundary(account);
  if (writer?.account === account && writer.since >= (at ?? 0)) {
    const stored = memory.get(key);
    if (stored) return stored;
  }
  if (at === undefined) return emptyQaDraft;
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) || "null");
    if (draft && (draft.since ?? 0) >= at && typeof draft.text === "string") {
      const clamp = (n: number) => Math.max(0, Math.min(draft.text.length, Math.floor(n) || 0));
      return { text: draft.text, start: clamp(draft.start), end: clamp(draft.end),
        direction: draft.direction === "backward" || draft.direction === "forward" ? draft.direction : "none" };
    }
  } catch { /* Storage may be unavailable in a private tab. */ }
  return emptyQaDraft;
}

// Restoring from another document is the only asynchronous case. Reread
// after verification so a suspended tab cannot reinstall a stale snapshot.
export function resumeQaDraft(key: string, active: Writer, restore: (draft: QaDraft) => void) {
  const apply = () => {
    if (writer !== active) return;
    const saved = readQaDraft(key);
    if (saved.text) restore(saved);
  };
  if (memory.has(key)) return apply();
  try {
    if (sessionStorage.getItem(key)) void fallbackReceipt(active.account, undefined, at => forget(active.account, at)).then(apply);
  } catch { /* No saved draft is accessible. */ }
}

export function writeQaDraft(key: string, draft: QaDraft, active: Writer) {
  if (writer !== active || active.account !== ownerOf(key)) return;
  const at = boundary(active.account);
  if (at !== undefined && active.since < at) { forget(active.account, at); return; }
  if (draft.text) memory.set(key, draft);
  else memory.delete(key);
  try {
    if (draft.text && at !== undefined) {
      // Reserve an equal-size slot so that logout still works at quota.
      const slot = writerKey(active.account);
      if (localStorage.getItem(slot) === null) localStorage.setItem(slot, encoded(0));
      sessionStorage.setItem(key, JSON.stringify({ ...draft, since: active.since }));
    } else if (!draft.text) sessionStorage.removeItem(key);
  } catch {
    // Never resurrect an older saved draft after a failed replacement.
    try { sessionStorage.removeItem(key); } catch { /* Keep this tab's working copy. */ }
  }
}
