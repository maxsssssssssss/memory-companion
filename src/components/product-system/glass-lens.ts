import type { GlassPose } from "./glass-path";
import styles from "./reflection-flight.module.css";

// Copy only the public SVG optics. Keeping the original fragment IDs would
// make the paint servers disappear when Next unmounts the outgoing tree.
function optics<T extends Element>(source: T): T {
  const copy = source.cloneNode(true) as T;
  for (const node of copy.querySelectorAll("[id]")) node.id = "flight-" + node.id;
  for (const node of copy.querySelectorAll("[stroke],[fill],[filter]")) {
    for (const attr of ["stroke", "fill", "filter"]) {
      const ref = node.getAttribute(attr);
      if (ref?.startsWith("url(#")) node.setAttribute(attr, ref.replace("url(#", "url(#flight-"));
    }
  }
  return copy;
}

export class GlassLens {
  readonly element = document.createElement("div");
  private drop?: SVGSVGElement;
  private disc?: HTMLElement;
  private symbol?: HTMLElement;
  private shine?: SVGElement;
  private highlight = "";
  private motion: Animation[] = [];
  private timeline?: (t: number) => GlassPose;

  constructor() {
    this.element.className = styles.lens;
    this.element.setAttribute("aria-hidden", "true");
    this.element.inert = true;
    document.body.appendChild(this.element);
  }

  takeDrop(source: SVGSVGElement) {
    const copy = optics(source);
    const scale = 256 / source.getBoundingClientRect().width;
    this.drop?.remove();
    this.drop = copy;
    copy.style.filter = getComputedStyle(source).filter.replace(/(-?[\d.]+)px/g,
      (_, value) => Number(value) * scale + "px") + " blur(1.25px)";
    copy.removeAttribute("data-dew");
    copy.removeAttribute("class");
    const paths = copy.querySelectorAll("path");
    source.querySelectorAll("path").forEach((path, i) => {
      paths[i].style.transform = getComputedStyle(path).transform;
    });
    this.shine = paths[0];
    this.highlight = this.shine.style.transform === "none" ? "" : this.shine.style.transform;
    this.element.append(copy);
  }

  takeGlass(stage: HTMLElement) {
    const copy = optics(stage);
    copy.removeAttribute("data-record-glass");
    this.disc?.remove();
    this.disc = copy;
    this.symbol = copy.querySelector<HTMLElement>("[data-glass-symbol]")!;
    const pointer = copy.querySelector<HTMLElement>("[data-glass-pointer-light]")!;
    const light = stage.querySelector("[data-glass-pointer-light]")!;
    pointer.style.transform = getComputedStyle(light).transform;
    // The live specular arc may be anywhere in its cycle on the way back.
    const glint = getComputedStyle(light.firstElementChild!);
    const reflection = pointer.firstElementChild as HTMLElement;
    reflection.style.transform = glint.transform;
    reflection.style.opacity = glint.opacity;
    this.element.prepend(copy);
  }

  private frame({ x, y, size, volume, icon }: GlassPose) {
    return {
      orbit: { transform: `translate3d(${x - size / 2}px,${y - size / 2}px,0) scale(${size / 256})` },
      drop: { opacity: (1 - volume) ** 1.85 },
      shine: { transform: `${this.highlight} translate(${-7 * volume}px,${2 * volume}px) scale(${1 - .29 * volume})` },
      disc: { opacity: 1 - (1 - volume) ** 2.55 },
      symbol: { opacity: icon, transform: `scale(${.93 + .07 * icon})` }
    };
  }

  paint(pose: GlassPose) {
    const frame = this.frame(pose);
    Object.assign(this.element.style, frame.orbit);
    if (this.drop && this.shine) {
      Object.assign(this.drop.style, frame.drop);
      Object.assign(this.shine.style, frame.shine);
    }
    if (this.disc && this.symbol) {
      Object.assign(this.disc.style, frame.disc);
      Object.assign(this.symbol.style, frame.symbol);
    }
  }

  // Sample one path into co-timed transform and opacity tracks. There is
  // no animation loop or repeated layout read on the main thread.
  move(ms: number, path: (t: number) => GlassPose, finish?: () => void) {
    this.cancel();
    this.timeline = path;
    const frames = Array.from({ length: 41 }, (_, i) => this.frame(path(i / 40)));
    const run = (node: Element | undefined, name: keyof typeof frames[number]) => {
      if (node) this.motion.push(node.animate(frames.map(f => f[name]), { duration: ms, fill: "both" }));
    };
    run(this.element, "orbit");
    run(this.drop, "drop");
    run(this.shine, "shine");
    run(this.disc, "disc");
    run(this.symbol, "symbol");
    if (finish) this.motion[0].onfinish = finish;
  }

  // Let the compositor turn the running tracks together. Cancelling them
  // inside popstate can paint the previous main-thread sample for one frame.
  turn() {
    for (const track of this.motion) {
      track.onfinish = null;
      track.updatePlaybackRate(-.3);
    }
  }

  iconOpacity() {
    const progress = this.motion[0]?.effect?.getComputedTiming().progress ?? 0;
    return this.timeline?.(progress).icon ?? 0;
  }

  // Read once on interruption, before either real endpoint is unmounted.
  freeze() {
    if (!this.timeline) return;
    const progress = this.motion[0].effect?.getComputedTiming().progress ?? 0;
    const box = this.element.getBoundingClientRect();
    const pose = { ...this.timeline(progress), x: box.left + box.width / 2, y: box.top + box.height / 2, size: box.width };
    this.cancel();
    this.paint(pose);
    return pose;
  }

  cancel() {
    for (const track of this.motion) {
      track.onfinish = null;
      track.cancel();
    }
    this.motion = [];
    this.timeline = undefined;
  }
}
