"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState } from "react";

import type { BookHomeContext } from "./book-home";
import { forgetCalendar, readCalendar, rememberCalendar } from "./book-home-reading-state";
import { formatTimestamp } from "./companion-transcript";
import { applyCurl, exchange, type Flight, paperGeometry, reducedQuery, runFlight } from "./calendar-motion";
import { PeachGradient, useDayPassage } from "./day-passage";
import { DayFigures } from "./calendar-numerals";
import styles from "./meeting-calendar.module.css";

export type CalendarEntry = {
  id: string;
  date: string;
  title: string;
  quote?: { text: string; speaker?: string; startSeconds?: number };
  summary?: string | null;
  loading?: boolean;
  failed?: boolean;
};

export function Arrow() {
  return <svg viewBox="0 0 30 24" width="30" height="24" fill="none" aria-hidden="true">
    <path d="M2 12H27M18 3L27 12 18 21" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function PaperCurl({ id, moving }: { id: string; moving: boolean }) {
  const shared=useDayPassage()?.peach;
  const g = paperGeometry(0);
  return <svg data-moving-curl={moving ? "" : undefined} className={styles.curl}
    aria-hidden="true" viewBox="0 0 1000 400" preserveAspectRatio="none" focusable="false">
    <defs>
      {!shared && <PeachGradient id={id + "peach"}/>}
      {moving && <linearGradient id={id + "silk"} x1="39%" y1="36%" x2="55%" y2="54%">
        <stop stopColor="#eacbc0"/><stop offset=".22" stopColor="#f4ded3"/>
        <stop offset=".46" stopColor="#fff5ed"/><stop offset=".66" stopColor="#fffdf9"/>
        <stop offset=".89" stopColor="#f4ded3"/><stop offset="1" stopColor="#eacbc0"/>
      </linearGradient>}
      {moving && <clipPath id={id} clipPathUnits="objectBoundingBox">
        <path data-curve="face" d={g.face} transform="scale(.001 .0025)" />
      </clipPath>}
    </defs>
    <path data-curve="cast" d={g.cast} fill="none" stroke="#874f42" strokeWidth="11" className={styles.cast} />
    <g fill={"url(#" + (shared ?? id + "peach") + ")"}>
      <path id={id + "back"} data-curve="flap" d={g.flap} stroke="#fffcf8" strokeWidth="1.3"/>
    </g>
    {moving && <use href={"#" + id + "back"} fill={"url(#" + id + "silk)"} opacity="var(--raised,0)" />}
    <path data-curve="fold" d={g.fold} stroke="#fffcf7" strokeWidth="3" fill="none"/>
    <g opacity="var(--ridge-light,1)">
      <path data-curve="shade" d={g.shade} stroke="#bc8365" strokeOpacity=".17" strokeWidth="1.3" fill="none"/>
      <path data-curve="ridge" d={g.ridge} stroke="#fff" strokeOpacity=".98" strokeWidth="2.6" fill="none"/>
    </g>
  </svg>;
}

function calendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const weekday = "星期" + "日一二三四五六"[new Date(year, month - 1, day).getDay()];
  return { year, month, day, weekday };
}

function IndexLine({ entry, withYear }: { entry: CalendarEntry; withYear: boolean }) {
  const { year, month, day } = calendarDate(entry.date);
  return <span className={styles.line} aria-hidden="true">
    <span>{withYear && <span className={styles.year}>{year} 年 </span>}{month} 月 {String(day).padStart(2,"0")} 日</span>
    <span>{entry.failed && "暂未加载 · "}{entry.title}</span>
  </span>;
}

type Props = { book: BookHomeContext; entries: CalendarEntry[] };
export function MeetingCalendar(props: Props) {
  // Resolving the first mapping must not undo a flip made while the catalog
  // was loading. Subsequent verified identity changes reset the entire stack.
  const {book} = props;
  const person = book.verifyingPerson ? undefined : book.personKey;
  const [identity, setIdentity] = useState({ person, revision: 0 });
  if (person !== undefined && identity.person !== person) {
    setIdentity({person, revision: identity.revision + Number(identity.person !== undefined)});
  }
  return <PaperStack key={identity.revision} {...props} />;
}

function PaperStack({book, entries}: Props) {
  const key = useId().replace(/[^a-zA-Z0-9]/g, "") + "curl";
  const passage = useDayPassage();
  const root = useRef<HTMLDivElement>(null);
  const restore = useRef(readCalendar(book.scopeKey, book.personKey));
  const ids = entries.map(row => row.id);
  const [order, setOrder] = useState(() => {
    const last = restore.current?.order;
    return last && last.length === ids.length && ids.every(id => last.includes(id)) ? last : ids;
  });
  const previous = useRef(restore.current?.previous ?? -1);
  const [turn, setTurn] = useState<Flight | null>(null);
  const current = useRef<Flight | null>(null);
  const keyboardFocus = useRef(false);
  const hover = useRef(0);
  const hoverFrame = useRef(0);
  const rows = order.map(id => entries.find(row => row.id === id)!);
  const front = rows[rows.length - 1];
  const target = turn && rows[turn.slot];
  const withYear = rows.some(row => calendarDate(row.date).year !== new Date().getFullYear());

  useLayoutEffect(() => {
    // Next can publish a pushed history entry between render and the
    // layout effects. Apply that verified stack before the first paint, too.
    const pending = readCalendar(book.scopeKey, book.personKey);
    const point = restore.current ?? (pending?.preparation ? pending : null);
    if (!point || !order.length) return;
    restore.current = null;
    forgetCalendar(point);
    if (point.preparation && point.order.length === order.length && order.every(id=>point.order.includes(id))) {
      previous.current = point.previous;
      if (order.some((id,i)=>id!==point.order[i])) setOrder(point.order);
      window.scrollTo({top:point.y,behavior:"instant"});
      return;
    }
    if (point.preparation || point.order.at(-1) !== order.at(-1)) return;
    if (passage?.returning(point)) window.scrollTo({top:point.y,behavior:"instant"});
    const frame = requestAnimationFrame(() => {
      root.current?.querySelector<HTMLElement>("[data-read]")?.focus({ preventScroll: true });
      window.scrollTo({top: point.y, behavior: "instant"});
    });
    return () => cancelAnimationFrame(frame);
  }, [order,passage,book.scopeKey,book.personKey]);
  useLayoutEffect(() => {
    const node = root.current!;
    if (!turn) {
      if (keyboardFocus.current) node.querySelector<HTMLElement>("[data-retry], [data-read]")?.focus({preventScroll:true});
      keyboardFocus.current = false;
      const curl = node.querySelector<SVGSVGElement>("[data-moving-curl]")!;
      const phone = window.matchMedia?.("(max-width: 700px)");
      const still = window.matchMedia?.(reducedQuery);
      const rest = () => {
        cancelAnimationFrame(hoverFrame.current);
        hover.current = 0;
        applyCurl(curl, 0, 0, !!phone?.matches);
      };
      rest();
      phone?.addEventListener("change", rest);
      still?.addEventListener("change", rest);
      return () => {
        cancelAnimationFrame(hoverFrame.current);
        phone?.removeEventListener("change", rest);
        still?.removeEventListener("change", rest);
      };
    }
    return runFlight(node, turn, () => {
      if (current.current !== turn) return;
      const {goal, slot, keyboard} = turn;
      if (goal !== -1) {
        setOrder(old => exchange(old, slot));
        previous.current = turn.back ? -1 : slot;
      }
      // Never animate three pages at once. Replace the pending choice in
      // place, and only move the second sheet after the first has docked.
      if (goal >= 0 && goal !== slot && !window.matchMedia?.(reducedQuery).matches && !document.hidden) {
        const next = {slot: goal, goal, back:false, keyboard, startLift:0, startHover:0};
        current.current = next;
        setTurn(next);
      } else {
        if (goal >= 0 && goal !== slot) {
          setOrder(old => exchange(old, goal));
          previous.current = goal;
        }
        current.current = null;
        keyboardFocus.current = keyboard && node.contains(document.activeElement);
        setTurn(null);
      }
    });
  }, [turn, order]);

  function select(slot: number, button: HTMLButtonElement, keyboard: boolean) {
    const flight = current.current;
    if (flight) {
      flight.goal = slot !== flight.slot ? slot : flight.goal === -1 ? slot : -1;
      flight.keyboard = keyboard;
      return;
    }
    const back = previous.current === slot;
    if (window.matchMedia?.(reducedQuery).matches) {
      previous.current = back ? -1 : slot;
      keyboardFocus.current = keyboard;
      setOrder(exchange(order, slot));
      return;
    }
    const transform = getComputedStyle(button).transform;
    const next = { slot, goal:slot, back, keyboard, startHover:hover.current,
      startLift: !transform || transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42 };
    current.current = next;
    setTurn(next);
  }

  function flex(to: number) {
    if (current.current || window.matchMedia?.(reducedQuery).matches || window.matchMedia?.("(max-width: 700px)").matches) return;
    const start = performance.now(), from = hover.current;
    const svg = root.current?.querySelector<SVGSVGElement>("[data-moving-curl]");
    cancelAnimationFrame(hoverFrame.current);
    if (!svg || from === to) return;
    const tick = (now: number) => {
      const t = Math.max(0, Math.min(1, (now-start)/205));
      hover.current = to + (from-to) * (1-t)**3;
      applyCurl(svg,0,hover.current,false);
      if (t < 1) hoverFrame.current = requestAnimationFrame(tick);
    };
    hoverFrame.current = requestAnimationFrame(tick);
  }

  function face(row: CalendarEntry, upper: boolean) {
    const currentPage = row.id === front.id;
    const quote = row.quote;
    const {year,month,day,weekday} = calendarDate(row.date);
    const signature = [quote?.speaker,quote?.startSeconds != null ? formatTimestamp(quote.startSeconds) : null].filter(Boolean).join(" · ");
    return <article key={row.id} className={styles.face} data-meeting={row.id}
      aria-label={currentPage ? "当前见面" : undefined} aria-hidden={!currentPage} inert={!currentPage}
      data-peeling={turn && upper ? "" : undefined} data-beneath={turn && !upper ? "" : undefined}
      style={turn && upper ? {clipPath:"url(#" + key + ")"} : undefined}>
      <time className={styles.date} dateTime={row.date}>
        <span className={styles.month}>{withYear && <small>{year} 年 </small>}{month} 月</span>
        <span className={styles.day}><span>{day} 日</span><DayFigures day={String(day)}/><small aria-hidden="true">日</small></span>
        <span className={styles.week}>{weekday}</span>
      </time>
      <div className={styles.body}>
        <h2 title={row.title} data-length={row.title.length > 11 ? "long" : undefined}>{row.title}</h2>
        {row.failed ? <>
          <p role="alert" className={styles.fallback}>这次见面的内容暂时没能加载。</p>
          {book.onRetryHistory && <button type="button" data-retry="" className={styles.retry} onClick={e => {
            if (e.detail === 0) e.currentTarget.parentElement?.querySelector<HTMLElement>("[data-read]")?.focus({preventScroll:true});
            book.onRetryHistory?.();
          }}>
            重新读取 <Arrow />
          </button>}
        </> : quote ? <>
          <blockquote title={quote.text}>{quote.text}</blockquote>
          {signature && <p className={styles.credit}>{signature}</p>}
        </> : row.loading
          ? <p role="status" className={styles.fallback}>正在读取这次复盘的摘要…</p>
          : <p className={styles.fallback} title={row.summary || undefined}>{row.summary || "暂无可展示的原话"}</p>}
        <Link className={styles.read} href={book.href("/date-companion/a/recap?interaction=" + encodeURIComponent(row.id))}
          aria-label={"翻开复盘：" + row.title} data-read="" prefetch={false}
          onPointerEnter={e => {if (e.pointerType==="mouse") flex(1);}} onPointerLeave={()=>flex(0)}
          onClick={event => {
            if (current.current) {event.preventDefault();return;}
            if (event.button===0 && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && book.scopeKey) {
              const point={scopeKey:book.scopeKey,personKey:book.personKey,order,previous:previous.current,y:window.scrollY};
              rememberCalendar(point);
              if (!row.failed) passage?.open(point,event.currentTarget);
            }
          }}>翻开复盘 <Arrow /></Link>
      </div>
      {turn && !upper && <PaperCurl id={key+"base"} moving={false} />}
    </article>;
  }
  return <div ref={root} className={styles.stack} data-calendar="" data-previous={previous.current} data-years={withYear || undefined}
    data-turn={turn ? turn.back ? "cover" : "peel" : undefined}
    data-depth={turn?.slot === 0 && order.length === 3 ? "violet" : "peach"}>
    {rows.slice(0,-1).map((row,i)=>{
      const exchanging = turn?.slot === i;
      const index = exchanging ? front : row;
      return <button type="button" className={styles.slip} key={i} data-calendar-slot={i}
        data-layer={i===0 && order.length===3 ? "back" : "middle"} data-active={exchanging || undefined}
        data-record={index.id} title={index.title} aria-label={"预览 " + index.date + " " + index.title + (index.failed ? "，暂未加载" : "")}
        onClick={e => select(i,e.currentTarget,e.detail===0)}>
        <IndexLine entry={exchanging && turn.back ? front : row} withYear={withYear}/>
        {exchanging && <IndexLine entry={turn.back ? row : front} withYear={withYear}/>}
        <Arrow />
      </button>;
    })}
    <div className={styles.binder}>
      <div className={styles.front} data-home-history="" data-interaction-id={front?.id}>
        {front ? <>
          {face(front, !turn?.back)}
          {target && face(target, !!turn?.back)}
        </> : <div className={styles.blank}>
          <h2>{book.historyStatus === "error" ? "上次的复盘暂时未能读取" : book.historyStatus === "loading" ? "正在翻找上次的复盘…" : book.lastSaved ? "暂时没有可预览的见面内容" : "还没有已保存的复盘"}</h2>
          {book.historyStatus === "ready" && !book.lastSaved && <p>上传录音，整理并确认这次相处后，就能在这里回看。</p>}
        </div>}
        <PaperCurl id={key} moving />
        <span className={styles.corner} data-paper-tip="" aria-hidden="true" onPointerEnter={e=>{if(e.pointerType==="mouse")flex(1);}} onPointerLeave={()=>flex(0)}/>
      </div>
    </div>
    <span className={styles.live} aria-live="polite" aria-atomic="true">{!turn && front && "当前见面，" + front.date + "，" + front.title}</span>
  </div>;
}
