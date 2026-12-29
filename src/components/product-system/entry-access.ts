// Only the fragments that are still transparent are unavailable. Each group
// follows the same light as its paint, including shortened / interrupted turns.
export class EntryAccess {
  private groups = new Map<Element, number>();

  hold(lane: number, ...nodes: (Element | null | undefined)[]) {
    for (const node of nodes) {
      if (!node || node.hasAttribute("inert")) continue;
      node.setAttribute("inert", "");
      this.groups.set(node, lane);
    }
  }

  reveal(...opacity: number[]) {
    for (const [node, lane] of this.groups) {
      if (opacity[lane] >= .5) {
        node.removeAttribute("inert");
        this.groups.delete(node);
      }
    }
    return this.groups.size > 0;
  }

  clear() {
    for (const node of this.groups.keys()) node.removeAttribute("inert");
    this.groups.clear();
  }
}

export function entryAction(target: EventTarget | null) {
  if (!(target instanceof Element) || target.closest("[inert]")) return null;
  return target.closest("a[href], button, label, input, textarea, summary, select, [role=button]");
}

// On touch, the browser can re-hit-test the page for its compatibility click
// after the original press hit the inert surface. Own just that gesture.
export function listenForEntryInput(route: HTMLElement) {
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  let unclaimed = false;
  let entering = false;
  const reset = () => { unclaimed = entering = false; };
  window.addEventListener("pointerdown", event => {
    if (!event.isPrimary) return;
    const d = document.documentElement.dataset;
    const moving = d.authFlight || d.dewFlight || d.archiveFlight || d.letterFlight || d.bookFlight;
    unclaimed = Boolean(moving || route.hidden) && !entryAction(event.target);
  }, options);
  window.addEventListener("pointercancel", reset, options);
  window.addEventListener("blur", reset, options);
  // The compatibility mousedown can move focus before the click. Keep the
  // same decision through both events, even if the surface was just unlocked.
  const guard = (event: MouseEvent) => {
    const reject = unclaimed && event.detail > 0 && event.target instanceof Element &&
      route.contains(event.target) && entryAction(event.target);
    if (event.type === "click") unclaimed = false;
    if (reject) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener("mousedown", guard, options);
  window.addEventListener("click", guard, options);
  window.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) {
      entering = event.target instanceof Element && !!event.target.closest("a[data-product],a[data-continue]");
    } else if (entering) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, options);
  window.addEventListener("keyup", event => {
    if (event.key === "Enter") entering = false;
  }, options);
  return () => controller.abort();
}
