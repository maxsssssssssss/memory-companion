import { afterEach, describe, expect, it, vi } from "vitest";

import DailyReflectionQueryPage from "./page";

const navigation = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((path: string) => { throw new Error(`NEXT_REDIRECT:${path}`); })
}));

vi.mock("next/navigation", () => navigation);

const originalFlag = process.env.DAILY_REFLECTION_UPLOAD_ENABLED;

afterEach(() => {
  navigation.notFound.mockClear();
  if (originalFlag === undefined) delete process.env.DAILY_REFLECTION_UPLOAD_ENABLED;
  else process.env.DAILY_REFLECTION_UPLOAD_ENABLED = originalFlag;
});

describe("Daily Reflection Query page", () => {
  it("uses the existing Daily Reflection feature boundary", async () => {
    delete process.env.DAILY_REFLECTION_UPLOAD_ENABLED;
    await expect(DailyReflectionQueryPage({})).rejects.toThrow("NEXT_NOT_FOUND");

    process.env.DAILY_REFLECTION_UPLOAD_ENABLED = "true";
    const searchParams = Promise.resolve({ scope: "weekly", source: ["one", "two"] });
    await expect(DailyReflectionQueryPage({ searchParams })).rejects.toThrow("NEXT_REDIRECT:/reflection/ask?scope=weekly&source=one&source=two");
  });
});
