import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = (name: string) => readFileSync(resolve(process.cwd(), "src/components/daily-reflection", name), "utf8");

describe("Daily Reflection responsive navigation", () => {
  it("keeps mobile navigation above the safe area and the recording control reachable", () => {
    const css = styles("reflection-reading-shell.module.css");
    expect(css).toMatch(/\.mobileNav\s*\{[^}]*position: fixed;[^}]*env\(safe-area-inset-bottom/u);
    expect(css).toMatch(/\.mobileNav > \.mobileCapture\s*\{[^}]*min-height: 44px/u);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("keeps AI review completion notices above mobile navigation", () => {
    const css = styles("daily-reflection.module.css");
    expect(css).toMatch(/\.aiReviewCompletionNotice\s*\{[^}]*bottom: calc\(var\(--dr-mobile-nav-height\) \+ env\(safe-area-inset-bottom\)/u);
  });
});
