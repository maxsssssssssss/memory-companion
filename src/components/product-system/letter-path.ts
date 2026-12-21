export type LetterPose = {
  lift: number;
  press: number;
  quiet: number;
  turn: number;
};

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ramp = (a: number, b: number, t: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const out = (t: number) => 1 - (1 - t) ** 2.25;
const smooth = (t: number) => t * t * (3 - 2 * t);
const fade = (a: number, b: number, t: number) => smooth(ramp(a, b, t));

export const restingLetter: LetterPose = { lift: 0, press: 0, quiet: 0, turn: 0 };

// The route can wait here indefinitely without losing its label or unfolding.
export function touchLetter(from: LetterPose, t: number): LetterPose {
  // On a second click during close, leave the flap where it is while
  // the router commits. Only a prolonged wait should ease it back to rest.
  const relax = fade(.35, 1, t);
  return {
    lift: mix(from.lift, 22, from.lift > 22 ? relax : out(t)),
    press: mix(from.press, 1, fade(0, .42, t)),
    quiet: mix(from.quiet, .42, from.quiet > .42 ? relax : out(t)),
    turn: from.turn * (1 - relax)
  };
}

export function openLetter(from: LetterPose, t: number, narrow: boolean): LetterPose {
  const unfold = ramp(0, .72, t);
  const tension = unfold * (.45 + .55 * unfold);
  return {
    lift: mix(from.lift, narrow ? 43 : 55, out(tension)),
    press: mix(from.press, 1 - from.turn, fade(0, .16, t)) * (1 - fade(.18, .53, t)),
    quiet: mix(from.quiet, 1, fade(0, .53, t)),
    turn: mix(from.turn, 1, t)
  };
}

export function closeLetter(from: LetterPose, t: number, hover: number | null): LetterPose {
  // Let the bright flattened part regain its curvature before the last
  // centimetres settle. Cancellation has no page or ink transition at all.
  const settle = from.turn ? 1 - (1 - t) ** 1.55 * (1 + .8 * t) : out(t);
  return {
    lift: mix(from.lift, hover === null ? 0 : 12 + hover, settle),
    press: from.press * (1 - out(ramp(0, .58, t))),
    quiet: from.quiet * (1 - fade(0, .84, t)),
    turn: from.turn * (1 - out(t))
  };
}

export function letterLight({ lift, press, turn }: LetterPose) {
  const flat = fade(.21, .74, turn);
  // Keep the original curvature and tape timing. The crease loses contrast
  // later, while the journal edge comes into view. Reading the same curve
  // backwards brings it back immediately, including mid-turn reversals.
  const wash = fade(.52, .82, turn);
  const rise = ramp(14, 55, lift);
  return {
    flat,
    wash,
    shade: (.51 + .15 * rise - .08 * press) * (1 - .95 * wash),
    rim: .224 * (1 - wash),
    reach: (1 + rise * .86) * (1 - flat * .77),
    card: 1 - fade(.39, .77, turn),
    ink: 1 - fade(.11, .40, turn),
    ground: 1 - fade(.12, .67, turn),
    leaf: fade(.26, .67, turn),
    reading: fade(.56, .98, turn)
  };
}
