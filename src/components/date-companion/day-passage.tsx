"use client";

import { createContext, useContext, useId, useLayoutEffect, useState, type ReactNode } from "react";

import styles from "./day-paper.module.css";
import { sessionGeneration } from "@/lib/client/session-change";
import { forgetCalendar, readCalendar, rememberCalendar, type CalendarReading } from "./book-home-reading-state";
import { calendarFace, foldBook, travel, waitOnPaper, type CalendarFace, type FoldedBook, type Stage, type Ink } from "./day-paper";

type Route = {
  scope?:string;
  person:string;
  screen:"calendar"|"recap"|"other";
  requested:string|null;
  selected?:string|null;
  loaded:boolean;
  denied:boolean;
  records:(string|null|undefined)[];
};
type Pair = {
  home:string; book:string;
  scope:string; epoch:number; id:string; point:CalendarReading;
};

// Navigation entries are opaque browser keys. Never amend Next's history state.
// Browsers without entry identity keep ordinary Link navigation and restoration.
type Entry = {key:string;index:number};
type Entries = EventTarget & {currentEntry?:Entry};
function entries() { return (window as Window & {navigation?:Entries}).navigation; }
const quiet = "(prefers-reduced-motion: reduce), (forced-colors: active)";
const home = "/date-companion/a";

export function sameDay(pair:Pair, route:Route, epoch:number) {
  return pair.epoch===epoch && pair.scope===route.scope && pair.point.personKey===route.person &&
    !route.denied && route.records.includes(pair.id) &&
    pair.point.order.length===route.records.length && pair.point.order.every(id=>route.records.includes(id));
}
function exactBook(id:string) {
  return location.pathname===home+"/recap" && !location.hash &&
    location.search==="?interaction="+encodeURIComponent(id);
}
// The in-place transcript changes the URL of the same recap entry. It
// never acquires a second visit or authority over another meeting.
function sameBookEntry(id:string) {
  if (exactBook(id)) return true;
  const url=new URL(location.href);
  return url.pathname===home+"/recap" && url.hash==="#full-transcript" &&
    url.searchParams.size===2 && url.searchParams.get("interaction")===id &&
    Boolean(url.searchParams.get("segment")?.trim());
}
function allowed() {
  return !document.hidden && !matchMedia(quiet).matches &&
    !document.documentElement.hasAttribute("data-session-shield") && !document.documentElement.dataset.letterFlight && !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]');
}

type Trip = {
  forward:boolean;
  progress:number;
  returnInk:number;
  start:number;
  day?:CalendarFace;
  book?:FoldedBook;
  stage?:Stage;
  waiting?:ReturnType<typeof waitOnPaper>;
  events:AbortController;
  press?:HTMLElement;
  raf?:number;
};

// One paired visit in the persistent /a layout. Only the pair (IDs and scroll
// position) survives a landing. No route commands or data loading in this class.
class DayPassage {
  constructor(readonly peach:string) {}
  private route?:Route;
  private pair?:Pair;
  private trip?:Trip;
  private key?:string;
  private pending=false;

  listen() {
    const nav=entries();
    if (!nav?.currentEntry || !window.matchMedia) return;
    this.key=nav.currentEntry.key;
    const events=new AbortController();
    const {signal}=events;
    nav.addEventListener("currententrychange",event=>{
      try {
        const to=nav.currentEntry;
        const from=this.key;
        this.key=to?.key;
        if (!from || !to) return;
        const kind=(event as Event & {navigationType?:string}).navigationType;
        const pair=this.pair;
        if (!pair || !this.route || !sameDay(pair,this.route,sessionGeneration())) return this.reset();
        if (from===to.key) {
          if ((to.key===pair.book && !sameBookEntry(pair.id)) ||
              (to.key===pair.home && (location.pathname!==home || location.hash || location.search))) this.reset();
          return;
        }
        if (kind==="push" && this.pending && from===pair.home && exactBook(pair.id)) {
          this.pending=false;
          pair.book=to.key;
          if (this.trip) {
            this.trip.day=calendarFace(pair.id);
            this.releasePress(this.trip);
          }
          return;
        }
        // The masthead pushes a fresh home entry. It may use the return
        // pose only if the original one-shot calendar restoration still owns it.
        const topHome=kind==="push" && from===pair.book && !this.pending &&
          readCalendar(pair.point.scopeKey,pair.point.personKey)===pair.point;
        if (kind!=="traverse" && !topHome) return this.pending ? this.reset() : this.end();
        const forward=from===pair.home && to.key===pair.book && sameBookEntry(pair.id);
        const back=from===pair.book && (topHome || to.key===pair.home) && location.pathname===home && !location.hash && !location.search;
        if (back && (this.route.screen!=="recap" || this.route.requested!==pair.id)) return this.reset();
        if (!forward && !back) return this.end();
        const old=this.trip;
        if (forward) {
          const front=document.querySelector<HTMLElement>("[data-home-history]");
          const order=Array.from(document.querySelectorAll<HTMLElement>("[data-calendar-slot]"),n=>n.dataset.record);
          if (!old && (front?.dataset.interactionId!==pair.id || document.querySelector("[data-turn]") ||
              order.some((value,i)=>value!==pair.point.order[i]))) return this.reset();
          if (!old) pair.point={...pair.point,y:scrollY};
        } else {
          // A second traversal must restore the very same stack as the first.
          rememberCalendar(pair.point);
          if (this.route.selected!==pair.id) return this.end();
          // Keep the same paper until the real calendar has mounted. No book
          // ever opened, so there is no reverse book timeline to play.
          if (old?.waiting) {
            old.forward=false;
            return;
          }
          if (!this.route.loaded) return this.end();
        }
        if (!allowed()) return this.end();
        const progress=old?.progress ?? (forward?0:1);
        const book=old?.book ?? (!forward ? foldBook() : undefined);
        const day=old?.day ?? (forward ? calendarFace(pair.id) : undefined);
        this.end();
        if ((forward && !day) || (!forward && !book) || (back && !progress)) return;
        const trip=this.begin(forward,progress);
        if (old) trip.returnInk=old.returnInk;
        trip.day=day;
        trip.book=book;
      } catch { this.reset(); }
    },{signal});
    window.addEventListener("popstate",event=>{
      if ((event as PopStateEvent & {hasUAVisualTransition?:boolean}).hasUAVisualTransition) this.end();
    },{signal,capture:true});
    window.addEventListener("pagehide",this.reset,{signal});
    nav.addEventListener("navigateerror",this.reset,{signal});
    return ()=>{events.abort();this.reset();};
  }

  returning(point:CalendarReading) {
    return this.pair?.point===point && !this.trip?.forward;
  }

  open(point:CalendarReading,link:HTMLAnchorElement) {
    try {
      const entry=entries()?.currentEntry;
      const route=this.route;
      const id=point.order.at(-1);
      if (!entry || !id || !route?.scope || route.screen!=="calendar" ||
          location.pathname!==home || location.search || location.hash ||
          link.pathname!==home+"/recap" || link.search!=="?interaction="+encodeURIComponent(id)) return;
      const pair={home:entry.key,book:"",scope:route.scope,id,epoch:sessionGeneration(),point};
      if (!sameDay(pair,route,pair.epoch)) return;
      this.end();
      this.pair=pair;
      this.pending=true;
      if (!allowed()) return;
      const trip=this.begin(true,0);
      trip.press=link.closest<HTMLElement>("[data-calendar]")!;
      trip.press.classList.add(styles.press);
      // Reuse the existing delayed entry progress rather than a second timer.
      trip.press.setAttribute("data-entry-pending","");
    } catch { this.reset(); }
  }

  private begin(forward:boolean,progress:number) {
    const trip:Trip={forward,progress,returnInk:Number(!forward),start:performance.now(),events:new AbortController()};
    this.trip=trip;
    const {signal}=trip.events;
    const options={signal,passive:true,capture:true};
    window.addEventListener("blur",this.end,{signal});
    document.addEventListener("freeze",this.end,{signal});
    window.addEventListener("resize",this.end,options);
    const takeOver=()=>{if (!trip.waiting) this.end();};
    for (const key of ["wheel","touchmove","keydown"] as const) window.addEventListener(key,takeOver,options);
    window.visualViewport?.addEventListener("resize",this.end,options);
    window.addEventListener("pointerdown",()=>{
      if (trip.press) this.end();
    },options);
    document.addEventListener("visibilitychange",this.end,options);
    document.fonts?.addEventListener("loadingdone",this.end,{signal});
    matchMedia(quiet).addEventListener("change",this.end,{signal});
    return trip;
  }

  sync(route:Route, ink:(id:string)=>Ink|undefined) {
    this.route=route;
    try {
      const pair=this.pair;
      if (!pair) return;
      if (!sameDay(pair,route,sessionGeneration())) return this.reset();
      const trip=this.trip;
      if (!trip) return;
      if (this.pending) {
        if (route.screen!=="calendar" || !trip.press?.isConnected) this.end();
        return;
      }
      if (!allowed() || route.screen==="other") return this.end();
      const resumed=!!trip.waiting;
      if (trip.forward) {
        if (route.screen!=="recap") return;
        if (route.requested!==pair.id || !exactBook(pair.id)) return this.end();
        if (route.selected!==pair.id) {
          if (trip.waiting || trip.stage) this.reset();
          return;
        }
        if (!route.loaded) {
          if (trip.day && !trip.waiting?.root.isConnected) {
            trip.waiting?.clear();
            trip.waiting=waitOnPaper(trip.day,ink,trip.start);
          }
          return;
        }
        trip.waiting?.clear();
        trip.waiting=undefined;
      } else {
        if (route.screen!=="calendar") return;
        if (trip.waiting) {
          this.end();
          const stack=document.querySelector<HTMLElement>("[data-calendar]");
          if (stack?.querySelector<HTMLElement>("[data-meeting]")?.dataset.meeting===pair.id) {
            stack.classList.add(styles.relax);
            const clear=()=>stack.classList.remove(styles.relax);
            // Clear on both completion and cancellation, including a live
            // change of reduced-motion preference.
            const corner=stack.querySelector("[data-moving-curl]");
            const animations=corner?.getAnimations() ?? [];
            void Promise.allSettled(animations.map(a=>a.finished)).then(clear);
          }
          return;
        }
      }
      if (trip.stage) {
        if (!trip.stage.root.isConnected) this.end();
        return;
      }
      if (trip.forward) trip.book=foldBook();
      else trip.day=calendarFace(pair.id);
      if (!trip.day || !trip.book) return this.end();
      const stage=travel(trip.day,trip.book,trip.forward,trip.events.signal,this.end,ink,resumed);
      trip.stage=stage;
      const now=performance.now();
      const slow=now-trip.start>210;
      const ms=trip.forward ? stage.compact?348:460 : stage.compact?268:352;
      const rate=slow ? Math.min(208,ms) : ms;
      const from=trip.progress;
      const inkFrom=trip.returnInk;
      // Count actual press time on fast paths. Never run ahead of layout or
      // jump to elapsed time after a slow read. Reversal reuses linear phase.
      const offset=trip.forward && !from && !slow ? Math.min(now-trip.start,ms*.09) : 0;
      const draw=(time:number)=>{
        if (this.trip!==trip) return;
        try {
          if (pair.epoch!==sessionGeneration() || document.documentElement.hasAttribute("data-session-shield") || !stage.root.isConnected) return this.reset();
          const delta=(Math.max(0,time-now)+offset)/rate;
          const back=Math.max(0,1-delta);
          const t=trip.progress=trip.forward ? Math.min(1,from+delta) :
            from===1 ? back*(.58+.42*back**3) : Math.max(0,from-delta);
          trip.returnInk=inkFrom+(Number(!trip.forward)-inkFrom)*Math.min(1,delta*6);
          stage.paint(t,trip.returnInk);
          if (t===(trip.forward?1:0)) return this.end();
          trip.raf=requestAnimationFrame(draw);
        } catch { this.end(); }
      };
      draw(now);
    } catch { this.end(); }
  }

  private releasePress(trip:Trip) {
    trip.press?.removeAttribute("data-entry-pending");
    trip.press?.classList.remove(styles.press);
    trip.press=undefined;
  }

  private end=()=>{
    const trip=this.trip;
    this.trip=undefined;
    if (!trip) return;
    trip.events.abort();
    if (trip.raf!==undefined) cancelAnimationFrame(trip.raf);
    this.releasePress(trip);
    trip.waiting?.clear();
    trip.stage?.clear();
  };
  private reset=()=>{
    this.end();
    this.pending=false;
    if (this.pair) forgetCalendar(this.pair.point);
    this.pair=undefined;
  };
}

const Context=createContext<DayPassage|null>(null);
export const useDayPassage=()=>useContext(Context);
// A single paint server survives the route boundary. The temporary flap
// references the same gradient as the calendar, without cloning any IDs.
export function PeachGradient({id}:{id:string}) {
  return <linearGradient id={id} x1="42%" y1="30%" x2="70%" y2="85%">
    <stop stopColor="#fffdf8"/><stop offset=".39" stopColor="#fff3eb"/>
    <stop offset=".75" stopColor="#f6d3c3"/><stop offset="1" stopColor="#e6b39d"/>
  </linearGradient>;
}

export function DayPassageProvider({children}:{children:ReactNode}) {
  const id=useId();
  const [passage]=useState(()=>new DayPassage("peach"+id.replace(/[^a-zA-Z0-9_-]/g,"")));
  useLayoutEffect(()=>passage.listen(),[passage]);
  return <Context.Provider value={passage}>
    {children}
    <svg aria-hidden="true" width="0" height="0" focusable="false" style={{position:"absolute"}}>
      <defs><PeachGradient id={passage.peach}/></defs>
    </svg>
  </Context.Provider>;
}
