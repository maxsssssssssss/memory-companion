import type { IndexPoint } from "./person-book-navigation";
import { sessionGeneration } from "@/lib/client/session-change";

type Entry = { key:string; url?:string; index:number };
export const bookEntries = () => (window as Window & {
  navigation?: EventTarget & {currentEntry?:Entry; entries(): Entry[]};
}).navigation;

type ReturnPoint = {
  index?:IndexPoint;
  focus:string;
  width:number;
  y:number;
  top:number;
  strip?:number;
  detail?:boolean;
};
let scope: string | undefined;
let epoch = -1;
const positions = new Map<string, ReturnPoint>();

export function permitPoints(next?:string) {
  if (scope !== next || epoch !== sessionGeneration()) positions.clear();
  epoch = sessionGeneration();
  scope = next;
}
export function turnPoint(key?:string) {
  if (!scope || epoch !== sessionGeneration() || typeof window === "undefined") return;
  return positions.get(key ?? bookEntries()?.currentEntry?.key ?? "");
}

// A new source/meeting inspection supersedes a previously restored trip on
// this one entry only. Back from the insert uses its own newer citation.
export function supersedeTurnPoint() {
  const key = bookEntries()?.currentEntry?.key;
  if (key && turnPoint(key)?.index) positions.delete(key);
}

export function leavePage(entry:string, page:"folio"|"index") {
  const root = document.querySelector<HTMLElement>(page === "folio" ? ".scrap-board" : "[data-person-index]");
  if (!root || root.closest("[data-flight-status]")?.getAttribute("data-flight-status") !== "ready") return;
  const rail = root.querySelector("[data-index-rail]");
  const paper = root.querySelector("[data-index-paper]");
  const button = rail?.querySelector('[aria-current="true"]');
  const person = page === "folio";
  const active = root.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
  const keyed = active?.dataset.personReadingKey;
  const anchor = keyed ? active : person ? root.querySelector(".folio-end a") : button;
  const top = anchor?.getBoundingClientRect().top ?? 0;
  const focus = keyed ?? (person ? "archive" : active?.matches(".ix-select") ? "row" : "paper");
  const point: ReturnPoint = {y:scrollY, width:innerWidth, top, focus};
  if (!person && root.dataset.indexKey) {
    point.index = {item:root.dataset.indexKey,rail:rail?.scrollTop ?? 0,paper:paper?.scrollTop ?? 0,
      width:innerWidth,focus,top,offset:button && rail ? button.getBoundingClientRect().top-rail.getBoundingClientRect().top : 0};
    point.strip = root.querySelector(".ix-filters")?.scrollLeft;
    point.detail = root.dataset.detail === "true";
  }
  positions.delete(entry);
  positions.set(entry,point);
  if (positions.size > 12) positions.delete(positions.keys().next().value!);
}

export function landPage(page:"folio"|"index", entry:string, from?:string) {
  const point = turnPoint(entry) ?? (from && page === "folio" ? turnPoint(from) : undefined);
  if (!point) return;
  const root = document.querySelector<HTMLElement>(page === "folio" ? ".scrap-board" : "[data-person-index]");
  if (!root) return;
  const selector = page === "folio" ? ".folio-end a" : point.focus === "row" ?
    '.ix-select[aria-current="true"]' : point.focus === "paper" ? "[data-index-paper]" :
      '[data-person-reading-key="'+CSS.escape(point.focus)+'"]';
  const anchor = root.querySelector<HTMLElement>(selector);
  const strip = root.querySelector(".ix-filters");
  if (strip && point.strip != null && innerWidth === point.width) strip.scrollLeft = point.strip;
  if (page === "index" && point.index?.item !== root.dataset.indexKey) return;
  const top = innerWidth === point.width || !anchor ? point.y : scrollY+anchor.getBoundingClientRect().top-point.top;
  window.scrollTo({top,behavior:"instant"});
  if (anchor && (page === "folio" || point.focus !== "paper")) anchor.focus({preventScroll:true});
}
