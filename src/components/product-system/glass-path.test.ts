import { describe, expect, it } from "vitest";

import { glassPath, visibleOrb, type GlassPose } from "./glass-path";

const drop: GlassPose = { x: 335, y: 266, size: 24, volume: 0, icon: 0 };
const record: GlassPose = { x: 195, y: 346, size: 113, volume: 1, icon: 1 };

describe("reflection shared glass geometry", () => {
  it("rejects clipped, hidden and stretched nodes", () => {
    for (const rect of [[-1, 10, 44, 44], [0, 0, 0, 0], [1, 1, 70, 54], [310, 200, 25, 25], [70, 410, 66, 66]]) {
      expect(visibleOrb(new DOMRect(...rect), 320, 460)).toBeNull();
    }
    expect(visibleOrb(new DOMRect(12.125, 27, 37.5, 37.5), 320, 460)).toEqual({x: 30.875, y: 45.75, size: 37.5});
  });

  it.each([false, true])("keeps the same centre and diameter at both handoffs, narrow=%s", narrow => {
    for (const home of [false, true]) {
      const [from, to] = home ? [record, drop] : [drop, record];
      expect(glassPath(from, to, home, narrow, 0)).toEqual(from);
      expect(glassPath(from, to, home, narrow, 1)).toEqual(to);
      let previous = from;
      for (let i = 1; i <= 90; i++) {
        const pose = glassPath(from, to, home, narrow, i / 90);
        expect((pose.size - previous.size) * (home ? -1 : 1)).toBeGreaterThanOrEqual(0);
        expect(pose.x + pose.size / 2).toBeLessThan(390);
        expect(pose.y - pose.size / 2).toBeGreaterThan(0);
        previous = pose;
      }
    }
  });

  it("reveals the symbol late and resumes a reversal at its actual pose", () => {
    const pose = glassPath(drop, record, false, true, .5);
    expect(pose.icon).toBe(0);
    expect(pose.size).toBeGreaterThan(70);
    expect(glassPath(pose, drop, true, true, 0)).toEqual(pose);
    expect(glassPath(record, drop, true, false, .33).icon).toBe(0);
  });
});
