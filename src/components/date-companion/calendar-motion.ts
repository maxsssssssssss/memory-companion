/** Front is the last (newest on first read) slot. Only two identities ever move. */
export function exchange(order: string[], slot: number) {
  const front = order.length - 1;
  if (slot < 0 || slot >= front) return order;
  const next = order.slice();
  [next[slot], next[front]] = [next[front], next[slot]];
  return next;
}

const ramp = (value: number, start: number, end: number) =>
  Math.max(0, Math.min(1, (value - start) / (end - start)));
const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, f: number) => a + f * (b - a);
const n = (num: number) => Math.round(num * 10000) / 10000;

// Intersection of a travelling fold with the four edges of the sheet. All
// coordinates use the same 1000 × 400 space, including the HTML ink clip.
export function paperGeometry(t: number, hover = 0, narrow = false) {
  const lift = ease(ramp(t, .065, .35));
  const sweep = ease(ramp(t, .185, .86));
  const slope = narrow ? .37 : .62;
  const end = 400 / slope;
  const reach = (narrow ? 197 : 134) + hover * 8 + lift * 85;
  const start = 1000 - mix(reach, 1000 + end, sweep);
  const ax = Math.max(0, start), ay = 400 + Math.min(0, start) * slope;
  const bx = Math.min(1000, start + end), by = Math.max(0, 400 - (1000 - start) * slope);
  const w = bx - ax, h = ay - by;
  const point = (x: number, y: number) => n(ax + w * x) + " " + n(ay - h * y);
  const a = point(0, 0), b = point(1, 1);
  const flex = ease(ramp(t, .135, .445));
  const arch = Math.sin(Math.PI * sweep);
  const bend = (rest: number, lifted: number) => mix(rest, lifted, flex);
  // Share both endpoints. At full lift the two cubic pairs have matching
  // tangents at their joins and taper towards the corners.
  const crown = .665 + .075 * arch;
  const edge = "C" + point(bend(.37,.24), bend(.015, .245)) + " " +
      point(bend(.26,.34), bend(.78,crown-.105)) + " " + point(.53, bend(.82,crown)) +
      " S" + point(bend(.94,.905), bend(.69,.82)) + " " + b;
  const seam = "M" + a + edge;
  const belly = .515 - (narrow ? .026 : .056) * arch;
  // The short tangent must open more slowly than the front one, or
  // the two surfaces cross by a fraction of a pixel near the lower tip.
  const tip = flex * (.035 + .115 * flex);
  const lower = "C" + point(bend(.95,.92),bend(.54,.71)) + " " +
    point(bend(.63,.72),bend(.15,belly+.13)) + " " + point(bend(.32,.53),bend(.035,belly)) +
    " C" + point(bend(.24,.34),bend(.035/3,belly-.13)) + " " +
    point(bend(2/15,.19),tip) + " " + a;
  const width = Math.min(1, 185 / Math.max(1, w));
  const reachLine = (k: number) => {
    const length = k * (1 - flex) * Math.min(1, by / Math.max(1, h * .6));
    return "M" + point(-.61 * length, 0) +
      "C" + point(bend(.01 - .12 * length, .27), .07 + .26 * flex) + " " +
      point(.21, bend(.99,.59)) + " " + point(.48, bend(1.08,.72)) +
      " S" + point(.92, bend(1.15,.93)) + " " + point(1, 1 + .6 * length);
  };
  const raised = lift * (1 - ease(ramp(t, .72, .86)));
  return {
    light: n(raised),
    spread: n((narrow ? 8 : 13) * arch + 2 * raised),
    ridgeLight: n(1 - ease(ramp(t, .17, .36))),
    face: "M0 0L0 " + n(ay) + "L" + a + edge + "L" + n(bx) + " 0Z",
    flap: seam + lower + "Z",
    fold: seam, ridge: reachLine(.82),
    shade: reachLine(1),
    cast: "M" + a + "C" + point(bend(.37,.19),bend(.015-.52*width,0) + tip) + " " +
      point(bend(.26,.34),bend(.78-.52*width,belly-.13)) + " " + point(.53,bend(.82-.52*width,belly)) +
      " S" + point(bend(.94,.92),bend(.69-.52*width,.71)) + " " + b,
    shadow: n(.22 + .07 * lift - .055 * arch - .15 * sweep)
  };
}

export const reducedQuery = "(prefers-reduced-motion: reduce)";
export function applyCurl(svg: SVGSVGElement, t: number, hover: number, narrow: boolean) {
  const shape = paperGeometry(t, hover, narrow);
  for (const name of ["flap","fold","ridge","shade","cast","face"] as const) {
    svg.querySelector("[data-curve=" + name + "]")?.setAttribute("d", shape[name]);
  }
  svg.style.setProperty("--cast", String(shape.shadow));
  svg.style.setProperty("--ridge-light", String(shape.ridgeLight));
  svg.style.setProperty("--raised", String(shape.light));
  svg.style.setProperty("--spread", String(shape.spread));
}

export type Flight = {
  slot: number;
  back: boolean;
  keyboard: boolean;
  startLift: number;
  startHover: number;
  goal: number;
};

/** One signed clock. The page, back, drop shadow, tab and ink are sampled
 * together. Retargeting changes only the destination, never the pose. */
export function runFlight(host: HTMLElement, flight: Flight, complete: () => void) {
  const media = window.matchMedia?.(reducedQuery);
  const compact = window.matchMedia?.("(max-width: 700px)");
  const tab = host.querySelectorAll<HTMLButtonElement>("[data-calendar-slot]")[flight.slot];
  const svg = host.querySelector<SVGSVGElement>("[data-moving-curl]")!;
  const face = host.querySelector<HTMLElement>("[data-peeling]")!;
  const under = host.querySelector<HTMLElement>("[data-beneath]")!;
  const base = under.querySelector<SVGSVGElement>(":scope > svg")!;
  const matchBase = () => applyCurl(base, 0, 0, !!compact?.matches);
  matchBase();
  compact?.addEventListener("change", matchBase);
  const front = host.querySelector<HTMLElement>("[data-home-history]")!;
  let cursor = 0, last = performance.now(), frame = 0, done = false;
  const sample = () => {
    const t = flight.back ? 1 - cursor : cursor;
    const started = ease(ramp(cursor, 0, .16));
    const pulling = started * (1 - ease(ramp(cursor, .16, .64)));
    const seated = ease(ramp(cursor, .65, 1));
    const height = (1 - started) * flight.startLift - (compact?.matches ? 4 : 7) * pulling;
    tab.style.transform = "translateY(" + n(height) + "px)";
    tab.style.setProperty("--pull", String(n(pulling)));
    // Both inscriptions share one paper edge. A cover runs the same
    // cut backwards, including when the reader changes direction mid-turn.
    const cut = ease(ramp(t, .365, .535));
    // Leave the thickness of a lip between the two lines. If their
    // baselines coincide, halves of different figures can form a third day.
    const travel = compact?.matches ? 6 : 9;
    tab.style.setProperty("--handoff", String(n(4 * cut * (1 - cut))));
    tab.style.setProperty("--cut", n(cut * 100) + "%");
    tab.style.setProperty("--sink", n(travel * ease(ramp(t, .22, .47))) + "px");
    tab.style.setProperty("--land", n(-travel * (1 - ease(ramp(t, .43, .73)))) + "px");
    applyCurl(svg, t, flight.startHover * (1 - started), !!compact?.matches);
    face.style.setProperty("--tint", String(n(ease(ramp(t, .32, .88)) * .48)));
    under.style.setProperty("--tint", String(n((1 - ease(ramp(t, .11, .82))) * .62)));
    under.style.setProperty("--unfold", String(n(ease(ramp(t, .54, .98)))));
    front.style.setProperty("--lift", String(n(pulling * .3 + started * (1 - seated) * .7)));
    host.dataset.phase = String(Math.round(cursor * 1000));
  };
  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    complete();
  };
  function advance(now: number) {
    const forward = (flight.goal !== -1) !== flight.back;
    const ms = compact?.matches ? (forward ? 364 : 308) : (forward ? 448 : 376);
    const distance = Math.max(0, now - last) / ms;
    last = Math.max(now, last);
    cursor = ramp(cursor + (flight.goal === -1 ? -distance : distance), 0, 1);
    sample();
    if (flight.goal === -1 ? cursor === 0 : cursor === 1) finish();
    else frame = requestAnimationFrame(advance);
  }
  function settle() { if (media?.matches || document.hidden) finish(); }
  sample();
  if (media?.matches || document.hidden) finish();
  else frame = requestAnimationFrame(advance);
  media?.addEventListener("change", settle);
  document.addEventListener("visibilitychange", settle);
  return () => {
    done = true;
    cancelAnimationFrame(frame);
    media?.removeEventListener("change", settle);
    compact?.removeEventListener("change", matchBase);
    under.style.removeProperty("--unfold");
    document.removeEventListener("visibilitychange", settle);
    for (const key of ["transform", "--cut", "--handoff", "--sink", "--land", "--pull"]) tab.style.removeProperty(key);
    front.style.removeProperty("--lift");
    face.style.removeProperty("--tint");
    under.style.removeProperty("--tint");
    delete host.dataset.phase;
  };
}
