"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { sessionGeneration } from "@/lib/client/session-change";
import { measureHeader, moveHeader, type Header } from "./notebook-paper";
import { measurePage, paintPaper, letterpress, PaperSurfaces, pages, type Desks } from "./person-paper";
import { durationOf, pairOf, peoplePage, travel, type Page, type Pair, type Place } from "./person-passage-model";
import { bookEntries, landPage, leavePage, permitPoints } from "./person-turn-point";

type Route = {scope?:string; page?:Page; id:string|null; current?:string|null; people:readonly {id:string}[]};
type Change = Event & {from?: {key:string; url?:string; index:number}; navigationType?:string};
type Trip = {
  pair:Pair; from:Place; to:Place; origin:string; key:string; phase:number; start:number; scope:string;
  small:boolean; desks:Desks; header:Header; line:number; events:AbortController;
  press?:ReturnType<typeof letterpress>; ready?:boolean; waiting?:number; hop?:string;
};
const quiet = "(prefers-reduced-motion:reduce), (forced-colors:active)";
const shield = () => document.documentElement.hasAttribute("data-session-shield");
const mast = () => document.querySelector<HTMLElement>("main[data-screen] > :first-child");
const arrival = () => document.documentElement;
function clearLift() {
  const node = document.querySelector<HTMLElement>("[data-at-card]");
  if (!node) return;
  node.style.removeProperty("translate");
  node.style.removeProperty("rotate");
  node.removeAttribute("data-at-card");
}

// One controller in the session layout. The catch-all route changes underneath
// it. History owns destinations. There is no router interception or second reader.
class PersonPassage {
  private route?:Route;
  private epoch = -1;
  private trip?:Trip;
  private frame = 0;
  private stage?:HTMLElement;
  private returnTo?:{person:string; index:string; folio:string};
  constructor(private mount:(on:boolean)=>void) {}

  listen() {
    const nav = bookEntries();
    if (!nav?.currentEntry || !window.matchMedia) return;
    const events = new AbortController();
    const {signal} = events;
    // Traversal can spend a frame in the router before the entry changes.
    // Park the sampled pose for this particular return, never block navigation.
    nav.addEventListener("navigate",(event:Event)=>{
      const navigation = event as Event & {navigationType?:string;destination?:{key?:string};signal?:AbortSignal};
      const pending = this.trip;
      if (pending && navigation.navigationType==="traverse" && navigation.destination?.key===pending.origin) {
        cancelAnimationFrame(this.frame);
        navigation.signal?.addEventListener("abort",this.stop,{once:true,signal:pending.events.signal});
      }
    },{signal});
    nav.addEventListener("currententrychange", (e:Change) => {
      try { this.change(e); } catch { this.stop(); }
    },{signal});
    window.addEventListener("popstate",e=>{
      if ((e as PopStateEvent & {hasUAVisualTransition?:boolean}).hasUAVisualTransition) this.stop();
    },{capture:true,signal});
    window.addEventListener("pagehide",this.reset,{signal});
    return () => {events.abort();this.reset();};
  }
  private reset = () => {
    this.stop();
    permitPoints();
    this.returnTo = undefined;
    this.route = undefined;
  };
  private change(e:Change) {
    const nav = bookEntries(), here = nav?.currentEntry, prev = e.from, route = this.route;
    if (!prev?.url || !here || !nav || !route?.scope || this.epoch !== sessionGeneration() || shield()) return this.reset();
    const sole = route.people.length === 1 && route.current === route.people[0].id ? route.current : null;
    const from = peoplePage(new URL(prev.url),sole), to = peoplePage(new URL(location.href),sole);
    const old = this.trip;
    if (prev.key === here.key) {
      if (old && (old.to.page !== to?.page || old.to.id !== to.id)) this.stop();
      return;
    }
    const pair = pairOf(from,to,route.people);
    const reverse = !!(old && pair && old.key === prev.key && old.pair.id === pair.id && old.from.page===to?.page && old.to.page===from?.page);
    const header = measureHeader();
    const line = mast()?.getBoundingClientRect().bottom ?? 0;
    this.stop();
    if (!from || !to || !pair || !reverse && (from.page !== route.page || from.id !== route.id)) return;
    if (Math.abs(prev.index-here.index)>1) {
      const between = nav.entries().slice(Math.min(prev.index,here.index)+1,Math.max(prev.index,here.index));
      if (between.some(entry=>!entry.url || peoplePage(new URL(entry.url))?.id !== pair.id)) return;
    }
    if (from.page !== "deck" && (!reverse || old?.ready)) leavePage(prev.key,from.page);
    if (from.page === "folio" && to.page === "index") this.returnTo={person:pair.id,index:here.key,folio:prev.key};
    const desks = reverse ? old!.desks : {};
    const animate = !document.hidden && !matchMedia(quiet).matches && (reverse || measurePage(from.page,pair,desks));
    const trip:Trip = {pair,from,to,origin:prev.key,key:here.key,scope:route.scope,header,line,desks,
      small:matchMedia("(max-width:920px),(max-height:540px)").matches,
      start:performance.now(),phase:reverse ? old!.phase : pair.forward ? 0 : 1,
      hop:from.page==="index" && to.page==="folio" && this.returnTo?.person===pair.id && this.returnTo.index===prev.key ? this.returnTo.folio : undefined,events:new AbortController()};
    this.trip = trip;
    const {signal} = trip.events;
    const takeover = (e:PointerEvent | KeyboardEvent) => {
      // Browser history and the real return links reverse the same passage.
      if ("button" in e && (e.button===3 || e.button===4)) return;
      if ("key" in e && ((e.altKey || e.metaKey) && ["ArrowLeft","ArrowRight","[","]"].includes(e.key) ||
        ["Alt","Meta","Control","Shift"].includes(e.key))) return;
      if (e.target instanceof Element && e.target.closest(".folio-back,.ix-back") &&
        ("button" in e || e.key==="Enter")) return;
      this.stop();
    };
    window.addEventListener("pointerdown",takeover,{capture:true,signal});
    window.addEventListener("keydown",takeover,{capture:true,signal});
    for (const type of ["wheel","touchmove","resize","visibilitychange"]) {
      window.addEventListener(type,this.stop,{capture:true,passive:true,signal});
    }
    // Losing the departed link is part of a normal navigation. Only a
    // window blur should discard the movement.
    window.addEventListener("blur",this.stop,{signal});
    const viewport = window.visualViewport;
    if (viewport) {
      const {height,scale} = viewport;
      viewport.addEventListener("resize",()=>{
        if (Math.abs(height-viewport.height)>1 || scale!==viewport.scale) this.stop();
      },{signal});
    }
    if (!animate) return;
    const observer = new MutationObserver(()=>{ if (shield()) this.reset(); });
    observer.observe(arrival(),{attributes:true,attributeFilter:["data-session-shield"]});
    signal.addEventListener("abort",()=>observer.disconnect());
    matchMedia(quiet).addEventListener("change",this.stop,{signal});
    arrival().dataset.arriving = to.page;
    trip.waiting = window.setTimeout(()=>{
      if (this.trip !== trip || trip.ready || !this.stage) return;
      this.stage.querySelector(".pp-wait")!.textContent = "正在读取…";
    },200);
    // Next changes history in an insertion effect. Request the React host
    // from its layout commit (or the following microtask for traversal).
    queueMicrotask(()=>{ if (trip === this.trip && !this.stage) this.mount(true); });
    if (this.stage) this.attach(this.stage);
  }

  attach(stage?:HTMLElement) {
    this.stage = stage;
    const trip=this.trip;
    if (!stage || !trip) return;
    delete stage.dataset.ms;
    stage.dataset.direction = trip.pair.path+(trip.pair.forward?"-open":"-close");
    stage.style.cssText = "";
    stage.querySelector(".pp-wait")!.textContent="";
    this.draw(trip);
  }
  sync(route:Route) {
    if (this.epoch !== sessionGeneration() || this.route?.scope !== route.scope) this.reset();
    this.epoch = sessionGeneration();
    this.route = route;
    permitPoints(route.scope);
    const trip = this.trip;
    if (!trip) return;
    if (shield() || trip.scope !== route.scope || !route.people.some(x=>x.id===trip.pair.id) ||
        trip.desks.deck && trip.desks.deck.band !== (trip.pair.id===route.current)) return this.reset();
    if (route.page !== trip.to.page || route.id !== trip.to.id) {
      // A traversal can arrive before React has released the outgoing route.
      if (route.page !== trip.from.page || route.id !== trip.from.id) this.stop();
      return;
    }
    if (trip.ready) return;
    try {
      if (!this.stage && arrival().hasAttribute("data-arriving")) this.mount(true);
      const page = route.page;
      const root = document.querySelector(pages[page]);
      const status = root?.closest<HTMLElement>("[data-flight-status]")?.dataset.flightStatus;
      if (status==="pending") {
        if (trip.desks.deck && page === "folio" && root && arrival().hasAttribute("data-arriving")) {
          const h = root.querySelector<HTMLElement>(".folio-name h1");
          if (h && !h.hasAttribute("data-at-card")) {
            const r = h.getBoundingClientRect(), src = trip.desks.deck.name;
            if (src && Math.abs(src.x-r.x)<innerWidth*.4 && src.y>0 && r.height<parseFloat(getComputedStyle(h).lineHeight)*1.25) {
              h.setAttribute("data-at-card","");
              h.style.translate = (src.x-r.x)+"px "+(src.y-r.y)+"px";
              h.style.rotate = trip.desks.deck.angle+"deg";
              trip.events.signal.addEventListener("abort",clearLift);
            }
          }
        }
        return;
      }
      clearLift();
      if (!root || page!=="deck" && status!=="ready") return this.stop();
      if (page!=="deck") landPage(page,trip.key,trip.hop);
      if (!arrival().hasAttribute("data-arriving") || !measurePage(page,trip.pair,trip.desks)) return this.stop();
      if (trip.desks.deck && trip.desks.deck.band !== (trip.pair.id===route.current)) return this.stop();
      trip.ready = true;
      if (this.stage) this.draw(trip);
    } catch { this.stop(); }
  }

  private draw(trip:Trip) {
    try {
      const stage = this.stage!;
      cancelAnimationFrame(this.frame);
      const {pair,events,small} = trip;
      const ready = trip.ready;
      const start = performance.now(), initial = trip.phase;
      const normal = durationOf(pair,small);
      const duration = ready && start-trip.start > 360 ? Math.min(normal,small?205:282) : normal;
      const paint = paintPaper(stage,trip.desks,pair,small);
      if (ready) {
        clearTimeout(trip.waiting);
        stage.querySelector(".pp-wait")!.textContent="";
        trip.press = letterpress(stage,trip.desks,trip.to.page,pair,small);
        delete arrival().dataset.arriving;
        stage.dataset.ms = String(duration);
        const target = mast();
        moveHeader(trip.header,events.signal);
        const dy=target && trip.line-target.getBoundingClientRect().bottom;
        if (target && dy && Math.abs(dy)<28 && target.animate) {
          const line=target.animate([{translate:"0 "+dy+"px"},{translate:"0 0"}],
            {pseudoElement:"::after",duration:180,easing:"cubic-bezier(.22,.68,.26,1)"});
          events.signal.addEventListener("abort",()=>line.cancel());
        }
      }
      const tick = (now:number) => {
        if (this.trip !== trip) return;
        try {
          if (shield() || this.epoch !== sessionGeneration()) return this.reset();
          const p = travel(initial,pair.forward,now-start,duration);
          const limit = pair.forward ? Math.max(initial,.105) : Math.min(initial,.94);
          const phase = ready ? p : pair.forward ? Math.min(limit,p) : Math.max(limit,p);
          trip.phase=phase;
          paint(phase);
          trip.press?.paint(phase);
          if (ready && phase===(pair.forward?1:0)) return this.stop();
          if (ready || phase!==limit) this.frame=requestAnimationFrame(tick);
        } catch { this.stop(); }
      };
      tick(start);
    } catch { this.stop(); }
  }
  private stop = () => {
    const trip=this.trip;
    if (!trip) return;
    this.trip=undefined;
    clearTimeout(trip.waiting);
    cancelAnimationFrame(this.frame);
    trip.events.abort();
    trip.press?.clear();
    delete arrival().dataset.arriving;
    if (this.stage) this.stage.style.display="none";
    queueMicrotask(()=>{ if (!this.trip || !arrival().hasAttribute("data-arriving") && !this.trip.ready) this.mount(false); });
  };
}

const Passage = createContext<PersonPassage|null>(null);
export const usePersonPassage=()=>useContext(Passage);
export function PersonPassageProvider({children}:{children:ReactNode}) {
  const [on,mount]=useState(false);
  const [owner]=useState(()=>new PersonPassage(mount));
  const stage=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>owner.listen(),[owner]);
  useLayoutEffect(()=>{
    owner.attach(stage.current ?? undefined);
    return ()=>owner.attach();
  },[on,owner]);
  return <Passage.Provider value={owner}>{children}
    {on && <div ref={stage} data-person-passage="" aria-hidden="true" inert><PaperSurfaces/></div>}
  </Passage.Provider>;
}
