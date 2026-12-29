// The revision only identifies the screen that is already on display. A
// notification is a reason to check the HttpOnly session, never proof of one.
export function watchSession(
  retry: HTMLDialogElement, hasBroadcast: boolean, revoking: () => boolean, invalidate: () => void
) {
  const root = document.documentElement;
  const events = new AbortController();
  const { signal } = events;
  let revision: string | null = null;
  let pending: AbortController | undefined;
  let timer: number | undefined;
  let away = false, repeat = false, invalid = false, checkOnBind = false;
  let focus: HTMLElement | null = null;

  const hidden = () => document.visibilityState === "hidden";
  const shield = () => {
    if (root.hasAttribute("data-session-shield")) return;
    focus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.setAttribute("data-session-shield", "");
    // Hiding a surface does not silence an already playing private clip.
    for (const media of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
      if (!media.paused) media.pause();
    }
  };
  const reveal = (restore: boolean) => {
    if (retry.open) retry.close();
    root.removeAttribute("data-session-shield");
    if (restore && focus?.isConnected && document.activeElement === document.body) {
      focus.focus({ preventScroll: true });
    }
    focus = null;
  };
  const expire = () => {
    if (invalid) return;
    invalid = true;
    shield();
    window.clearTimeout(timer);
    pending?.abort();
    invalidate();
  };

  // A permanently visible window cannot infer whether the *sender* can
  // broadcast. Use a slow backstop, faster only on restricted receivers.
  function schedule() {
    window.clearTimeout(timer);
    if (invalid || signal.aborted || hidden() || !revision) return;
    timer = window.setTimeout(() => check(false), hasBroadcast ? 60_000 : 10_000);
  }

  async function check(protect: boolean, notice = false) {
    if (invalid || signal.aborted || !revision) return;
    if (protect) shield();
    if (hidden() && !notice) return;
    if (revoking()) return; // The bounded logout owns the authoritative read.
    if (pending) {
      // An event may arrive after the server sampled the old session.
      // Coalesce the burst but do not accept a stale positive result.
      if (protect) repeat = true;
      return;
    }
    window.clearTimeout(timer);
    const request = new AbortController();
    pending = request;
    const timeout = window.setTimeout(() => request.abort(), 4000);
    try {
      const response = await fetch("/api/auth/me", {
        method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal: request.signal
      });
      if (pending !== request || signal.aborted || revoking()) return;
      const actual = response.headers.get("X-Session-Revision");
      if (response.status === 401 || (response.ok && actual && actual !== revision)) {
        expire();
        return;
      }
      if (request.signal.aborted || !response.ok || !actual) throw new Error("Identity unavailable");
      if (!repeat && !hidden()) reveal(true);
    } catch {
      if (pending !== request || signal.aborted || invalid || revoking()) return;
      shield();
      if (!hidden() && !retry.open) retry.showModal();
    } finally {
      window.clearTimeout(timeout);
      if (pending === request) {
        pending = undefined;
        if (repeat) {
          repeat = false;
          void check(true);
        } else schedule();
      }
    }
  }

  function conceal() {
    away = true;
    window.clearTimeout(timer);
    pending?.abort();
    pending = undefined;
    repeat = false;
    if (revision) shield();
  }
  function resume() {
    if (hidden() || !away) return;
    away = false;
    if (!revision) checkOnBind = true;
    else void check(true);
  }
  const capture = { signal, capture: true };
  document.addEventListener("visibilitychange", () => hidden() ? conceal() : resume(), capture);
  document.addEventListener("freeze", conceal, capture);
  document.addEventListener("resume", resume, capture);
  window.addEventListener("pagehide", conceal, capture);
  window.addEventListener("pageshow", event => {
    if (event.persisted) { away = true; resume(); }
  }, capture);
  window.addEventListener("blur", () => { away = true; }, { signal });
  window.addEventListener("focus", resume, { signal });
  window.addEventListener("popstate", () => { if (away) resume(); else void check(false); }, capture);
  window.addEventListener("online", () => { if (retry.open) void check(true); }, { signal });
  retry.addEventListener("cancel", event => event.preventDefault(), { signal });
  retry.addEventListener("click", event => {
    if (event.target instanceof HTMLButtonElement) void check(true);
  }, { signal });

  return {
    get revision() { return revision; },
    bind(value: string | null) {
      if (!value) return false;
      if (revision && value !== revision) { expire(); return false; }
      revision = value;
      if (hidden()) conceal();
      else if (checkOnBind && revision) { checkOnBind = false; void check(true); }
      else schedule();
      return !invalid;
    },
    signedOut() {
      // The initiating shell already owns the redirect. Cover it synchronously
      // and retire it if the route never commits (e.g. an interrupted navigation).
      shield();
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
      timer = window.setTimeout(expire, 4000);
    },
    notice() {
      if (!revision) expire();
      else void check(true, true);
    },
    settled() {
      if (root.hasAttribute("data-session-shield")) void check(true, true);
      else schedule();
    },
    stop() {
      events.abort();
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
      reveal(false);
    }
  };
}
