import { recordLocalLogin } from "./draft-revocation";
import { watchSession } from "./session-recovery";
import { reconcileNotebookWrite } from "./date-companion-notebook-storage";

// One endpoint per document. BroadcastChannel excludes the sending instance,
// not other instances created in that same document.
const channel = "daily-brief:session-change";
type Notice = "invalidate" | "recheck";
type Listener = (notice: Notice) => void;
const listeners = new Set<Listener>();
let endpoint: BroadcastChannel | null = null;
let generation = 0;
// A login can race an already sampled 401, including while a browser has
// queued but not dispatched its storage event. This anonymous write fence
// can veto destructive cleanup. It never establishes identity.
const loginKey = channel + ":login";
let peerInvalidations = 0;
export const invalidationCount = () => peerInvalidations;
export function loginFence() {
  try { return window.localStorage.getItem(loginKey); }
  catch { return null; }
}

export function announceLogin() {
  recordLocalLogin();
  try { window.localStorage.setItem(loginKey, Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-")); }
  catch { /* Notifications and server verification remain available. */ }
  announceSessionChange();
}

let recovery: ReturnType<typeof watchSession> | undefined;
export const hasSessionRecovery = () => !!recovery;
export const bindSessionRevision = (value: string | null) => recovery?.bind(value) ?? true;
export const sessionGeneration = () => generation;

// Attach only to same-origin business requests, never to identity probes,
// login, or logout (which holds its own instance-specific precondition).
export async function sessionFetch(input: RequestInfo | URL, init?: RequestInit, transport: typeof fetch = fetch) {
  const owner = recovery;
  const revision = owner?.revision;
  if (!revision || typeof input !== "string" || !input.startsWith("/api/") || input.startsWith("/api/auth/")) {
    return transport(input, init);
  }
  const headers = new Headers(init?.headers);
  headers.set("X-Session-Revision", revision);
  const response = await transport(input, { ...init, headers });
  if (response.status === 401 && owner === recovery && !isRevoking()) owner?.notice();
  return response;
}

function openChannel() {
  try {
    if (typeof BroadcastChannel !== "undefined") return new BroadcastChannel(channel);
  } catch { /* Restricted browsing context. Try storage events instead. */ }
  return null;
}

// A peer may see 401 before this document receives its own successful
// response. Its request for verification is already covered by our bounded
// identity check. Never suppress a login or a confirmed invalidation.
const verifying = new Map<number, number>();
export const isRevoking = () => verifying.has(generation);

// A discussion read in a sibling tab can get a 401 while the logout receipt
// is still in flight. This short-lived hint can only defer draft deletion.
// Never use it for access, identity or revocation. Bound it if a tab crashes.
const pendingLogout = channel + ":pending";
export function pendingLogoutReceipt() {
  if (isRevoking()) return true;
  try {
    const until = Number(localStorage.getItem(pendingLogout)?.split(":")[0]);
    return until > Date.now() && until <= Date.now() + 13_000;
  } catch { return false; }
}

export async function duringRevocation<T>(run: () => Promise<T>) {
  const epoch = generation;
  const marker = String(Date.now() + 13_000) + ":" + Math.random().toString(36).slice(2);
  try { localStorage.setItem(pendingLogout, marker); } catch { /* Memory only. */ }
  verifying.set(epoch, (verifying.get(epoch) ?? 0) + 1);
  try { return await run(); }
  finally {
    try {
      if (localStorage.getItem(pendingLogout) === marker) localStorage.removeItem(pendingLogout);
    } catch { /* Storage unavailable. */ }
    const remaining = (verifying.get(epoch) ?? 1) - 1;
    if (remaining) verifying.set(epoch, remaining);
    else {
      verifying.delete(epoch);
      // Let the menu consume its receipt first. A failed attempt may have
      // left the page covered after a foreground transition.
      if (recovery) window.setTimeout(() => {
        if (epoch === generation) recovery?.settled();
      }, 0);
    }
  }
}

function receive(value: unknown, peer = false) {
  if (peer && value === "recheck" && verifying.has(generation)) return;
  if (value !== "invalidate" && value !== "recheck") return;
  if (peer && value === "invalidate") peerInvalidations++;
  if (recovery) { recovery.notice(); return; }
  deliver(value);
}

function deliver(value: Notice) {
  generation++;
  for (const listener of Array.from(listeners)) listener(value);
}

function changed(event: StorageEvent) {
  if (event.key === channel) receive(event.newValue, true);
}

export function announceSessionChange(notice: Notice = "invalidate") {
  if (typeof window === "undefined") return;
  const bus = endpoint ?? openChannel();
  try {
    bus?.postMessage(notice);
  } catch { /* The storage channel may still reach the peer. */ }
  finally { if (bus !== endpoint) bus?.close(); }
  // Send the existing minimal wire format on both paths. The receiver
  // retires its bound revision once, regardless of order or duplicates.
  try {
    localStorage.setItem(channel, notice);
    localStorage.removeItem(channel);
  } catch { /* Revocation does not depend on storage access. */ }
  if (notice === "recheck") receive(notice);
  else generation++;
}

export function acknowledgeLocalLogout() {
  recovery?.signedOut();
  announceSessionChange();
}

export function recheckThisDocument() {
  receive("recheck");
}

export function onSessionChange(invalidate: Listener, retry?: HTMLDialogElement) {
  if (!listeners.size) {
    endpoint = openChannel();
    if (endpoint) endpoint.onmessage = event => receive(event.data, true);
    window.addEventListener("storage", changed);
    window.addEventListener("storage", reconcileNotebookWrite);
  }
  if (retry) recovery = watchSession(retry, !!endpoint, isRevoking, () => deliver("invalidate"));
  listeners.add(invalidate);
  return () => {
    if (retry) { recovery?.stop(); recovery = undefined; }
    listeners.delete(invalidate);
    if (listeners.size) return;
    endpoint?.close();
    endpoint = null;
    window.removeEventListener("storage", changed);
    window.removeEventListener("storage", reconcileNotebookWrite);
  };
}
