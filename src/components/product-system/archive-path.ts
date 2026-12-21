// Timings are fractions of the same reversible stroke. The short pull can
// finish without knowing anything about today's tasks or whether access succeeds.
export type Pull = { front: number; rear: number; contact: number };
export type Box = { x: number; y: number; width: number; height: number };
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const easeOut = (x: number) => 1 - (1 - x) ** 2.4;
function ease(start: number, end: number, x: number) {
  const u = clamp((x - start) / (end - start));
  return u * u * (3 - 2 * u);
}

export function pull(a: Pull, b: Pull, t: number): Pull {
  return { front: mix(a.front, b.front, t), rear: mix(a.rear, b.rear, t), contact: mix(a.contact, b.contact, t) };
}

// The moving edge never leaves the mouth while neighbouring type is visible.
// One side stays near the common strip, the other supplies most of the width.
export function sheetBox(start: Box, end: Box, lip: number, lift: number, t: number): Box {
  const rise = ease(.225, .68, t);
  const across = ease(.26, .74, t);
  const near = ease(.235, .61, t);
  const leftward = Math.abs(end.x - start.x) > Math.abs(end.x + end.width - start.x - start.width);
  const x = mix(start.x, end.x, leftward ? across : near);
  const right = mix(start.x + start.width, end.x + end.width, leftward ? near : across);
  const y = mix(start.y - lift, end.y, rise);
  // Only a few pixels of overlap are needed underneath the fixed front board.
  const bottom = mix(lip + .75, end.y + end.height, ease(.31, .74, t));
  return { x, y, width: right - x, height: Math.max(3, bottom - y) };
}

// The outgoing tab belongs to the mouth, never to the receiving paper.
// On the way back the empty folder is already visible on the first paint.
export function light(t: number, filing = 0) {
  const tone = ease(.32, .74, t);
  // The seam follows the inherited pose on re-entry. Both indices share
  // this point, so the old one is gone before the new one takes over.
  const seam = mix(.51, .925, filing);
  return {
    ink: 1 - ease(.02, .225, t),
    peers: 1 - ease(.045, .5, t),
    header: 1 - ease(.03, .39, t),
    folder: mix(1 - ease(.255, .60, t), 1 - .62 * ease(.4, .77, t), filing),
    tab: 1 - ease(mix(.285, .4, filing), seam, t),
    homeBrand: 1 - ease(.315, .745, t),
    brand: 1 - ease(.2, .51, t),
    // Reveal the backing board, not the hidden rear sheet or its lower seam.
    rim: .36 * filing * tone,
    backing: ease(.51, .75, t) * (1 - .4 * filing),
    tone,
    ground: 1 - ease(.17, .67, t),
    cover: ease(seam, seam + .24, t),
    receiving: ease(.74, .79, t),
    read: ease(.72, .93, t),
    side: ease(.82, 1, t),
    moving: 1 - ease(.75, .87, t)
  };
}
