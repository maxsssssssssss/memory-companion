/** Coordinates are in the left leaf's scroll space, independent of the spread. */
export type Slip = {
  id: string;
  top: number;
  start: number;
  end: number;
  textBottom: number;
  bottom: number;
  line: number;
  /** Actual ink lines in scroll space, measured on reflow only. */
  lines?: Array<{ top: number; bottom: number }>;
};

export const compactNotes = (count: number) => count >= 4;
const tolerance = 1;

// A paper can be present without a single complete, readable line.
export function isReadable(row: Slip, top: number, height: number) {
  const bottom = top + height;
  if (row.start >= top - tolerance && row.end <= bottom + tolerance) return true;
  if (row.bottom - row.top <= height) return false;
  if (row.lines?.length) {
    return row.lines.some(line => line.top >= top - tolerance && line.bottom <= bottom + tolerance);
  }
  return Math.min(row.textBottom, bottom) - Math.max(top, row.start) >= row.line - tolerance;
}

// Find the first intersecting paper. Only visible neighbours need inspection.
export function firstPaper(rows: Pick<Slip, "bottom">[], top: number) {
  let low = 0, high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].bottom <= top) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Only the clipped part of a glyph line softens. Adjacent complete lines
 * and padding between lines remain clear, including on a multi-page note. */
export function cutLine(row: Slip, edge: number) {
  return row.lines?.find(line => line.top < edge - tolerance && line.bottom > edge + tolerance);
}

export function readingRange(rows: Slip[], top: number, height: number) {
  if (!rows.length || height <= 0) return null;
  const low = firstPaper(rows, top);
  let first = -1, last = -1;
  const bottom = top + height;
  for (let i = low; i < rows.length && rows[i].top < bottom; i++) {
    const row = rows[i];
    if (isReadable(row, top, height)) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) {
    // Between two main sentences retain the owner of the text still being read.
    first = last = Math.min(low, rows.length - 1);
  }
  return { first, last };
}

export function adjacentPosition(rows: Slip[], top: number, height: number, step: -1 | 1) {
  const visible = readingRange(rows, top, height);
  if (!visible) return top;
  const inset = rows[0].top;
  const index = visible.first;
  const page = Math.max(1, height - Math.max(rows[index].line, inset));
  const anchor = rows[index].top - inset;
  if (step < 0) {
    const previous = anchor < top - tolerance ? anchor : (rows[index - 1]?.top ?? inset) - inset;
    return Math.max(0, previous, top - page);
  }
  return Math.min(top + page, (rows[index + 1]?.top ?? Infinity) - inset);
}

export function restoredPosition(oldRows: Slip[], rows: Slip[], previous: number, height: number) {
  const range = readingRange(oldRows, previous, height);
  if (!range || !rows.length || previous <= tolerance) return 0;
  const old = oldRows[range.first];
  const same = rows.find(row => row.id === old.id);
  if (same) return Math.max(0, same.start - (old.start - previous));
  const ids = new Map(rows.map(row => [row.id, row]));
  for (let i = 1; i < oldRows.length; i++) {
    const next = ids.get(oldRows[range.first + i]?.id) ?? ids.get(oldRows[range.first - i]?.id);
    if (next) return Math.max(0, next.top - rows[0].top);
  }
  return 0;
}
