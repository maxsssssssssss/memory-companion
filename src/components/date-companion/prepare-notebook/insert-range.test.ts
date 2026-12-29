import { describe, expect, it } from "vitest";
import { adjacentPosition, compactNotes, cutLine, isReadable, readingRange, restoredPosition, type Slip } from "./insert-range";

function slip(id: string, top: number, height = 105): Slip {
  return { id, top, start: top + 15, end: top + 46, bottom: top + height, textBottom: top + height - 20, line: 24 };
}
const rows = Array.from({ length: 12 }, (_, i) => slip(String(i), i * 120 + 20));

describe("preparation slip reading geometry", () => {
  it("uses the current selection count alone for the fourth paper", () => {
    expect([0, 1, 2, 3, 4, 5, 12, 24].map(compactNotes))
      .toEqual([false, false, false, false, true, true, true, true]);
  });
  it("counts the main sentence, not just paper or the second sentence", () => {
    expect(readingRange(rows, 0, 295)).toEqual({ first: 0, last: 1 });
    expect(readingRange(rows, 0, 306)).toEqual({ first: 0, last: 2 });
    expect(readingRange(rows, 49, 257)).toEqual({ first: 1, last: 2 });
    expect(readingRange(rows, 480, 480)).toEqual({ first: 4, last: 7 });
    expect(readingRange(rows, 960, 480)).toEqual({ first: 8, last: 11 });
  });
  it("does not mistake a fallback owner or a cut glyph for a readable receipt", () => {
    const row = slip("new", 400);
    expect(readingRange([row], 0, 420)).toEqual({ first: 0, last: 0 });
    expect(isReadable(row, 0, 420)).toBe(false);
    expect(isReadable(row, 0, 446)).toBe(true);
    expect(isReadable(row, 418, 500)).toBe(false);
  });
  it("needs a real full line on a tall note and softens only the intersected line", () => {
    const row = { ...slip("long", 0, 1200), lines: [{ top: 330, bottom: 350 }, { top: 362, bottom: 382 }] };
    expect(isReadable(row, 335, 39)).toBe(false);
    expect(isReadable(row, 335, 48)).toBe(true);
    expect(cutLine(row, 348)).toBe(row.lines[0]);
    expect(cutLine(row, 356)).toBeUndefined();
    expect(cutLine(row, 362)).toBeUndefined();
    expect(cutLine(row, 370)).toBe(row.lines[1]);
  });
  it("ignores empty lists and a hidden leaf", () => {
    expect(readingRange([], 0, 200)).toBeNull();
    expect(readingRange(rows, 345, 0)).toBeNull();
    expect(adjacentPosition([], 0, 400, 1)).toBe(0);
  });
  it("keeps the owner of tall body text and pages inside it, excluding the tool row", () => {
    const tall = [slip("a", 20, 1300), slip("b", 1340)];
    expect(readingRange(tall, 510, 500)).toEqual({ first: 0, last: 0 });
    expect(readingRange(tall, 1260, 500)).toEqual({ first: 0, last: 1 });
    expect(readingRange(tall, 1299, 500)).toEqual({ first: 1, last: 1 });
    expect(adjacentPosition(tall, 0, 500, 1)).toBe(476);
    expect(adjacentPosition(tall, 1320, 500, -1)).toBe(844);
  });
  it("steps from the first readable sentence and returns to the top", () => {
    expect(adjacentPosition(rows, 360, 480, 1)).toBe(480);
    expect(adjacentPosition(rows, 480, 480, -1)).toBe(360);
    expect(adjacentPosition(rows, 0, 480, -1)).toBe(0);
  });
  it("retains the same stable ID and offset across a reflow or an earlier deletion", () => {
    expect(restoredPosition(rows, rows.slice(1).map(r => slip(r.id, r.top - 120)), 486, 480)).toBe(366);
    expect(restoredPosition(rows, rows.map(r => slip(r.id, r.top + 43)), 486, 480)).toBe(529);
    expect(restoredPosition(rows, rows.filter(r => r.id !== "4"), 486, 480)).toBe(600);
    expect(restoredPosition(rows, [], 486, 480)).toBe(0);
  });
});
