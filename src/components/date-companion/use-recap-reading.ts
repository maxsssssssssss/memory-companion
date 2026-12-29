"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRecapMotion, type Passage } from "./recap-motion";
import {
  findInRecap, nearestRow, nextSection, readPosition, savePosition,
  type Chapter, type Position, type ReadingPoint, type Section,
} from "./recap-index";

type Target = {type:"reading"|"segment"|"search"|"entry"|"editor"|"section"; id?:string; top?:number; focus?:boolean};

// DOM order is reading order. Only probe logarithmically many rows, including
// when there are hundreds of items or one expanded item fills the viewport.
function firstAfter(list:HTMLCollection, y:number) {
  let a = 0, b = list.length;
  while (a < b) {
    const middle = (a + b) >>> 1;
    if (list[middle].getBoundingClientRect().top <= y) a = middle + 1;
    else b = middle;
  }
  return a;
}

function viewport(scroll:HTMLElement) {
  const rect = scroll.getBoundingClientRect();
  const style = getComputedStyle(scroll);
  const single = style.overflowY === "visible";
  const header = scroll.previousElementSibling as HTMLElement;
  const search = single && scroll.closest("[data-reader]")?.querySelector<HTMLElement>('[role="search"]');
  return {
    single,
    above:!single && scroll.scrollTop > 1,
    below:!single && scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop > 1,
    fadeTop:parseFloat(style.getPropertyValue("--fade-top")) || 0,
    fadeBottom:parseFloat(style.getPropertyValue("--fade-bottom")) || 0,
    top:single ? (search ? search.parentElement!.offsetHeight : header.offsetHeight)+3 : rect.top,
    bottom:single ? window.innerHeight : rect.bottom
  };
}

function shift(scroll:HTMLElement,delta:number) {
  if (Math.abs(delta) < 0.75) return;
  if (viewport(scroll).single) window.scrollBy({top:delta,behavior:"instant"});
  else scroll.scrollTop += delta;
}

// Keep explicitly targeted text and its focus outline out of the paper edge.
// Never adjust a manual scroll. Tall quotes use the matched line itself.
function reveal(scroll:HTMLElement, target:Element) {
  const view = viewport(scroll);
  const top = view.top + view.fadeTop + 5;
  const bottom = view.bottom - view.fadeBottom - 5;
  const line = target.closest("[data-book-source]") ?? target;
  const box = line.getBoundingClientRect();
  const bounds = box.height <= bottom-top ? box : target.getBoundingClientRect();
  if (bounds.top < top || bounds.height > bottom-top) shift(scroll,bounds.top-top);
  else if (bounds.bottom > bottom) shift(scroll,bounds.bottom-bottom);
}

function snapshot(scroll:HTMLElement, view=viewport(scroll)):ReadingPoint | undefined {
  const list = scroll.firstElementChild?.children;
  if (!list?.length) return;
  const {top} = view;
  const i = Math.max(0,firstAfter(list,top+1)-1);
  const item = list[i] as HTMLElement;
  const notes = item.querySelector("[data-sources]")?.children;
  const line = notes?.length ? notes[firstAfter(notes,top+1)-1] as HTMLElement | undefined : undefined;
  const source = line && line.getBoundingClientRect().bottom > top ? line : null;
  const offset = (source || item).getBoundingClientRect().top - top;
  const focused = document.activeElement;
  return {
    id:item.dataset.bookItem!, before:list[i-1]?.getAttribute("data-book-item") ?? undefined,
    after:list[i+1]?.getAttribute("data-book-item") ?? undefined,
    offset,
    source:source?.dataset.bookSource,
    focus:focused instanceof HTMLElement && item.contains(focused) ? focused.dataset.readingFocus : undefined
  };
}

function findItem(scroll:HTMLElement,id:string) {
  return Array.from(scroll.firstElementChild?.children ?? []).find(n => n.getAttribute("data-book-item") === id) as HTMLElement | undefined;
}
function restore(scroll:HTMLElement, section:Section, point:ReadingPoint, focus=false) {
  const row = nearestRow(section.rows,point);
  const item = findItem(scroll,row.item.id);
  if (!item) return;
  const note = point.source && Array.from(item.querySelectorAll<HTMLElement>("[data-book-source]"))
    .find(el => el.dataset.bookSource === point.source);
  const target = note || item;
  const offset = point.id === row.item.id && (!point.source || note) ? point.offset : 0;
  shift(scroll,target.getBoundingClientRect().top-viewport(scroll).top-offset);
  if (focus && point.focus && document.activeElement === document.body && !document.querySelector("dialog[open]")) {
    const control = Array.from(item.querySelectorAll<HTMLElement>("[data-reading-focus]")).find(el => el.dataset.readingFocus === point.focus);
    control?.focus({preventScroll:true});
  }
  return target;
}

export function useRecapReading(
  sections:Section[], groups:readonly {kind:Chapter}[], scope:string|undefined, record:string, segment?:string|null
) {
  function locateSegment(id:string) {
    for (const {kind,rows} of sections) for (const {item} of rows) {
      const source=item.sources.find(s=>s.segmentIds.includes(id));
      if (source) return {chapter:kind,points:{[kind]:{id:item.id,source:source.id,offset:0}},open:new Set([item.id])};
    }
  }
  const [position,setPosition] = useState<Position>(() => {
    const saved = readPosition(scope,record);
    const target = segment && locateSegment(segment);
    if (target) return target;
    const available = new Set(sections.flatMap(s => s.rows.map(r => r.item.id)));
    return {chapter:saved?.chapter ?? sections[0].kind, points:{...saved?.points},
      open:new Set(Array.from(saved?.open ?? []).filter(id=>available.has(id)))};
  });
  const section = nextSection(sections,position.chapter,groups);
  const kind = section.kind;
  const area = useRef<HTMLDivElement>(null);
  const counter = useRef<HTMLOutputElement>(null);
  const request = useRef<Target|null>({type:segment ? "segment":"reading",focus:!segment});
  const baseline = useRef<Position|null>(null);
  const [query,setQuery] = useState("");
  const [cursor,setCursor] = useState(0);
  const hits = useMemo(()=>findInRecap(sections,query),[sections,query]);
  const hit = hits[cursor] || hits[0];
  const latest = useRef<ReadingPoint | undefined>(undefined);

  const [passage,show]=useState<Passage|null>(null);
  const motion=useMemo(()=>createRecapMotion(show),[scope,record]);
  useLayoutEffect(()=>()=>motion.stop(true),[motion]);

  const previousSegment=useRef(segment);
  useLayoutEffect(()=>{
    if (previousSegment.current===segment) return;
    previousSegment.current=segment;
    const target=segment && locateSegment(segment);
    if (target) {
      baseline.current=null;
      request.current={type:"segment"};
      setQuery("");
      setPosition(target);
    }
  },[segment,sections]);

  function capture(): Position {
    const point = area.current && snapshot(area.current);
    return {...position,chapter:kind,points:point ? {...position.points,[kind]:point} : position.points};
  }

  function select(chapter:Chapter, jump=false) {
    if (passage?.kind==="notes") motion.stop();
    const scroll=area.current;
    if (jump && scroll && !viewport(scroll).single) motion.stop();
    else if (scroll && chapter!==kind) {
      const view=viewport(scroll);
      const list=scroll.firstElementChild!;
      const first=Math.max(0,firstAfter(list.children,view.top-16)-1);
      const last=firstAfter(list.children,view.bottom+16);
      motion.prepareTurn(scroll,kind,chapter,view.single,{
        first,last,offset:list.children[first].getBoundingClientRect().top-view.top-(parseFloat(getComputedStyle(list).paddingTop)||0)+(parseFloat(getComputedStyle(list.children[first]).borderTopWidth)||0),
        top:scroll.getBoundingClientRect().top-scroll.parentElement!.getBoundingClientRect().top,height:scroll.getBoundingClientRect().height,
        count:counter.current?.textContent ?? "",above:view.above,below:view.below,clear:scroll.hasAttribute("data-clear-end")
      });
    }
    const saved = capture();
    request.current = {type:jump ? "section" : "reading"};
    setPosition({...saved,chapter});
  }

  function toggle(id:string,pointer:boolean) {
    const open = new Set(position.open);
    if (open.has(id)) open.delete(id); else open.add(id);
    const target = area.current && findItem(area.current,id);
    const scroll=area.current;
    if (scroll && target) {
      const view=viewport(scroll);
      if (!open.has(id) && target.querySelector("[data-reveal]")?.contains(document.activeElement)) {
        target.querySelector<HTMLElement>('[data-reading-focus="notes"]')?.focus({preventScroll:true});
      }
      if (!pointer) motion.stop();
      else motion.prepareNotes(scroll,target,open.has(id),view.single,
        view.top+view.fadeTop+3,view.bottom-6);
    }
    request.current = {type:"entry",id,top:target?.getBoundingClientRect().top};
    setPosition({...position,open});
  }

  function locateEditor(id:string) {
    const owner = sections.find(s => s.rows.some(row => row.item.id === id));
    if (!owner) return;
    request.current = {type:"editor",id};
    setPosition({...capture(),chapter:owner.kind});
  }

  function beginSearch() {
    motion.stop();
    baseline.current=capture();
  }

  function search(term:string,index=0,closing=false) {
    if (!term.trim()) {
      setQuery(term);
      setCursor(0);
      if (baseline.current) {
        request.current = {type:"reading"};
        setPosition({...baseline.current});
        if (closing) baseline.current = null;
      }
      return;
    }
    if (!baseline.current) baseline.current = capture();
    const results = term === query ? hits : findInRecap(sections,term);
    const next = results.length ? (index + results.length)%results.length : 0;
    setQuery(term);
    setCursor(next);
    const result = results[next];
    if (!result) return;
    const saved = capture();
    const open = new Set(saved.open);
    if (result.source) open.add(result.id);
    request.current = {type:"search"};
    setPosition({...saved, chapter:result.kind, open});
  }

  // A live scroll listener updates only the counter and the entry-relative
  // bookmark. No React update, storage, network or write-back on scroll.
  useLayoutEffect(()=>{
    const scroll = area.current;
    const output = counter.current;
    if (!scroll || !output) return;
    if (motion.active()) motion.stop();
    const list = scroll.firstElementChild!;
    const update = () => {
      if (motion.movingPages()) return;
      const view = viewport(scroll);
      const rows = list.children;
      let n = Math.max(1,firstAfter(rows,view.bottom-1));
      const row=rows[n-1];
      const heading=row?.querySelector("h4");
      const title=heading?.getBoundingClientRect();
      // If a whole paragraph or note lands exactly on the trim, only shade
      // the gutter beneath it. Probe the boundary item, never the whole list.
      let clearEnd=false;
      if (view.below && heading && view.fadeBottom) {
        const end=heading.parentElement!.getBoundingClientRect().bottom;
        const fits=(y:number)=>y<=view.bottom+1 && y>=view.bottom-view.fadeBottom;
        const paper=end<view.bottom-view.fadeBottom && row.querySelector("[data-sources]")?.parentElement;
        clearEnd=fits(end) || !!paper && fits(paper.getBoundingClientRect().bottom);
      }
      const bottom=view.bottom-(view.below && !clearEnd ? view.fadeBottom : 0);
      // Count clear headings, retaining the owner while a long quote scrolls.
      if (title && n > 1 && title.top > view.top && title.bottom > bottom+1) n--;
      const label = n+" / "+rows.length;
      latest.current = snapshot(scroll,view);
      scroll.toggleAttribute("data-above",view.above);
      scroll.toggleAttribute("data-below",view.below);
      scroll.toggleAttribute("data-clear-end",clearEnd);
      if (output.textContent !== label) output.textContent = label;
    };
    const action = request.current;
    request.current = null;
    const point = position.points[kind];
    if (action?.type === "reading" || action?.type === "section" || action?.type==="segment") {
      if (point) {
        const target = restore(scroll,section,point,action.focus);
        if (action.type==="segment" && target) reveal(scroll,target);
      }
      else if (viewport(scroll).single && !action.focus) {
        shift(scroll,scroll.getBoundingClientRect().top-viewport(scroll).top);
      }
      else scroll.scrollTop = 0;
      if (action.type === "section") scroll.focus({preventScroll:true});
    } else if (action?.type === "search") {
      const match = scroll.closest("section")?.querySelector("mark") ?? list.firstElementChild;
      if (match && list.contains(match)) reveal(scroll,match);
      else if (match && viewport(scroll).single) shift(scroll,match.getBoundingClientRect().top-viewport(scroll).top-5);
    } else if (action?.id) {
      const item = findItem(scroll,action.id);
      if (item && action.type === "editor") {
        const target = item.querySelector("textarea") || item.querySelector("button");
        target?.focus({preventScroll:true});
        target?.scrollIntoView?.({block:"nearest",behavior:"instant"});
      } else if (item && action.top !== undefined) {
        shift(scroll,item.getBoundingClientRect().top-action.top);
      }
    } else if (latest.current && !(document.activeElement instanceof HTMLTextAreaElement && scroll.contains(document.activeElement))) {
      restore(scroll,section,latest.current);
    }
    update();
    motion.play(scroll,update);
    if (motion.active() && !motion.movingPages()) update();
    let measured=false;
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(()=>{
      if (motion.active()) { update(); return; }
      if (measured && latest.current && !document.querySelector("dialog[open]")) restore(scroll,section,latest.current);
      measured=true;
      update();
    }) : null;
    observer?.observe(list);
    observer?.observe(scroll);
    // A dialog gives focus back with preventScroll. Only a new keyboard
    // navigation may move the reading point, not that restoration.
    let tabbing=false;
    const onKey=(event:KeyboardEvent)=>{tabbing=event.key==="Tab";};
    const onFocus=(event:FocusEvent)=>{
      const target=event.target;
      if (tabbing && target instanceof HTMLElement && list.contains(target)) reveal(scroll,target);
      tabbing=false;
    };
    document.addEventListener("keydown",onKey,true);
    document.addEventListener("focusin",onFocus,true);
    scroll.addEventListener("scroll",update,{passive:true});
    window.addEventListener("scroll",update,{passive:true});
    return ()=>{
      observer?.disconnect();
      document.removeEventListener("keydown",onKey,true);
      document.removeEventListener("focusin",onFocus,true);
      scroll.removeEventListener("scroll",update);
      window.removeEventListener("scroll",update);
      const last = latest.current;
      savePosition(scope,record,baseline.current ?? {...position,chapter:kind,
        points:last ? {...position.points,[kind]:last} : position.points});
    };
  },[kind,position,record,scope,section]);

  return {area,counter,passage,section,select,toggle,beginSearch,locateEditor,open:position.open,query,hits,hit,cursor,search};
}
