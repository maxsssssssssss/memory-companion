export type Orb = { x: number; y: number; size: number };
export type GlassPose = Orb & { volume: number; icon: number };
const unit = (t: number) => Math.min(1, Math.max(0, t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function visibleOrb(box: DOMRect, width: number, height: number): Orb | null {
  if (!(box.width > 4 && Math.abs(box.width - box.height) < 1)
    || box.left < 0 || box.top < 0 || box.right > width || box.bottom > height) return null;
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: box.width };
}

// The slope at the start preserves the small lift. The centre leads the
// rim on the way in. On the way out the rim recedes before lateral travel.
function sweep(t: number, power: number, startSlope: number) {
  return 1 - (1 - t) ** power * (1 + (power - startSlope) * t);
}

export function glassPath(from: GlassPose, target: Orb, home: boolean, narrow: boolean, time: number): GlassPose {
  const t = unit(time);
  const travel = home ? sweep(t, 2.55, .38) : sweep(t, narrow ? 3.25 : 3.6, .65);
  const growth = home ? sweep(t, 3.15, 1.2) : sweep(t, 2.85, .4);
  const distance = Math.hypot(from.x - target.x, from.y - target.y);
  const bend = Math.min(distance * (narrow ? .20 : .105), from.size * 1.12, target.size * 1.12);
  const arch = 4 * travel * (1 - travel) * bend;
  const size = mix(from.size, target.size, growth);
  const direction = Math.sign((target.y - from.y) * (home ? -1 : 1));
  return {
    x: mix(from.x, target.x, travel) - (narrow ? arch * direction : 0),
    y: mix(from.y, target.y, travel) - arch * (narrow ? .35 : 1),
    size,
    volume: mix(from.volume, home ? 0 : 1, home ? travel : growth),
    icon: home ? from.icon * (1 - unit(t * 3.2)) ** 2 : mix(from.icon, 1, 1 - (1 - unit((t - .51) / .46)) ** 2)
  };
}
