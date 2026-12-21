import { reconcileNotebookWrite } from "./date-companion-notebook-storage";

// One endpoint per document. BroadcastChannel excludes the sending instance,
// not other instances created in that same document.
const channel = "daily-brief:session-change";
type Notice = "invalidate" | "recheck";
type Listener = (notice: Notice) => void;
const listeners = new Set<Listener>();
let endpoint: BroadcastChannel | null = null;
let generation = 0;
export const sessionGeneration = () => generation;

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
export async function duringRevocation<T>(run: () => Promise<T>) {
  const epoch = generation;
  verifying.set(epoch, (verifying.get(epoch) ?? 0) + 1);
  try { return await run(); }
  finally {
    const remaining = (verifying.get(epoch) ?? 1) - 1;
    if (remaining) verifying.set(epoch, remaining);
    else verifying.delete(epoch);
  }
}

function receive(value: unknown, peer = false) {
  if (peer && value === "recheck" && verifying.has(generation)) return;
  if (value !== "invalidate" && value !== "recheck") return;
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
    if (bus) bus.postMessage(notice);
    else {
      localStorage.setItem(channel, notice);
      localStorage.removeItem(channel);
    }
  } catch { /* Storage restrictions cannot undo a server-side revocation. */ }
  finally { if (bus !== endpoint) bus?.close(); }
  if (notice === "recheck") receive(notice);
  else generation++;
}

export function recheckThisDocument() {
  receive("recheck");
}

export function onSessionChange(invalidate: Listener) {
  if (!listeners.size) {
    endpoint = openChannel();
    if (endpoint) endpoint.onmessage = event => receive(event.data, true);
    else window.addEventListener("storage", changed);
    window.addEventListener("storage", reconcileNotebookWrite);
  }
  listeners.add(invalidate);
  return () => {
    listeners.delete(invalidate);
    if (listeners.size) return;
    endpoint?.close();
    endpoint = null;
    window.removeEventListener("storage", changed);
    window.removeEventListener("storage", reconcileNotebookWrite);
  };
}
