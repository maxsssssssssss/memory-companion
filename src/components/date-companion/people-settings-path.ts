import { useLayoutEffect, useState, type MouseEvent } from "react";
import { sessionGeneration } from "@/lib/client/session-change";
import { bookPersonHref } from "@/lib/domain/date-companion-book-navigation";
import type { DateCompanionConfirmedPerson } from "@/lib/domain/date-companion";
import { personIdentities } from "./companion-person-scrapbook-model";

type Visit = {
  scope: string;
  from: string;
  to?: string;
  person: string | null;
  trigger: string;
  top: number;
  leaving?: boolean;
  recap?: boolean;
};
// An in-document pair of actual history entries. Never retain a query, name or DOM snapshot.
let visit: Visit | undefined;
type Entries = {
  currentEntry?: { key: string; index: number };
  entries(): { key: string; url?: string }[];
};
const entries = () => (window as Window & { navigation?: Entries }).navigation;
const plain = (event: MouseEvent) => !event.defaultPrevented && event.button === 0 &&
  !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
const scoped = (account: string, relationship: string | null) => JSON.stringify([account, relationship, sessionGeneration()]);

function motion(node: HTMLElement, settings: boolean, exit = false) {
  if (!node.animate || !matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
  const narrow = matchMedia("(max-width: 760px)").matches;
  const duration = settings ? narrow ? 155 : 195 : narrow ? 130 : 155;
  const animation = node.animate(exit ? [
    { opacity: getComputedStyle(node).opacity, transform: getComputedStyle(node).transform },
    { opacity: .45, transform: settings ? "none" : "translateY(3px)" }
  ] : [
    { opacity: .35, transform: settings ? "translateY(6px)" : "none" },
    { opacity: 1, transform: "none" }
  ], { duration, easing: exit ? "cubic-bezier(.4,0,.7,.2)" : "cubic-bezier(.2,.75,.25,1)" });
  const stop = () => animation.cancel();
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  preference.addEventListener("change", stop);
  node.addEventListener("pointerdown", stop, true);
  const clean = () => {
    preference.removeEventListener("change", stop);
    node.removeEventListener("pointerdown", stop, true);
  };
  void animation.finished.then(clean, clean);
  return () => { stop(); clean(); };
}

export function rememberSettings(event: MouseEvent<HTMLAnchorElement>, account: string, relationship: string | null, person: string | null) {
  if (!plain(event)) return;
  // Fading the textured stack forces an expensive full-surface raster just before unmount.
  motion(event.currentTarget, true, true);
  const from = entries()?.currentEntry?.key;
  visit = from ? { scope: scoped(account, relationship), from, person,
    trigger: event.currentTarget.hash, top: event.currentTarget.getBoundingClientRect().top } : undefined;
}

export function rememberRetentionSettings(event: MouseEvent<HTMLAnchorElement>, account: string, relationship: string | null) {
  if (!plain(event)) return;
  const from = entries()?.currentEntry?.key;
  visit = from ? { scope: scoped(account, relationship), from, person: null, recap: true,
    trigger: event.currentTarget.hash, top: event.currentTarget.getBoundingClientRect().top } : undefined;
}

// On a real reload inspect the adjacent same-origin entry, never a stored name,
// query or guessed person. Direct entries and new tabs retain the default link.
function resume(scope: string, people?: readonly { id: string }[]): Visit | undefined {
  const api = entries(), here = api?.currentEntry;
  if (!api || !here || !people) return;
  const previous = api.entries()[here.index - 1];
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (!previous?.url || navigation?.type !== "reload" ||
    navigation.name.split("#")[0] !== location.href.split("#")[0]) return;
  const url = new URL(previous.url);
  if (url.origin !== location.origin) return;
  url.searchParams.delete("q"); // The directory itself owns and validates the search.
  const path = url.pathname + url.search;
  const person = people.find(item => bookPersonHref(item.id) === path)?.id ?? null;
  if (!person && path !== bookPersonHref(null, "directory")) return;
  return { scope, from: previous.key, to: here.key, trigger: location.hash, person, top: -1 };
}

function paired(scope: string) {
  if (!visit || visit.scope !== scope) return;
  const list = entries(), current = list?.currentEntry;
  if (current && list?.entries()[current.index - 1]?.key === visit.from && (!visit.to || visit.to === current.key)) return visit;
}

export function useSettingsPath(account: string, relationship: string, settings: boolean, ready: boolean, person: string | null, people?: readonly DateCompanionConfirmedPerson[]) {
  const scope = scoped(account, relationship);
  const [origin, setOrigin] = useState<string | null>();
  const [recap, setRecap] = useState(false);
  useLayoutEffect(() => {
    if (visit?.scope !== scope) visit = undefined;
    if (!ready) return;
    if (!visit && settings) visit = resume(scope, people);
    if (!visit) return;
    if (settings) {
      const pair = paired(scope);
      setRecap(!!pair?.recap);
      setOrigin(pair?.person);
      if (!pair) return;
      const first = !pair.to;
      pair.to = entries()?.currentEntry?.key;
      if (first && !location.hash) {
        window.scrollTo({ top: 0, behavior: "instant" });
        const page = document.querySelector<HTMLElement>("[data-people-body]");
        if (page) return motion(page, true);
      }
      return;
    }
    if (visit.recap || entries()?.currentEntry?.key !== visit.from || person !== visit.person) return;
    const stack = entries(), here = stack?.currentEntry;
    if (visit.to && here && stack?.entries()[here.index+1]?.key !== visit.to) {
      visit = undefined;
      return;
    }
    const page = document.querySelector<HTMLElement>(".calling-cards, .scrap-board");
    const control = Array.from(page?.querySelectorAll<HTMLAnchorElement>("a[data-settings-link]") ?? [])
      .find(link => link.hash === visit?.trigger);
    if (!control || !page) return;
    const top = visit.top >= 0 && visit.top < innerHeight ? visit.top : innerHeight / 2;
    window.scrollBy({ top: control.getBoundingClientRect().top - top, behavior: "instant" });
    control.focus({ preventScroll: true });
    if (visit.leaving) {
      visit.leaving = false;
      return motion(control, false);
    }
  }, [settings, scope, ready, person]);
  const previous = origin && people?.find(p => p.id === origin);
  const identity = previous && people ? personIdentities(people)(previous) : undefined;
  return {
    paired: origin !== undefined,
    originPerson: origin,
    href: recap ? "/date-companion/a/recap" : origin ? bookPersonHref(origin) : bookPersonHref(null, "directory"),
    label: recap ? "返回复盘" : identity?.suffix ? "返回" + identity.label : origin ? "返回人物" : "全部人物",
    follow(event: MouseEvent<HTMLAnchorElement>) {
      if (!plain(event)) return;
      const pair = paired(scope);
      if (!pair?.to) return;
      event.preventDefault();
      const page = event.currentTarget.closest<HTMLElement>("[data-people-body]");
      if (page) motion(page, false, true);
      pair.leaving = true;
      history.back();
    }
  };
}
