import { mkdtemp, readdir, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JsonStore } from "@/lib/server/storage/json-store";
import {
  authenticateUser,
  createAuthenticatedSession,
  createUser,
  deleteSessionForRequest,
  getAuthenticatedUser,
  getUserDataRootDir,
  getUserScopedStore,
  SESSION_COOKIE_NAME,
  sessionCookieHeader
} from "./session";

describe("auth session", () => {
  let tempDir: string;
  let store: JsonStore;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "daily-brief-auth-"));
    store = new JsonStore(tempDir);
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("creates users with normalized unique email addresses", async () => {
    const user = await createUser({ email: " Alice@Example.COM ", password: "password-123", name: "Alice" }, store);

    expect(user.email).toBe("alice@example.com");
    expect(user.name).toBe("Alice");
    await expect(createUser({ email: "alice@example.com", password: "password-456" }, store)).rejects.toThrow("user_exists");
  });

  it("authenticates a user and rejects the wrong password", async () => {
    await createUser({ email: "alice@example.com", password: "password-123" }, store);

    await expect(authenticateUser({ email: "alice@example.com", password: "wrong" }, store)).rejects.toThrow("invalid_credentials");
    const user = await authenticateUser({ email: "alice@example.com", password: "password-123" }, store);

    expect(user.email).toBe("alice@example.com");
  });

  it("creates an http-only session cookie and resolves the current user", async () => {
    const user = await createUser({ email: "alice@example.com", password: "password-123" }, store);
    const session = await createAuthenticatedSession(user.id, store);
    const cookie = sessionCookieHeader(session.token);
    const request = new Request("http://localhost/api/auth/me", {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${session.token}`
      }
    });

    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    await expect(getAuthenticatedUser(request, store)).resolves.toEqual(expect.objectContaining({ id: user.id }));
  });

  it("matches a single login, even when another session belongs to the same account", async () => {
    const user = await createUser({ email: "owner@example.test", password: "test-only-123" }, store);
    async function login() {
      const session = await createAuthenticatedSession(user.id, store);
      const request = new Request("http://localhost/api/auth/me", {
        headers: { cookie: SESSION_COOKIE_NAME + "=" + session.token }
      });
      let revision = "";
      await getAuthenticatedUser(request, store, value => { revision = value; });
      expect(revision).toHaveLength(64);
      expect(revision).not.toContain(session.id);
      return { request, revision };
    }
    const first = await login(), second = await login();
    const business = new Request("http://localhost/api/date-companion/preparations", {
      method: "POST", headers: second.request.headers
    });
    business.headers.set("X-Session-Revision", first.revision);
    expect(await getAuthenticatedUser(business, store)).toBeNull();
    business.headers.set("X-Session-Revision", second.revision);
    expect(await getAuthenticatedUser(business, store)).toEqual(user);
    expect(await deleteSessionForRequest(second.request, store, first.revision)).toBe("replaced");
    expect(await deleteSessionForRequest(first.request, store, first.revision)).toBe("revoked");
    expect(await deleteSessionForRequest(first.request, store, first.revision)).toBe("expired");
    expect(await getAuthenticatedUser(first.request, store)).toBeNull();
    expect(await getAuthenticatedUser(second.request, store)).toEqual(user);
    const race = await login();
    const results = await Promise.all(Array.from({ length: 4 }, () =>
      deleteSessionForRequest(race.request, store, race.revision)));
    expect(results.sort()).toEqual(["expired", "expired", "expired", "revoked"]);
    expect(await getAuthenticatedUser(second.request, store)).toEqual(user);
  });

  it("grants one revocation across independent stores and leaves no session artifacts", async () => {
    const stores = Array.from({ length: 12 }, () => new JsonStore(tempDir));
    for (let round = 0; round < 16; round++) {
      const session = await createAuthenticatedSession("owner", store);
      const results = await Promise.all(stores.map(peer => peer.deleteIfPresent("sessions", session.id)));
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await store.read("sessions", session.id)).toBeNull();
    }
    expect(await readdir(join(tempDir, "sessions"))).toEqual([]);
  });

  it("uses a separate data root and store for each user", async () => {
    const alice = await createUser({ email: "alice@example.com", password: "password-123" }, store);
    const bob = await createUser({ email: "bob@example.com", password: "password-123" }, store);
    const aliceStore = getUserScopedStore(alice.id, tempDir);
    const bobStore = getUserScopedStore(bob.id, tempDir);

    await aliceStore.write("uploads", "same_upload_id", { title: "alice upload" });
    await bobStore.write("uploads", "same_upload_id", { title: "bob upload" });

    await expect(aliceStore.read<{ title: string }>("uploads", "same_upload_id")).resolves.toEqual({ title: "alice upload" });
    await expect(bobStore.read<{ title: string }>("uploads", "same_upload_id")).resolves.toEqual({ title: "bob upload" });
    expect(getUserDataRootDir(alice.id, tempDir)).not.toBe(getUserDataRootDir(bob.id, tempDir));
  });
});
