import { bindDraftSession, loggedInSince, now } from "./draft-revocation";
import { bindSessionRevision, duringRevocation, hasSessionRecovery, invalidationCount, loginFence, sessionGeneration } from "./session-change";

type LogoutState = "failed" | "cancelled" | "timeout" | "network" | "expired" | "replaced" | "unknown" | "superseded";

export class LogoutFailure extends Error {
  constructor(readonly state: LogoutState, cause?: unknown) {
    super("Logout not confirmed", { cause });
  }
}

async function bounded<T>(milliseconds: number, parent: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, milliseconds);
  try {
    const value = await run(controller.signal);
    if (controller.signal.aborted) throw controller.signal.reason;
    return value;
  } catch (error) {
    if (timedOut) throw new DOMException("Timeout", "TimeoutError");
    throw error;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
  }
}

// Keep the request cancellable even for legacy servers. A route change must
// not cancel the receipt. The server-side precondition still fences relogins.
export function confirmLogout(run: (signal: AbortSignal) => Promise<void>) {
  return bounded(13_000, undefined, run);
}

// The revision is an opaque precondition, never an authentication credential.
// Keep it with this API instance, not in local storage or the broadcast.
export function createSessionLogout(request: (input: string, init: RequestInit) => Promise<Response>) {
  let revision: string | null = null;
  let read = 0;
  const header = "x-session-revision";

  async function identify<T>(signal: AbortSignal | undefined, parse: (response: Response) => Promise<T>) {
    const epoch = sessionGeneration();
    const ticket = ++read;
    const response = await request("/api/auth/me", { method: "GET", signal });
    const user = await parse(response);
    if (ticket === read && !signal?.aborted && response.ok) {
      const next = response.headers.get(header);
      if (epoch !== sessionGeneration() || !bindSessionRevision(next)) throw new LogoutFailure("superseded");
      if (hasSessionRecovery() && user && typeof user === "object" && "id" in user && typeof user.id === "string") {
        const current = () => epoch === sessionGeneration() && ticket === read && !signal?.aborted;
        await bindDraftSession(user.id, current);
        if (!current()) throw new LogoutFailure("superseded");
      }
      revision = next;
    }
    return user;
  }

  async function logout(signal: AbortSignal | undefined, validate: (response: Response) => Promise<unknown>) {
    const expected = revision;
    const login = loginFence();
    const generation = sessionGeneration();
    const current = () => generation === sessionGeneration() && revision === expected && !signal?.aborted;
    if (!current()) throw new LogoutFailure("cancelled");
    // Compatibility with the pre-revision HTTP contract.
    if (!expected) {
      await validate(await request("/api/auth/logout", { method: "POST", signal }));
      if (!current()) throw new LogoutFailure("superseded");
      return;
    }

    const revoke = () => duringRevocation(() => revokeSession(expected, signal, validate, current, login));
    // A second tab must not race a pending receipt with a second POST.
    // The lock is local to this login and released on every completion path.
    let locks: LockManager | undefined;
    try { if (typeof navigator !== "undefined") locks = navigator.locks; }
    catch { /* Storage permissions may also restrict the lock manager. */ }
    if (!locks) return revoke();
    let entered = false;
    try {
      return await locks.request("daily-brief:logout:" + expected, { ifAvailable: true }, lock => {
        entered = true;
        if (!lock || !current()) throw new LogoutFailure("superseded");
        return revoke();
      });
    } catch (error) {
      if (entered || !current()) throw error;
      // Lock acquisition itself was denied. Never retry an attempted POST.
      return revoke();
    }
  }

  async function revokeSession(expected: string, signal: AbortSignal | undefined,
    validate: (response: Response) => Promise<unknown>, current: () => boolean, login: string | null) {
    const started = now();
    const guarded = hasSessionRecovery();
    let failure: LogoutFailure | undefined;
    try {
      await bounded(8000, signal, async deadline => {
        const response = await request("/api/auth/logout", {
          method: "POST", headers: { [header]: expected }, signal: deadline
        });
        await validate(response);
      });
    } catch (error) {
      const name = error && typeof error === "object" && "name" in error ? error.name : "";
      const status = error && typeof error === "object" && "status" in error ? error.status : 0;
      failure = new LogoutFailure(name === "TimeoutError" ? "timeout"
        : name === "AbortError" ? "cancelled" : status ? "failed" : "network", error);
    }
    if (!current()) throw new LogoutFailure("superseded");

    // The server may already have revoked the session even after a network error.
    // A subsequent login (including the same user) must win over a late receipt.
    const notices = invalidationCount();
    let check: Response;
    try {
      check = await bounded(4000, signal, deadline => request("/api/auth/me", { method: "GET", cache: "no-store", signal: deadline }));
      await check.body?.cancel();
    } catch (error) {
      throw new LogoutFailure(current() ? "unknown" : "superseded", error);
    }
    if (!current()) throw new LogoutFailure("superseded");
    if (check.status === 401) {
      // Do not rotate the new editor's writer on the strength of an old
      // identity sample. Recovery rechecks after the revocation lock exits.
      if (login !== loginFence() || notices !== invalidationCount()) throw new LogoutFailure("replaced");
      if (failure) throw new LogoutFailure("expired", failure);
      // With asymmetric notification permissions, both the broadcast and
      // the login fence may be missing. Sample again after the first reply
      // arrived, before deleting drafts on behalf of a live product screen.
      if (guarded) {
        let final: Response;
        try {
          final = await bounded(4000, signal, deadline =>
            request("/api/auth/me", { method: "GET", cache: "no-store", signal: deadline }));
          await final.body?.cancel();
        } catch (cause) {
          throw new LogoutFailure(current() ? "unknown" : "superseded", cause);
        }
        const newLogin = await loggedInSince(started);
        if (!current()) throw new LogoutFailure("superseded");
        if (newLogin || login !== loginFence() || notices !== invalidationCount() || final.ok) throw new LogoutFailure("replaced");
        if (final.status !== 401) throw new LogoutFailure("unknown");
      }
      return;
    }
    const actual = check.headers.get(header);
    if (!check.ok || !actual) throw new LogoutFailure("unknown");
    if (actual !== expected) throw new LogoutFailure("replaced");
    throw failure ?? new LogoutFailure("failed");
  }
  return { identify, logout };
}
