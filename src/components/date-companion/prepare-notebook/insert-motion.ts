import { cubicBezier } from "motion";

type Face = {
  node: HTMLElement;
  rect: DOMRect;
  ink?: DOMRect;
  tools?: DOMRect;
  fold?: DOMRect;
  type?: { title: string; sub: string };
};

function face(node: HTMLElement, rect: DOMRect): Face {
  const heading = node.querySelector("h3");
  const sub = node.querySelector(".prep-note-text p");
  const single = (el: Element) => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1;
  return {
    node, rect,
    type: heading && sub && single(heading) && single(sub)
      ? { title: getComputedStyle(heading).fontSize, sub: getComputedStyle(sub).fontSize } : undefined,
    ink: node.querySelector(".prep-note-content")?.getBoundingClientRect(),
    tools: node.querySelector(".prep-note-actions")?.getBoundingClientRect(),
    fold: node.querySelector(".prep-slip i")?.getBoundingClientRect(),
  };
}

// Retain only the geometry of papers in the reader's field of view, never ink.
export function measureInserts(area: HTMLElement, source: HTMLElement | null) {
  const port = area.getBoundingClientRect();
  const sheets = new Map<string, Face>();
  if (port.height) {
    for (const node of area.querySelectorAll<HTMLElement>("article.prep-note")) {
      const box = node.getBoundingClientRect();
      if (box.top >= port.bottom) break;
      if (box.bottom > port.top && box.height) sheets.set(node.id, face(node, box));
    }
  }
  return { sheets, port, top: area.scrollTop, source: source && face(source, source.getBoundingClientRect()) };
}

type Spread = ReturnType<typeof measureInserts>;
const gather = "cubic-bezier(.28,.04,.20,1)";
const smooth = "cubic-bezier(.22,.68,.26,1)";
const advance = cubicBezier(.50, .04, .45, 1);
const open = cubicBezier(.22, .68, .26, 1);
const unit = (x: number) => Math.min(1, Math.max(0, x));
const move = (x: number, y: number) => `translate(${x}px,${y}px)`;
type Play = (node: HTMLElement, frames: Keyframe[], duration: number, easing?: string, pseudoElement?: string) => void;

function shift(play: Play, node: HTMLElement | null, start?: DOMRect, end?: DOMRect, duration = 220) {
  if (!node || !start || !end) return;
  const x = start.left - end.left, y = start.top - end.top;
  if (Math.max(Math.abs(x), Math.abs(y)) > .1)
    play(node, [{ transform: move(x, y) }, { transform: "none" }], duration, gather);
}

// The shell follows both edges. Ink and tools only translate. Folding paper
// and tape are attached to the moving shell rather than the final text grid.
function settle(play: Play, before: Face, after: Face, duration: number) {
  const { rect: a } = before;
  const { rect: b, node } = after;
  const shell = node.querySelector<HTMLElement>(".prep-slip");
  if (!shell || !b.width || !b.height) return;
  if (Math.max(Math.abs(a.top - b.top), Math.abs(a.left - b.left),
    Math.abs(a.bottom - b.bottom), Math.abs(a.right - b.right)) < .1) return;
  const scale = `scale(${a.width / b.width},${a.height / b.height})`;
  play(shell, [
    { transform: move(a.x - b.x, a.y - b.y) + " " + scale, transformOrigin: "0 0" },
    { transform: "none", transformOrigin: "0 0" },
  ], duration, gather);
  const content = node.querySelector<HTMLElement>(".prep-note-content");
  if (content && before.ink && after.ink && before.type && after.type && before.type.title !== after.type.title) {
    // Only short, single-line pairs interpolate type. Fix the outer box at its
    // laid-out height so the font change cannot reflow the neighbouring papers.
    const fixed = { height: after.ink.height + "px", overflow: "visible" };
    play(content, [
      { ...fixed, transform: move(before.ink.x - after.ink.x, before.ink.y - after.ink.y) },
      { ...fixed, transform: "none" },
    ], duration, gather);
    for (const [selector, key] of [["h3", "title"], ["p", "sub"]] as const) {
      const line = content.querySelector<HTMLElement>(selector);
      if (line) play(line, [before.type, after.type].map(size => ({
        fontSize: size[key], whiteSpace: "nowrap",
      })), duration, gather);
    }
  } else shift(play, content, before.ink, after.ink, duration);
  shift(play, node.querySelector(".prep-note-actions"), before.tools, after.tools, duration);

  if (node.dataset.slip === "1" && before.fold && after.fold && before.fold.width !== after.fold.width) {
    const corner = shell.querySelector("i");
    if (corner) {
      const widths = [before.fold.width * b.width / a.width, after.fold.width];
      play(corner, widths.map(w => ({ width: w + "px" })), duration, gather);
      play(shell, widths.map(w => ({
        clipPath: `polygon(0 0,100% 0,100% calc(100% - ${w*.73}px),calc(100% - ${w*.03}px) calc(100% - ${w*.58}px),calc(100% - ${w*.12}px) calc(100% - ${w*.47}px),calc(100% - ${w*.61}px) calc(100% - ${w*.12}px),calc(100% - ${w*.78}px) calc(100% - ${w*.052}px),calc(100% - ${w}px) 100%,0 100%)`,
      })), duration, gather, "::before");
    }
  }
  if (node.dataset.slip === "2" && Math.abs(a.height - b.height) > 4) {
    const compact = node.closest(".prep-left")?.getAttribute("data-compact") === "true";
    play(shell, [{ opacity: compact ? 1 : 0 }, { opacity: compact ? 0 : 1 }], duration, gather, "::after");
  }
}

// All tracks share document.timeline. Compute the curved back and the crease
// together, once, before paint. No per-frame layout reads or React updates.
function sample(ms: number, contact: number, draw: (ms: number) => Keyframe): Keyframe[] {
  const frames: Keyframe[] = [];
  // The two tracks have different lengths. Pin contact and the turn to
  // identical times so their leading edges meet even between display frames.
  const run = (start: number, end: number, step: number) => {
    const count = Math.ceil((end - start) / step);
    for (let i = 0; i < count; i++) {
      const time = start + (end - start) * i / count;
      frames.push({ ...draw(time), offset: time / ms });
    }
  };
  if (contact) {
    run(0, contact, 10);
    run(contact, contact + foldTime, 5);
    run(contact + foldTime, ms, 10);
  } else run(0, ms, 10);
  frames.push({ ...draw(ms), offset: 1 });
  return frames;
}

// Both sides of the spine share this contact patch, in the new sheet's
// top-right corner. Keep the folded surface there until the face takes over.
const foldTime = 60;
const overlap = 30;
const turn = (ms: number) => {
  const t = unit(ms / foldTime);
  return t * t * (3 - 2 * t);
};

// The fold becomes the left edge of the face. Match the first few pixels
// of travel, then let the face continue as the small back rolls under.
function sheetEdge(w: number, ms: number, contact: number, duration: number) {
  const elapsed = ms - contact;
  const progress = unit(elapsed / (duration - contact - 38));
  const pickup = contact ? 1 - .72 * (1 - unit(elapsed / 100)) ** 1.25 : 1;
  const p = open(progress * pickup);
  return { p, x: (1 - p) * (w - (contact ? overlap : 0)) - 18 * p, elapsed };
}

function crossing(play: Play, bridge: HTMLElement, source: DOMRect, slot: DOMRect, contact: number, shrink: number, duration: number) {
  const gap = source.left - slot.right;
  const start = source.bottom - 13;
  const rise = slot.top + 2 - start;
  const length = contact + foldTime;
  // Bound the paint area to the gutter and the first bend of the new note.
  const inset = overlap + 108;
  const pad = Math.max(0, -rise, -shrink) + 16;
  bridge.style.cssText = `left:${slot.right - inset}px;top:${start - pad}px;width:${gap + inset + 6}px;height:${pad + Math.max(0, rise, shrink) + 54}px`;
  const back = bridge.firstElementChild as HTMLElement;
  play(back, sample(length, contact, time => {
    const p = advance(unit(time / contact));
    const elapsed = time - contact, flat = turn((elapsed - 8) * 60 / 52);
    // The free corner opens before the narrow root releases. As the root
    // turns inside the new face its shadow and its last visible edge converge.
    // Keep the narrow root attached while the new face first unfolds.
    const roll = turn((elapsed - 10) * 2.2);
    const edge = sheetEdge(slot.width, time, contact, duration);
    const base = pad + shrink * (1 - open(unit(time / 148)));
    const y = base + (pad + rise - base) * p - Math.sin(p * Math.PI) * 6;
    // Approach the corner through the gutter when the source is higher
    // than the destination. Do not pass over the preceding note's print.
    const clear = unit((y - pad - rise + 13) / 12);
    const lead = inset + (edge.x - slot.width) * p ** 4 * clear + gap * (1 - p);
    const x = Math.max(6, lead);
    const right = inset + (gap + 4) * (1 - roll) - 18 * roll;
    const root = base + (pad + rise - base) * turn((elapsed - 7) * 1.8);
    const span = right - x;
    const h = (6 + 37 * (1 - (1 - p) ** 2)) * (1 - flat * .9);
    const curl = Math.min(span * .48, h * .69);
    const lip = 4 + 10 * open(unit(time / 80)) * (1 - roll) + 24 * Math.sin(turn(elapsed * 1.45) * Math.PI);
    const d = `M${right} ${root}` +
      ` C${right-span*.41} ${root+3} ${x+span*.60} ${y-h*.27} ${x+curl*.56} ${y}` +
      ` C${x-curl*.18} ${y+h*.11} ${x+curl*.66} ${y+h*.51} ${x} ${y+h*.89}` +
      ` Q${x-curl*.15} ${y+h*1.04} ${x+curl*.37} ${y+h}` +
      ` C${x+span*.83} ${y+h*.94} ${right-span*.55} ${root+lip*1.34} ${right-lip*.46} ${root+lip}` +
      ` Q${right+lip*.16} ${root+lip*.87} ${right} ${root} Z`;
    return { clipPath: `path("${d}")`,
      // Carry the last folded edge with the face, even beyond the gutter.
      transform: move(lead - x, 0),
      backgroundPosition: `${x-15-7*roll}px ${y-10}px, ${right-45}px ${root-24}px, 0 ${y-72}px`,
      opacity: unit(time / 20) * (1 - flat) ** 1.6 };
  }), length);
  play(bridge, [
    { filter: "drop-shadow(0 1px 1px #78442b30)" },
    { filter: "drop-shadow(-1px 4px 3px #78442b40)", offset: .62 * contact / length },
    { filter: "drop-shadow(0 1.5px 1.5px #78442b36)", offset: contact / length },
    { filter: "drop-shadow(0 0 0 #78442b00)" },
  ], length);
}

function unroll(play: Play, node: HTMLElement, slot: DOMRect, lip: HTMLElement, contact: number, duration: number) {
  const w = slot.width, h = slot.height;
  const edgeAt = (ms: number) => sheetEdge(w, ms, contact, duration);
  play(node, sample(duration, contact, time => {
    const { p, x, elapsed } = edgeAt(time);
    const folded = contact ? 1 - turn((elapsed - 16) * 1.4) : 0;
    const start = contact ? 36 : 0;
    const bottom = start + (h + 20 - start) * open(unit(elapsed / (contact ? 82 : 64)));
    const bend = Math.sin(p * Math.PI) * (contact ? 18 : 9);
    // Cut the corner under the turning back. Its native radius is visible
    // only as the upper edge settles; the text always has its real dimensions.
    const right = w + 22 - 26 * folded;
    const top = Math.min(bottom, -24 + 26 * folded);
    const shoulder = Math.min(bottom, top + 26 * folded);
    const arc = Math.min(bottom * .3, (w - x) * .35) * folded;
    const clipPath = contact
      ? `polygon(${x+bend}px ${top}px,${right-21*folded}px ${top}px,${right}px ${shoulder}px,` +
        `${right}px ${bottom-arc}px,${right-arc*.32}px ${bottom-arc*.26}px,${right-arc}px ${bottom}px,` +
        `${x+bend}px ${bottom-arc*.2}px,${x+bend*.22}px ${bottom*.75}px,${x}px ${bottom*.52}px,${x+bend*.31}px ${bottom*.2}px)`
      : `polygon(${x+bend}px -24px,${w+22}px -24px,${w+22}px ${bottom}px,${x+bend}px ${bottom}px,${x}px ${bottom*.63}px,${x+1}px ${bottom*.22}px)`;
    return { clipPath,
      // Keep the compositor's ink track behind the same paint as the cut.
      // A late main-thread frame must never slice the first character.
      "--paper-ink": x + bend < 16 ? "visible" : "hidden",
      opacity: unit(elapsed / (contact ? 6 : 12)) };
  }), duration);
  play(lip, sample(duration, contact, time => {
    const { p, x, elapsed } = edgeAt(time);
    return { transform: move(x, 0) + ` scaleX(${1-p*.75})`, opacity: unit(elapsed / 18) * (1-p*p) };
  }), duration);
  // The entire line block gets ink at once, only after the leading edge
  // clears its left margin. No scale or per-character wipe on either line.
  const ink = node.querySelector<HTMLElement>(".prep-note-content");
  const tools = node.querySelector<HTMLElement>(".prep-note-actions");
  const show = Math.max(.65, (contact + (duration - contact - 38) * .72) / duration);
  for (const part of [ink, tools]) if (part) play(part, [
    { opacity: 0, transform: move(0, 2), offset: 0 },
    { opacity: 0, transform: move(0, 2), offset: show, easing: "cubic-bezier(.2,.65,.3,1)" },
    { opacity: 1, transform: "none", offset: .96 },
    { opacity: 1, transform: "none" },
  ], duration);
  if (tools) play(tools, [{visibility:"hidden"},{visibility:"hidden"}], duration * (show + .05));
}


// The leading edge can leave the gutter only once the last moving paper,
// its real content and the narrow contact shadow have cleared the landing.
export function landingTime(bottom: number, oldBottom: number, top: number) {
  if (bottom + 8 > top) return null;
  if (oldBottom <= bottom) return 114;
  const collect = cubicBezier(.28, .04, .20, 1);
  let ms = 0;
  while (ms < 220 && bottom + (oldBottom - bottom) * (1 - collect(ms / 220)) + 10 > top) ms += 4;
  return Math.min(220, Math.max(202, ms + 14));
}

export function moveInserts(before: Spread, area: HTMLElement, chat: HTMLElement,
  source: HTMLElement | null, itemId: string, removing: boolean, done: () => void) {
  const animations: Animation[] = [];
  const extras: HTMLElement[] = [];
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    animations.forEach(a => a.cancel());
    extras.forEach(node => node.remove());
    if (source) delete source.dataset.handoff;
    done();
  };
  const play: Play = (node, frames, duration, easing = "linear", pseudoElement) => {
    animations.push(node.animate(frames, { duration, easing, fill: "backwards", pseudoElement }));
  };
  const paper = (parent: HTMLElement, name: string) => {
    const element = document.createElement("span");
    element.className = name;
    element.setAttribute("aria-hidden", "true");
    extras.push(element);
    parent.append(element);
    return element;
  };

  try {
    const after = measureInserts(area, source);
    const selected = document.getElementById("note-" + itemId);
    const slot = selected && area.contains(selected) ? selected.getBoundingClientRect() : null;
    const from = after.source?.rect;
    const port = chat.getBoundingClientRect();
    const wide = innerWidth > 980;
    const visible = slot && wide && slot.width >= 160 && slot.top >= Math.max(0, after.port.top) - 1
      && slot.bottom <= Math.min(innerHeight, after.port.bottom) + 1
      && slot.left >= Math.max(0, after.port.left) - 1 && slot.right <= Math.min(innerWidth, after.port.right) + 1;
    const easingSource = !!(wide && from && before.source && Math.abs(from.top - before.source.rect.top) <= 1);
    const shrink = easingSource && before.source && from ? before.source.rect.height - from.height : 0;
    const nearby = visible && from && Math.abs(shrink) < 68 && from.top >= port.top - 1 && from.bottom <= Math.min(port.bottom, innerHeight) + 1
      && from.left - slot.right > 10 && from.left - slot.right < 128 && Math.abs(from.bottom - slot.top) < 126;
    const matching: [Face, Face][] = [];
    let bottom = 0, oldBottom = 0;
    let safe = Math.abs(before.top - after.top) <= 1 && Math.abs(before.port.top - after.port.top) <= 1;
    for (const [id, sheet] of after.sheets) {
      const was = before.sheets.get(id);
      if (!was || sheet.node !== was.node) continue;
      if (sheet.ink && was.ink && Math.abs(sheet.ink.height - was.ink.height) > 24) safe = false;
      if (slot && sheet.rect.top < slot.top) {
        bottom = Math.max(bottom, sheet.rect.bottom, sheet.ink?.bottom ?? 0, sheet.tools?.bottom ?? 0);
        oldBottom = Math.max(oldBottom, was.rect.bottom, was.ink?.bottom ?? 0, was.tools?.bottom ?? 0);
      } else if (slot && was.rect.top < slot.bottom) safe = false;
      matching.push([was, sheet]);
    }
    const contact = nearby && safe ? landingTime(bottom, oldBottom, slot.top) : null;
    if (safe && (removing || !visible || contact !== null || oldBottom + 8 <= slot.top)) for (const [a, b] of matching) settle(play, a, b, removing ? 304 : 220);
    // Withdraw only the unprinted corner of a fully visible last sheet.
    // Nothing is retained from the removed row's text, controls or identity.
    const removed = before.sheets.get("note-" + itemId);
    if (removing && wide && safe && removed && before.sheets.size === 4 &&
      matching.length === 3 && matching.every(([old]) => old.rect.bottom <= removed.rect.top) &&
      removed.rect.bottom <= before.port.bottom && removed.rect.top >= before.port.top) {
      const base = area.getBoundingClientRect(), box = removed.rect;
      const cover = paper(area, "prep-returning");
      cover.style.cssText = `left:${box.left-base.left}px;top:${box.top-base.top+area.scrollTop}px;width:${box.width}px;height:${box.height}px`;
      cover.dataset.slip = removed.node.dataset.slip ?? "";
      const blank = document.createElement("span");
      blank.className = "prep-slip";
      blank.append(document.createElement("i"));
      cover.append(blank);
      play(cover, [{clipPath: "inset(0 -6px -12px -6px)", opacity: .94},
        {clipPath: "inset(54% -6px -12px 10%)", opacity: .65, offset: .54},
        {clipPath: "inset(100% -6px 0 48%)", opacity: 0}], 86, smooth);
    }
    if (!removing && source && from) {
      const content = source.querySelector<HTMLElement>(".prep-note-content");
      if (easingSource && before.source) {
        shift(play, content, before.source.ink, after.source?.ink, 148);
        if (shrink > .5 && shrink < 68) {
          for (const row of source.querySelectorAll<HTMLElement>(":scope > .prep-item-actions,:scope > .prep-sources"))
            play(row, [{ transform: move(0, shrink) }, { transform: "none" }], 148, smooth);
        }
        const shell = source.querySelector<HTMLElement>(".prep-slip");
        if (shell && from.height) play(shell, [
          { transformOrigin:"0 0", transform:`scaleY(${before.source.rect.height / from.height})` },
          { transformOrigin:"0 0", transform:"none" },
        ], 148, smooth);
      }
      if (visible && selected && slot && slot.height <= 290) {
        const cross = contact !== null && CSS.supports("clip-path", 'path("M0 0L1 1Z")');
        source.dataset.handoff = cross ? "cross" : "local";
        const duration = cross ? (contact > 150 ? 460 : 344) : 208;
        if (cross) {
          const bridge = paper(document.body, "prep-bridge");
          bridge.append(document.createElement("i"));
          crossing(play, bridge, from, slot, contact, shrink, duration);
          const shell = source.querySelector<HTMLElement>(".prep-slip");
          if (shell) play(shell, [
            { transform: "translateY(0)", opacity: 0 },
            { transform: "translateY(-4px)", opacity: .95, offset: .32 },
            { transform: "translateY(-3px)", opacity: .74, offset: .69 },
            { transform: "translateY(0)", opacity: 0 },
          ], contact + 62, "linear", "::after");
        }
        const margin = paper(selected, "prep-margin");
        const lip = paper(margin, "prep-unfurl");
        unroll(play, selected, slot, lip, cross ? contact : 0, duration);
      } else {
        source.dataset.handoff = "local";
        const count = area.closest(".prep-app")?.querySelector<HTMLElement>('.prep-mobile-tabs [role="tab"]');
        if (!wide && count) play(count, [{color:"#8e323a"}, {color:getComputedStyle(count).color}], 148);
      }
    }
    void Promise.all(animations.map(animation => animation.finished)).then(finish, finish);
  } catch {
    finish();
  }
  return finish;
}
