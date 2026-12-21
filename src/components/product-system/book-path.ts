// The same position describes both faces, the fore edge, the light and the
// cast shadow. A partial turn can run either way without remounting a spring.
export const hoverAngle = 5.25;
export const peek = .16;
export const openSpread = .63;
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (t: number) => Math.max(0, Math.min(1, t));
export function smooth(a: number, b: number, t: number) {
  const u = clamp((t - a) / (b - a));
  return u * u * (3 - 2 * u);
}

export type Pose = { angle: number; scale: number; shine: number };
export const closed: Pose = { angle: 0, scale: 1, shine: 0 };
export const lifted: Pose = { angle: hoverAngle, scale: .966, shine: 1 };
export function between(from: Pose, to: Pose, u: number): Pose {
  return { angle: mix(from.angle, to.angle, u), scale: mix(from.scale, to.scale, u),
    shine: mix(from.shine, to.shine, u) };
}

// Only the small, legible arc is available before the authorized shelf mounts.
export const waiting: Pose = { angle: 17, scale: .966, shine: 1 };
export function opening(t: number): Pose {
  const u = clamp((t - peek) / .56);
  // Cubic Hermite. Carry some of the lift velocity through the join and
  // decelerate into the spread, with no overshoot at either end.
  const a = 17 + 125 * u * (u * (3 - 2 * u) + .52 * (1 - u) ** 2);
  return { angle: a, scale: mix(.966, 1, smooth(32, 93, a)), shine: 1 - smooth(19, 70, a) };
}

export function bindingLight(t: number, angle: number) {
  const radians = angle * Math.PI / 180;
  const turn = smooth(9, 65, angle);
  const reach = smooth(.36, .84, t);
  return {
    depth: mix(1400, 2190, turn),
    paper: smooth(5.25, 19, angle),
    edge: smooth(7, 28, angle),
    crease: smooth(6, 58, angle),
    sheen: Math.sin(radians) * (1 - smooth(65, 90, angle)),
    shadow: (.26 + .16 * turn) * (1 - smooth(41, 108, angle)),
    shadeWidth: Math.max(.04, Math.cos(radians) + .18 * Math.sin(radians)),
    print: 1 - smooth(44, 76, angle),
    peers: 1 - smooth(peek, .416, t),
    heading: 1 - smooth(peek, .44, t),
    ground: 1 - smooth(.2, .63, t),
    volume: 1 - smooth(.54, .788, t),
    reach,
    wash: smooth(.32, .56, t) * (1 - smooth(.62, .86, t)),
    title: smooth(.49, .83, t),
    shelf: smooth(.703, .963, t),
    rest: smooth(.774, 1, t)
  };
}
