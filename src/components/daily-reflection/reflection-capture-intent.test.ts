import { describe, expect, it } from "vitest";

import {
  armCaptureContextIntent,
  consumeCaptureContextIntent
} from "./reflection-capture-intent";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => void values.delete(key),
    setItem: (key: string, value: string) => void values.set(key, value)
  };
}

describe("reflection capture context intent", () => {
  it("keeps private context out of navigation and consumes the normalized prompt once", () => {
    const storage = memoryStorage();
    expect(armCaptureContextIntent("account-a", "  **一个想法**  ", storage, () => 1_000)).toBe(true);
    expect(consumeCaptureContextIntent("account-b", storage, () => 2_000)).toBeNull();
    expect(consumeCaptureContextIntent("account-a", storage, () => 2_000)).toBe("**一个想法**");
    expect(consumeCaptureContextIntent("account-a", storage, () => 2_001)).toBeNull();
  });

  it("fails closed for empty, expired, or malformed context", () => {
    const storage = memoryStorage();
    expect(armCaptureContextIntent("account-a", "   ", storage, () => 1_000)).toBe(false);
    expect(armCaptureContextIntent("account-a", "继续想", storage, () => 1_000)).toBe(true);
    expect(consumeCaptureContextIntent("account-a", storage, () => 301_001)).toBeNull();

    storage.setItem("daily-reflection:capture-context:v1:account-a", "{not-json");
    expect(consumeCaptureContextIntent("account-a", storage, () => 1_000)).toBeNull();
  });
});
