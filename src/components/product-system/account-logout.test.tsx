import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createDateCompanionApi } from "@/lib/client/date-companion-api";
import { DateCompanionSessionController } from "@/lib/client/date-companion-session";
import { createDailyReflectionApi } from "@/lib/client/daily-reflection-api";
import { DailyReflectionSessionController } from "@/lib/client/daily-reflection-session";
import { PreparationRequestError } from "@/lib/client/date-companion-preparation-api";
import { createFormalNotebookAdapter } from "@/lib/client/date-companion-notebook";
import { clearFormalNotebookDraftsForAccount, FORMAL_NOTEBOOK_DRAFT_NAMESPACE } from "@/lib/client/date-companion-notebook-storage";
import { announceSessionChange, onSessionChange } from "@/lib/client/session-change";
import { ProductAccountMenu } from "./product-account-menu";

const key = FORMAL_NOTEBOOK_DRAFT_NAMESPACE + ":owner:one";
const other = FORMAL_NOTEBOOK_DRAFT_NAMESPACE + ":owner_two:one";
const reply = (data: unknown, status = 200, revision = "first") =>
  new Response(JSON.stringify(data), { status, headers: { "x-session-revision": revision } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem(key);
  localStorage.removeItem(other);
});

const faults = ["network", "503", "cancel", "timeout", "lost", "expired", "relogin", "switch", "offline"] as const;

for (const product of ["date", "daily"]) {
  it.each(faults)(product + " logout through the real menu, session and HTTP adapter: %s", async fault => {
    const post = vi.fn();
    vi.stubGlobal("BroadcastChannel", class { postMessage = post; close() {} });
    let identity = "first";
    const revisions: (string | null)[] = [];
    let posts = 0;
    const transport: typeof fetch = async (input, init) => {
      switch (String(input)) {
        case "/api/auth/me":
          if (identity === "offline") throw new TypeError("offline");
          if (!identity) return reply({ error: "unauthenticated" }, 401);
          return reply({ user: { id: identity === "switch" ? "other" : "owner", email: "user@example.test" } }, 200, identity);
        case "/api/date-companion/relationships": return reply({ relationships: [] });
        case "/api/daily-reflections": return reply({ reflections: [] });
        case "/api/auth/logout":
          posts++;
          revisions.push(new Headers(init?.headers).get("x-session-revision"));
          if (posts === 1) {
            if (fault === "503") return reply({ error: "busy" }, 503);
            if (fault === "cancel") throw new DOMException("cancel", "AbortError");
            if (fault === "timeout") throw new DOMException("timeout", "TimeoutError");
            if (fault === "expired" || fault === "lost") identity = "";
            if (fault === "expired") return reply({ error: "unauthenticated" }, 401);
            if (fault === "switch" || fault === "relogin") {
              identity = fault;
              return reply({ ok: true });
            }
            if (fault === "offline") identity = "offline";
            throw new TypeError("connection dropped");
          }
          identity = "";
          return reply({ ok: true });
        default: throw new Error("unexpected request");
      }
    };
    const session = product === "date"
      ? new DateCompanionSessionController({ api: createDateCompanionApi(transport) })
      : new DailyReflectionSessionController({ api: createDailyReflectionApi(transport) });
    try {
      await session.initialize();
      expect(session.getSnapshot().auth.status).toBe("authenticated");
      localStorage.setItem(key, "unsubmitted");
      localStorage.setItem(other, "preserve");
      render(<ProductAccountMenu accountId="owner" onLogout={session.logout} userLabel="demo" />);
      fireEvent.click(screen.getByRole("button", { name: /账号菜单/ }));
      const button = screen.getByRole("button", { name: "退出登录" });
      await act(async () => { fireEvent.click(button); fireEvent.click(button); });
      expect(posts).toBe(1);
      expect(revisions).toEqual(["first"]);
      expect(localStorage.getItem(key)).toBe("unsubmitted");
      expect(localStorage.getItem(other)).toBe("preserve");
      expect(post).not.toHaveBeenCalledWith("invalidate");
      if (["expired", "lost", "offline"].includes(fault)) {
        expect(post.mock.calls).toEqual([["recheck"]]);
      }
      if (["network", "503", "cancel", "timeout"].includes(fault)) {
        expect(session.getSnapshot().auth.status).toBe("authenticated");
        expect(screen.getByRole("alert")).toBeVisible();
        fireEvent.click(button);
        await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
        expect(session.getSnapshot().auth.status).toBe("anonymous");
        expect(localStorage.getItem(other)).toBe("preserve");
        expect(post.mock.calls.filter(([value]) => value === "invalidate")).toHaveLength(1);
        expect(posts).toBe(2);
      }
    } finally { session.dispose(); }
  });
}

it("does not consume the sender's own notification, but delivers it to peers", () => {
  const buses = new Set<Bus>();
  class Bus {
    constructor() { buses.add(this); }
    onmessage?: (event: { data: string }) => void;
    postMessage(data: string) { for (const bus of buses) if (bus !== this) bus.onmessage?.({ data }); }
    close() { buses.delete(this); }
  }
  vi.stubGlobal("BroadcastChannel", Bus);
  const receive = vi.fn();
  const unsubscribe = onSessionChange(receive);
  const peer = new Bus();
  peer.onmessage = vi.fn();
  try {
    announceSessionChange();
    expect(peer.onmessage).toHaveBeenCalledOnce();
    expect(receive).not.toHaveBeenCalled();
    peer.postMessage("invalidate");
    expect(receive).toHaveBeenCalledOnce();
  } finally { unsubscribe(); peer.close(); }
});

// Browsers without AbortSignal.timeout/any must still send the real request.
it("bounds a hung request, verifies identity once and releases the deadline", async () => {
  vi.useFakeTimers();
  const signal = new AbortController();
  const calls: string[] = [];
  try {
    vi.stubGlobal("AbortSignal", {});
    const api = createDailyReflectionApi(async (path, init) => {
      calls.push(String(path));
      if (path === "/api/auth/me") return reply({ user: { id: "owner", email: "user@example.test" } });
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    });
    await api.getCurrentUser();
    const outcome = api.logout(signal.signal).catch(error => error);
    await vi.advanceTimersByTimeAsync(8001);
    expect(await outcome).toMatchObject({ state: "timeout" });
    expect(calls).toEqual(["/api/auth/me", "/api/auth/logout", "/api/auth/me"]);
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("does not send a competing logout while another tab owns this session's revocation", async () => {
  let posts = 0;
  const api = createDateCompanionApi(async path => {
    if (path === "/api/auth/me") return reply({ user: { id: "owner", email: "user@example.test" } });
    posts++;
    return reply({ ok: true });
  });
  vi.stubGlobal("navigator", { locks: {
    request: async (_name: string, _opts: unknown, attempt: (lock: null) => Promise<void>) => attempt(null)
  } });
  await api.getCurrentUser();
  await expect(api.logout()).rejects.toMatchObject({ state: "superseded" });
  expect(posts).toBe(0);
});

it("blocks focused and late writers before another tab receives logout, including same-account re-entry", () => {
  const open = () => createFormalNotebookAdapter({
    accountId: "owner", relationshipId: "one", relationshipName: "demo", relationshipStatus: "established", storage: localStorage
  });
  const first = open();
  first.writeDraft(null, { input: "old" });
  const peer = open();
  expect(peer.readDraft(null).input).toBe("old");
  try {
    clearFormalNotebookDraftsForAccount("owner");
    peer.writeDraft(null, { input: "late" });
    expect(localStorage.getItem(key)).toBeNull();
    const fresh = open();
    try {
      fresh.writeDraft(null, { input: "new" });
      first.writeDraft(null, { input: "stale" });
      peer.logout();
      expect(localStorage.getItem(key)).toContain("new");
    } finally { fresh.dispose(); }
  } finally {
    first.dispose();
    peer.dispose();
    clearFormalNotebookDraftsForAccount("owner");
  }
});

it("persists new input when storage becomes writable during the same editing session", () => {
  const data = new Map<string, string>();
  let full = true;
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, value: string) {
      if (full) throw new DOMException("Quota", "QuotaExceededError");
      data.set(key, value);
    },
    removeItem: (key: string) => { data.delete(key); }
  };
  const open = () => createFormalNotebookAdapter({
    accountId: "owner", relationshipId: "one", relationshipName: "demo", relationshipStatus: "established", storage
  });
  const editor = open();
  editor.writeDraft(null, { input: "during quota" });
  full = false;
  editor.writeDraft(null, { input: "after recovery" });
  editor.dispose();
  const reopened = open();
  try { expect(reopened.readDraft(null).input).toBe("after recovery"); }
  finally { reopened.dispose(); }
});

it("finishes its own confirmed revocation when a competing tab asks for recheck without Web Locks", async () => {
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("BroadcastChannel", undefined);
  const changed = vi.fn();
  const off = onSessionChange(changed);
  const peer = () => window.dispatchEvent(new StorageEvent("storage", { key: "daily-brief:session-change", newValue: "recheck" }));
  let revoked = false;
  const api = createDateCompanionApi(async path => {
    if (path === "/api/auth/me") return revoked ? reply({}, 401) : reply({ user: { id: "owner", email: "user@example.test" } });
    revoked = true;
    peer();
    return reply({ ok: true });
  });
  try {
    await api.getCurrentUser();
    await expect(api.logout()).resolves.toBeUndefined();
    expect(changed).not.toHaveBeenCalled();
    peer();
    expect(changed).toHaveBeenCalledOnce();
  } finally { off(); }
});

it.each(["disposed", "rotated", "expired"])("limits a late notebook 401 to the live editor: %s", async mode => {
  const options = { accountId: "owner", relationshipId: "one", relationshipName: "demo", relationshipStatus: "established" as const, storage: localStorage };
  const onUnauthorized = vi.fn(() => clearFormalNotebookDraftsForAccount("owner"));
  let reject!: (error: Error) => void;
  const old = createFormalNotebookAdapter({ ...options, onUnauthorized, request: () => new Promise<never>((_, fail) => { reject = fail; }) });
  const read = old.openDiscussion("one");
  if (mode === "disposed") old.dispose();
  if (mode === "rotated") clearFormalNotebookDraftsForAccount("owner");
  const current = createFormalNotebookAdapter(options);
  try {
    current.writeDraft(null, { input: "fresh" });
    expect(localStorage.getItem(key)).toContain("fresh");
    reject(new PreparationRequestError("expired", 401, "unauthorized"));
    await expect(read).rejects.toMatchObject({ status: 401 });
    if (mode === "expired") {
      expect(onUnauthorized).toHaveBeenCalledOnce();
      expect(localStorage.getItem(key)).toBeNull();
    } else {
      expect(onUnauthorized).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).toContain("fresh");
    }
  } finally {
    current.dispose();
    old.dispose();
    clearFormalNotebookDraftsForAccount("owner");
  }
});

it("rejects a lagging renderer's exact old snapshot without deleting a newer or legacy draft", () => {
  const open = () => createFormalNotebookAdapter({
    accountId: "owner", relationshipId: "one", relationshipName: "demo", relationshipStatus: "established", storage: localStorage
  });
  const off = onSessionChange(() => {});
  const old = open();
  old.writeDraft(null, { input: "old" });
  const stale = localStorage.getItem(key)!;
  old.dispose();
  clearFormalNotebookDraftsForAccount("owner");
  const deliver = () => window.dispatchEvent(new StorageEvent("storage", { storageArea: localStorage, key, newValue: stale }));
  try {
    localStorage.setItem(key, stale);
    const reentry = open();
    try { expect(reentry.readDraft(null).input).toBeUndefined(); }
    finally { reentry.dispose(); }
    localStorage.setItem(key, stale);
    deliver();
    expect(localStorage.getItem(key)).toBeNull();
    const legacy = JSON.parse(stale);
    delete legacy.writer;
    localStorage.setItem(key, JSON.stringify(legacy));
    const fresh = open();
    try {
      expect(fresh.readDraft(null).input).toBe("old");
      fresh.writeDraft(null, { input: "new" });
      deliver();
      expect(localStorage.getItem(key)).toContain("new");
    } finally { fresh.dispose(); }
  } finally { off(); clearFormalNotebookDraftsForAccount("owner"); }
});

it("checks the shared login again when the controller resolves after a new editor has written", async () => {
  const login = "daily-brief:session-change:login";
  const onLogout = vi.fn(async () => {
    localStorage.setItem(login, "replacement");
    localStorage.setItem(key, "new text");
  });
  try {
    render(<ProductAccountMenu accountId="owner" onLogout={onLogout} userLabel="demo" />);
    fireEvent.click(screen.getByRole("button", { name: /账号菜单/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "退出登录" })); });
    expect(onLogout).toHaveBeenCalledOnce();
    expect(localStorage.getItem(key)).toBe("new text");
  } finally {
    localStorage.removeItem(login);
  }
});
