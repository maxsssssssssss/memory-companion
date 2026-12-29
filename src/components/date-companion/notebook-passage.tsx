"use client";

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { sessionGeneration } from "@/lib/client/session-change";
import { forgetCalendar, rememberCalendar, type CalendarReading } from "./book-home-reading-state";
import {
  measureDesk, measureHeader, moveHeader, paperScene, waitOnDesk,
  type Desk, type Header, type Surface
} from "./notebook-paper";

type Location = { surface: Surface; id: string | null; source?: string | null };
type Entry = { key: string; url?: string };
type Navigation = EventTarget & { currentEntry?: Entry };
type Change = Event & { from?: Entry; navigationType?: string };
type Route = {
  scope?: string;
  person: string;
  screen: Surface | "other";
  selected?: string | null;
  denied: boolean;
  records: (string | null | undefined)[];
};
type Visit = {
  from: Location; to: Location; key: string; origin: string;
  start: number; header: Header; opening: boolean;
  outside?: Desk; journal?: Desk; linked: boolean;
  check?: () => void; p: number; moving: boolean; events: AbortController;
};

const base = "/date-companion/a";
const quiet = "(prefers-reduced-motion: reduce), (forced-colors: active)";
const nav = () => (window as Window & { navigation?: Navigation }).navigation;
const shield = () => document.documentElement.hasAttribute("data-session-shield");
const permits = () => !document.hidden && !shield() && !document.documentElement.dataset.letterFlight && !matchMedia(quiet).matches;

// No synthetic history, prefetch, or implicit relationship between a review
// and a discussion. A source return is the product's own explicit URL.
export function paperLocation(url: URL): Location | undefined {
  const q = url.searchParams;
  if (url.pathname === base && !url.search && !url.hash) return { surface: "calendar", id: null };
  if (url.pathname === base+"/prepare" && !q.has("section")) {
    return { surface: "journal", id: q.get("preparation") };
  }
  if (url.pathname !== base+"/recap" || !q.get("interaction")) return;
  const back = q.get("returnTo");
  const source = back?.startsWith(base+"/prepare?") ? new URL(back, url.origin).searchParams.get("preparation") : null;
  return { surface: "recap", id: q.get("interaction"), source };
}

export function passageTime(page: Surface, opening: boolean, compact: boolean) {
  if (page === "calendar") return compact ? (opening ? 336 : 264) : (opening ? 448 : 344);
  return compact ? (opening ? 312 : 248) : (opening ? 416 : 328);
}

function calendarPoint(route: Route, source: "line" | "nav"): CalendarReading | undefined {
  const deck = document.querySelector<HTMLElement>("[data-calendar]:not([data-turn])");
  const id = deck?.querySelector<HTMLElement>("[data-home-history]")?.dataset.interactionId;
  if (!route.scope) return;
  if (!deck && !route.records.length && document.querySelector("[data-preparation]")) {
    return {scopeKey:route.scope,personKey:route.person,order:[],previous:-1,y:scrollY,preparation:source};
  }
  if (!deck || !id) return;
  const order = Array.from(deck.querySelectorAll<HTMLElement>("[data-calendar-slot]"), el=>el.dataset.record!);
  order.push(id);
  if (order.length !== route.records.length || !order.every(key=>route.records.includes(key))) return;
  return { scopeKey: route.scope, personKey: route.person, order, previous: Number(deck.dataset.previous ?? -1),
    y: scrollY, preparation: source };
}

// The layout outlives Next's catch-all pages. Only the departure geometry and
// a bounded set of history-keyed calendar positions live outside those pages.
class NotebookPassage {
  private route?: Route;
  private epoch = -1;
  private points = new Map<string, CalendarReading>();
  private origins = new Map<string, string>();
  private restoring?: {point: CalendarReading; events: AbortController};
  private trip?: Visit;
  private pressed?: { link: HTMLAnchorElement; start: number; release: () => void };

  listen() {
    const navigation = nav();
    if (!navigation?.currentEntry || !window.matchMedia) return;
    const events = new AbortController();
    const {signal} = events;
    navigation.addEventListener("currententrychange", (e: Change) => {
      try { this.change(e); } catch { this.reset(); }
    }, {signal});
    navigation.addEventListener("navigateerror", this.stop, {signal});
    window.addEventListener("popstate", e=>{
      if ((e as PopStateEvent & {hasUAVisualTransition?: boolean}).hasUAVisualTransition) this.stop();
    }, {capture:true,signal});
    window.addEventListener("pagehide", this.reset, {signal});
    return ()=>{ events.abort(); this.reset(); };
  }

  press(link: HTMLAnchorElement) {
    if (!nav()?.currentEntry || !permits()) return;
    this.pressed?.release();
    const start = performance.now();
    link.dataset.unbind = "";
    const release = () => {
      if (this.pressed?.release !== release) return;
      delete link.dataset.unbind;
      if (this.pressed?.link === link) this.pressed = undefined;
    };
    this.pressed = {link, start, release};
    // A prevented navigation must not leave a pressed control.
    try {
      void Promise.allSettled(link.getAnimations({subtree:true}).map(a=>a.finished)).then(release);
    } catch { release(); }
  }

  private change(event: Change) {
    const entry = nav()?.currentEntry, prev = event.from;
    const route = this.route;
    if (!entry || !prev?.url || !route?.scope || this.epoch !== sessionGeneration() || route.denied || shield()) return this.reset();
    const from = paperLocation(new URL(prev.url)), to = paperLocation(new URL(location.href));
    if (entry.key === prev.key) {
      // The editor canonicalizes the selected discussion in a layout effect.
      if (this.trip && (!to || to.surface !== this.trip.to.surface || this.trip.to.id && to.id !== this.trip.to.id)) this.stop();
      return;
    }
    const old = this.trip;
    const pressed = this.pressed;
    const header = old ? measureHeader() : undefined;
    this.stop();
    this.releaseFocus();
    if (!from || !to || (to.surface === "journal") === (from.surface === "journal")) return;
    const opening = to.surface === "journal";
    const reverse = old && old.key === prev.key && old.origin === entry.key && old.to.surface === from.surface &&
      old.from.surface === to.surface && old.from.id === to.id && (!old.to.id || old.to.id === from.id);
    if (!reverse && route.screen !== from.surface) return;
    if (from.surface === "calendar") {
      const line = pressed?.link.closest("[data-preparation]") || document.activeElement?.closest("[data-preparation]");
      const point = calendarPoint(route, line ? "line" : "nav");
      if (point) {
        this.origins.delete(entry.key);
        this.origins.set(entry.key,prev.key);
        if (this.origins.size > 8) this.origins.delete(this.origins.keys().next().value!);
        this.points.delete(prev.key);
        this.points.set(prev.key,point);
        if (this.points.size > 8) this.points.delete(this.points.keys().next().value!);
      }
    } else if (to.surface === "calendar") {
      const point = this.points.get(entry.key) ?? (event.navigationType === "push" ? this.points.get(this.origins.get(prev.key) ?? "") : undefined);
      if (point && point.personKey === route.person && point.scopeKey === route.scope &&
          point.order.length === route.records.length && point.order.every(id=>route.records.includes(id))) {
        const events = new AbortController();
        this.restoring = {point, events};
        for (const name of ["pointerdown","keydown","wheel","touchmove"] as const) {
          window.addEventListener(name,this.releaseFocus,{signal:events.signal,passive:true,capture:true});
        }
        if (point.order.length) rememberCalendar(point);
      }
    }
    if (!permits() || reverse && !old.moving) return;
    const source = reverse ? undefined : measureDesk(from.surface);
    if (!reverse && !source) return;
    const book = opening ? to : from;
    const record = opening ? from : to;
    if (record.surface === "recap" && opening && route.selected !== record.id) return;
    const trip: Visit = {
      from, to, opening, key:entry.key, origin:prev.key, events:new AbortController(), moving:false,
      start:pressed?.start ?? performance.now(), header:header ?? measureHeader(),
      p:reverse ? old.p : opening ? 0 : 1,
      outside:reverse ? old.outside : opening ? source : undefined,
      journal:reverse ? old.journal : opening ? undefined : source,
      linked:reverse ? old.linked : !!(record.id && ((book.id && record.source === book.id) ||
        source?.review === record.id))
    };
    this.trip = trip;
    const {signal} = trip.events;
    const options = {signal, passive:true, capture:true};
    // Link blur on unmount and a gutter disappearing are both normal.
    window.addEventListener("blur",this.stop,{signal});
    window.addEventListener("pagehide",this.stop,{signal});
    const width=innerWidth, height=innerHeight, visual=window.visualViewport;
    const vh=visual?.height, scale=visual?.scale;
    const resize=()=>{
      if (width!==innerWidth || height!==innerHeight || visual?.height!==vh || visual?.scale!==scale) this.stop();
    };
    window.addEventListener("resize",resize,options);
    visual?.addEventListener("resize",resize,options);
    for (const name of ["visibilitychange","freeze"]) document.addEventListener(name,this.stop,options);
    matchMedia(quiet).addEventListener("change",this.stop,{signal});
    const yieldMotion = (event:Event)=>{
      if (event instanceof KeyboardEvent && (event.altKey || event.metaKey)) return;
      // User input owns the page even before the data arrives. A late
      // response must never schedule a fresh transition over that input.
      this.stop();
    };
    for (const name of ["wheel","keydown","touchmove","pointerdown"] as const) window.addEventListener(name,yieldMotion,options);
    document.fonts?.addEventListener("loadingdone",()=>{if (trip.moving) this.stop();},{signal});
    const privacy = new MutationObserver(()=>{if (shield()) this.reset();});
    privacy.observe(document.documentElement,{attributes:true,attributeFilter:["data-session-shield"]});
    signal.addEventListener("abort",()=>privacy.disconnect());
  }

  sync(route: Route) {
    if (route.scope !== this.route?.scope || route.person !== this.route?.person || this.epoch !== sessionGeneration() || route.denied) this.reset();
    this.epoch = sessionGeneration();
    this.route = route;
    const trip = this.trip;
    if (!trip || route.screen !== trip.to.surface) return;
    try {
      if (!permits() || !route.scope) return this.stop();
      if (trip.to.surface === "recap" && route.selected !== trip.to.id) {
        // The shell can be between resolving the interaction and mounting
        // its reader. A later sync must still name the exact target.
        if (trip.moving || document.querySelector("[data-book-recap]")) this.stop();
        return;
      }
      if (trip.moving) return;
      if (trip.check) trip.check();
      else this.attach(trip);
    } catch { this.stop(); }
  }

  private releaseFocus = () => {
    if (!this.restoring) return;
    this.restoring.events.abort();
    forgetCalendar(this.restoring.point);
    this.restoring = undefined;
  };

  restoreLine() {
    const point = this.restoring?.point;
    if (!point) return;
    this.releaseFocus();
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("[data-calendar]")) return;
    if (!point.order.length) window.scrollTo({top:point.y,behavior:"instant"});
    const target = point.preparation === "line" ? "[data-preparation] a, [data-preparation] button" : 'nav a[href="/date-companion/a/prepare"]';
    document.querySelector<HTMLElement>(target)?.focus({preventScroll:true});
  }

  private attach(trip:Visit) {
    const {signal} = trip.events;
    moveHeader(trip.header, signal);
    let clearWait: (()=>number) | undefined;
    const observer = new MutationObserver(()=>check());
    const check = () => {
      if (signal.aborted || trip.moving) return;
      try {
        if (this.epoch !== sessionGeneration() || !permits()) return this.reset();
        const loading = document.querySelector<HTMLElement>(trip.opening ? ".prep-opening" : "[data-book-detail-reading]");
        if (loading && !loading.querySelector('[role="alert"]')) {
          if (!clearWait) clearWait = waitOnDesk(loading,trip.opening ? trip.outside! : trip.journal!,trip.start,signal,trip);
          // An error boundary can replace the entire main before it signals readiness.
          observer.observe(document.body,{childList:true,subtree:true});
          return;
        }
        const page = measureDesk(trip.to.surface);
        if (!page || trip.to.surface === "recap" && this.route?.selected !== trip.to.id ||
            trip.opening && trip.to.id && trip.to.id !== page.discussion) return this.stop();
        observer.disconnect();
        const initialLift=clearWait?.() ?? 0;
        clearWait=undefined;
        if (trip.opening) {
          trip.journal = page;
          if (trip.from.surface === "recap" && page.review === trip.from.id) trip.linked = true;
        } else trip.outside = page;
        const outside = trip.outside!, journal = trip.journal!;
        const scene = paperScene(outside,journal,trip.opening,trip.linked,signal,initialLift);
        const now = performance.now(), from = trip.p;
        const compact = journal.single || outside.compact;
        const full = passageTime(outside.surface,trip.opening,compact);
        const light = !trip.linked && trip.opening && outside.surface === "recap";
        let rate = light ? (compact ? 236 : 284) : full;
        if (now-trip.start>550) rate = Math.min(208,rate);
        if (scene.root.hasAttribute("data-reading")) rate = 180;
        trip.moving = true;
        scene.root.dataset.duration = String(rate);
        let raf = 0;
        signal.addEventListener("abort",()=>cancelAnimationFrame(raf));
        const tick = (time:number) => {
          if (signal.aborted) return;
          try {
            if (this.epoch !== sessionGeneration() || shield() || !scene.root.isConnected) return this.reset();
            const dt = Math.max(0,time-now)/rate;
            // Use the sampled phase directly on reversals. Take up the slack
            // of the fully open binding sooner on the shorter closing path.
            const remaining = Math.max(0,from-dt);
            trip.p = trip.opening ? Math.min(1,from+dt) : remaining*(1-.76*dt);
            scene.paint(trip.p);
            if (trip.p === Number(trip.opening)) return this.stop();
            raf = requestAnimationFrame(tick);
          } catch { this.stop(); }
        };
        tick(now);
      } catch { this.stop(); }
    };
    trip.check=check;
    signal.addEventListener("abort",()=>{observer.disconnect();clearWait?.();});
    check();
  }

  private stop = () => {
    const trip = this.trip;
    this.trip = undefined;
    trip?.events.abort();
    this.pressed?.release();
  };
  private reset = () => {
    this.stop();
    this.releaseFocus();
    this.origins.clear();
    this.points.clear();
  };
}

const Context = createContext<NotebookPassage|null>(null);
export const useNotebookPassage = () => useContext(Context);

export function NotebookPassageProvider({children}:{children:ReactNode}) {
  const [passage] = useState(()=>new NotebookPassage());
  useLayoutEffect(()=>passage.listen(),[passage]);
  return <Context.Provider value={passage}>{children}</Context.Provider>;
}
