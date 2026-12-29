import { projectRequest } from "@/components/work-review/work-project-read";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sessionFetch, acknowledgeLocalLogout, bindSessionRevision, duringRevocation, onSessionChange, pendingLogoutReceipt } from "./session-change";
import { createFormalNotebookAdapter } from "./date-companion-notebook";
import { PreparationRequestError } from "./date-companion-preparation-api";
import { createSessionLogout } from "./session-logout";

const key = "daily-brief:session-change";
const shielded = () => document.documentElement.hasAttribute("data-session-shield");
const peer = (notice = "invalidate") =>
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: notice }));
const result = (revision: string, status = 200) =>
  new Response("{}", { status, headers: { "X-Session-Revision": revision } });
const retire = vi.fn();
let dialog: HTMLDialogElement;
let off: () => void;
let broadcast: { onmessage?: (message: { data: string }) => void };
const request = vi.fn<typeof fetch>();
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("BroadcastChannel", class {
    onmessage?: (message: { data: string }) => void;
    constructor() { broadcast = this; }
    close() {}
  });
  vi.stubGlobal("fetch", request);
  request.mockResolvedValue(result("one"));
  dialog = document.createElement("dialog");
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  document.body.append(dialog);
  off = onSessionChange(retire, dialog);
  bindSessionRevision("one");
});

afterEach(() => {
  off();
  dialog.remove();
  expect(shielded()).toBe(false);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  request.mockReset();
  retire.mockClear();
});

it.each([401, 200])("retires one screen for both channels, including the same user's replacement (%i)", async status => {
  request.mockResolvedValue(result("two", status));
  peer();
  broadcast.onmessage?.({ data: "invalidate" });
  expect(shielded()).toBe(true);
  await settle();
  peer();
  expect(retire).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({
    credentials: "same-origin", cache: "no-store", method: "GET"
  }));
});

it("ignores unknown notices and preserves the screen on a late signal for a previous login", async () => {
  peer("other");
  expect(request).not.toHaveBeenCalled();
  peer();
  await settle();
  expect(retire).not.toHaveBeenCalled();
  expect(shielded()).toBe(false);
});

it("checks again if the server sampled the previous login before the event", async () => {
  request.mockResolvedValueOnce(result("one")).mockResolvedValueOnce(result("two"));
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("focus"));
  peer();
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  expect(retire).toHaveBeenCalledOnce();
});

it("covers a frozen page before resume and keeps a failed check recoverable", async () => {
  request.mockRejectedValueOnce(new TypeError("offline"));
  document.dispatchEvent(new Event("freeze"));
  expect(shielded()).toBe(true);
  document.dispatchEvent(new Event("resume"));
  await settle();
  expect(dialog.open).toBe(true);
  expect(shielded()).toBe(true);
  window.dispatchEvent(new Event("online"));
  await settle();
  expect(shielded()).toBe(false);
  expect(dialog.open).toBe(false);
  expect(retire).not.toHaveBeenCalled();
});

it("treats a missing header, network timeout and 503 as unconfirmed", async () => {
  request.mockResolvedValueOnce(new Response("{}"))
    .mockResolvedValueOnce(result("", 503))
    .mockImplementationOnce((_, opts) => new Promise((_, reject) => {
      opts?.signal?.addEventListener("abort", () => reject(new Error("deadline")));
    }));
  for (let i = 0; i < 3; i++) {
    peer("recheck");
    await vi.advanceTimersByTimeAsync(4001);
    expect(shielded()).toBe(true);
    expect(retire).not.toHaveBeenCalled();
  }
  const retry = document.createElement("button");
  dialog.append(retry);
  retry.click();
  await settle();
  expect(shielded()).toBe(false);
});

it("pauses fallback reads in the background and releases all timers and listeners", async () => {
  off();
  vi.stubGlobal("BroadcastChannel", undefined);
  off = onSessionChange(retire, dialog);
  bindSessionRevision("one");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(request).toHaveBeenCalledOnce();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(request).toHaveBeenCalledOnce();
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  off();
  peer();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(request).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("does not interrupt a local revocation when focus returns", async () => {
  await duringRevocation(async () => {
    expect(pendingLogoutReceipt()).toBe(true);
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    expect(request).not.toHaveBeenCalled();
    expect(shielded()).toBe(true);
  });
  await settle();
  expect(pendingLogoutReceipt()).toBe(false);
  expect(shielded()).toBe(false);
});

it("never adopts a replacement revision from a broken response body", async () => {
  // First bind a valid identity. A second response never finishes parsing.
  off();
  const transport = vi.fn().mockResolvedValueOnce(result("one")).mockResolvedValueOnce(result("two"));
  const client = createSessionLogout((path, init) => transport(path, init));
  await client.identify(undefined, r => r.json());
  await expect(client.identify(undefined, async () => { throw new Error("body"); })).rejects.toThrow("body");
  transport.mockResolvedValueOnce(result("one")).mockResolvedValueOnce(result("", 401));
  await client.logout(undefined, async () => {});
  expect(new Headers(transport.mock.calls[2][1].headers).get("x-session-revision")).toBe("one");
});

it.each(["local", "peer"])("preserves the durable draft if a discussion returns 401 during %s logout", async mode => {
  const editor = createFormalNotebookAdapter({
    accountId: "owner", relationshipId: "one", relationshipName: "sample", relationshipStatus: "established",
    storage: localStorage, request: async () => { throw new PreparationRequestError("expired", 401, "unauthorized"); }
  });
  const marker = key + ":pending";
  try {
    editor.writeDraft(null, { input: "unsubmitted" });
    const read = async () => {
      await expect(editor.openDiscussion("one")).rejects.toMatchObject({ status: 401 });
      expect(editor.getSnapshot().loggedOut).toBe(true);
      expect(localStorage.getItem(editor.storageKey)).toContain("unsubmitted");
    };
    if (mode === "local") await duringRevocation(read);
    else {
      localStorage.setItem(marker, String(Date.now() + 12_000) + ":peer");
      await read();
    }
  } finally {
    editor.dispose();
    localStorage.removeItem(marker);
    localStorage.removeItem(editor.storageKey);
  }
});

it("does not uncover a changed login with a pre-focus response", async () => {
  request.mockResolvedValueOnce(result("one")).mockResolvedValueOnce(result("two"));
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("focus"));
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  expect(retire).toHaveBeenCalledOnce();
});

it("rechecks a first identity sampled while the page was away", async () => {
  off();
  off = onSessionChange(retire, dialog);
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("focus"));
  request.mockResolvedValue(result("two"));
  bindSessionRevision("one");
  expect(shielded()).toBe(true);
  await settle();
  expect(retire).toHaveBeenCalledOnce();
});

it("retains the fallback when a failed logout overlapped its timer", async () => {
  await duringRevocation(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  await settle();
  expect(request).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(request).toHaveBeenCalledOnce();
});

it("refuses to bind a private screen without its revision", () => {
  off();
  off = onSessionChange(retire, dialog);
  expect(bindSessionRevision(null)).toBe(false);
});

it("immediately protects the sender while its logout redirect is pending", async () => {
  acknowledgeLocalLogout();
  expect(shielded()).toBe(true);
  expect(retire).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(4000);
  expect(retire).toHaveBeenCalledOnce();
});

it.each(["storage", "broadcast", "queued"])("rejects a logout 401 sampled before a new login (%s)", async mode => {
  const transport = vi.fn().mockResolvedValueOnce(result("one")).mockResolvedValueOnce(result("one"))
    .mockImplementationOnce(async () => {
      const stale = result("", 401);
      if (mode === "broadcast") broadcast.onmessage?.({ data: "invalidate" });
      else if (mode === "storage") peer();
      else localStorage.setItem(key + ":login", "new");
      return stale;
    });
  const api = createSessionLogout((path, init) => transport(path, init));
  try {
    await api.identify(undefined, r => r.json());
    await expect(api.logout(undefined, async () => {})).rejects.toMatchObject({ state: "replaced" });
    expect(transport).toHaveBeenCalledTimes(3);
  } finally {
    localStorage.removeItem(key + ":login");
  }
});

it("does not let a stale discussion overwrite or erase a draft before the login event is delivered", async () => {
  const onUnauthorized = vi.fn();
  const options = { accountId: "owner", relationshipId: "one", relationshipName: "sample",
    relationshipStatus: "established" as const, storage: localStorage };
  const old = createFormalNotebookAdapter({ ...options, onUnauthorized,
    request: async () => { throw new PreparationRequestError("expired", 401, "unauthorized"); } });
  localStorage.setItem(key + ":login", "new");
  const fresh = createFormalNotebookAdapter(options);
  try {
    fresh.writeDraft(null, { input: "new draft" });
    old.writeDraft(null, { input: "obsolete" });
    await expect(old.openDiscussion("one")).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(localStorage.getItem(old.storageKey)).toContain("new draft");
  } finally {
    old.dispose();
    fresh.dispose();
    localStorage.removeItem(old.storageKey);
    localStorage.removeItem(key + ":login");
  }
});

it("only binds requests to the same-origin business API and checks a stale writer immediately", async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(result("one"));
  const headers = { "content-type": "application/json" };
  await sessionFetch("/api/date-companion/preparations", { method: "POST", headers }, transport);
  const sent = new Headers(transport.mock.calls[0][1]?.headers);
  expect(sent.get("content-type")).toBe("application/json");
  expect(sent.get("x-session-revision")).toBe("one");
  expect(Object.keys(headers)).toEqual(["content-type"]);
  for (const url of ["/api/auth/me", "/api/auth/logout", "//example.test/api/example"]) {
    await sessionFetch(url, {}, transport);
    expect(new Headers(transport.mock.calls.at(-1)?.[1]?.headers).has("x-session-revision")).toBe(false);
  }
  transport.mockResolvedValue(result("", 401));
  request.mockResolvedValue(result("two"));
  await sessionFetch("/api/daily-reflections", { method: "POST" }, transport);
  await settle();
  expect(retire).toHaveBeenCalledOnce();
});

it("rechecks a successful revocation if a new login cannot signal via either channel", async () => {
  const transport = vi.fn().mockResolvedValueOnce(result("one")).mockResolvedValueOnce(result("one"))
    .mockResolvedValueOnce(result("", 401)).mockResolvedValueOnce(result("two"));
  const api = createSessionLogout((path, init) => transport(path, init));
  await api.identify(undefined, r => r.json());
  await expect(api.logout(undefined, async () => {})).rejects.toMatchObject({ state: "replaced" });
  expect(transport.mock.calls.map(call => call[0])).toEqual([
    "/api/auth/me", "/api/auth/logout", "/api/auth/me", "/api/auth/me"
  ]);
});

it("conditions office preparation writes on the displayed session", async () => {
  await projectRequest("/api/work-reviews/projects/sample/preparations", "POST", {});
  expect(new Headers(request.mock.calls[0][1]?.headers).get("x-session-revision")).toBe("one");
});

it("pauses playing private media on the first shield and never resumes it automatically", async () => {
  const audio = document.createElement("audio");
  Object.defineProperty(audio, "paused", { value: false });
  const pause = vi.spyOn(audio, "pause").mockImplementation(() => {});
  const play = vi.spyOn(audio, "play").mockResolvedValue(undefined);
  document.body.append(audio);
  try {
    peer();
    expect(shielded()).toBe(true);
    expect(pause).toHaveBeenCalledOnce();
    await settle();
    expect(shielded()).toBe(false);
    expect(play).not.toHaveBeenCalled();
  } finally { audio.remove(); }
});
