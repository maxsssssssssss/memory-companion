"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { DateCompanionSessionValue } from "@/lib/client/date-companion-session";
import { sessionGeneration } from "@/lib/client/session-change";
import { confirmedDirectory, currentScrapbookPerson, personIdentities } from "./companion-person-scrapbook-model";
import { rememberSettings } from "./people-settings-path";
import "./person-directory.css";

type DirectoryProps = {
  session: DateCompanionSessionValue;
  accountId: string;
  relationshipId: string | null;
  personHref: (id: string) => string;
  managementHref: (kind: "people" | "privacy") => string;
};

const normalize = (text: string) => text.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
const plain = (event: MouseEvent) => !event.defaultPrevented && event.button === 0 &&
  !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

// Only the position and verified identity travel with a history entry. The
// existing q parameter is the sole source of the filter on Back / Forward.
type Place = { scope: string; id: string; top: number; unfiltered: number };
const directoryScope = (account: string, relationship: string | null) =>
  JSON.stringify([account, relationship, sessionGeneration()]);
type DirectoryEntries = { currentEntry?: { index: number; key: string }; entries(): { key: string; url?: string | null }[] };
const navigationEntries = () => (window as Window & { navigation?: DirectoryEntries }).navigation;
let departure: { key: string; scope: string; id: string } | undefined;

export function returnToDirectory(event: MouseEvent, account: string, relationship: string | null, id: string) {
  if (!plain(event) || !departure || departure.scope !== directoryScope(account, relationship) || id !== departure.id) return;
  const entries = navigationEntries();
  const end = entries?.currentEntry?.index;
  if (!entries || !end) return;
  const key = departure.key;
  const stack = entries.entries();
  const start = stack.findIndex(item => item.key === key);
  // An archive or a source opened on the same profile can add history entries.
  // Never traverse an unrelated page or a different person's profile.
  if (start < 0 || start >= end || !stack.slice(start + 1, end).every(item =>
    item.url && new URL(item.url).pathname === location.pathname)) return;
  event.preventDefault();
  history.go(start - end);
}

function useDirectorySearch(scope: string) {
  const raw = useSearchParams()?.get("q") ?? "";
  const owner = typeof window === "undefined" ? null : history.state?.directoryScope ?? history.state?.directoryPlace?.scope;
  const query = owner && owner !== scope ? "" : raw;
  const [draft, setDraft] = useState(query);
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);
  const unfiltered = useRef(0);
  const spots = useRef(new Map<string, number>());
  useLayoutEffect(()=>{
    const host=root.current;
    if (!host || host.dataset.density==="many" || !window.matchMedia ||
        matchMedia("(prefers-reduced-motion:reduce), (forced-colors:active)").matches) return;
    const origins = spots.current;
    spots.current = new Map();
    const motions:Animation[]=[];
    const links=Array.from(host.querySelectorAll<HTMLElement>("[data-card-id]"), card=>({card,box:card.getBoundingClientRect()}));
    for (const {card,box} of links) {
      const id=card.dataset.cardId!;
      const old=origins.get(id);
      spots.current.set(id,box.x);
      if (old==null || Math.abs(old-box.x)<2 || box.bottom<0 || box.y>innerHeight || !card.animate) continue;
      const x=Math.sign(old-box.x)*Math.min(12,Math.abs(old-box.x));
      motions.push(card.animate([{translate:x+"px 0"},{translate:"0 0"}],{duration:150,easing:"cubic-bezier(.2,.75,.25,1)"}));
    }
    return ()=>motions.forEach(a=>a.cancel());
  },[query]);
  const clearing = useRef(false);

  useLayoutEffect(() => {
    if (!composing.current) setDraft(query);
    if (clearing.current && !query) {
      clearing.current = false;
      window.scrollTo({ top: unfiltered.current, behavior: "instant" });
    }
  }, [query]);

  useLayoutEffect(() => {
    if (raw && !owner) history.replaceState({ ...history.state, directoryScope: scope }, "");
    if (owner && owner !== scope) {
      const url = new URL(location.href);
      url.searchParams.delete("q");
      history.replaceState(null, "", url);
      return;
    }
  }, [owner, raw, scope]);

  useLayoutEffect(() => {
    const place = history.state?.directoryPlace as Place | undefined;
    if (!place || place.scope !== scope || !Number.isFinite(place.top)) return;
    const card = Array.from(root.current!.querySelectorAll<HTMLAnchorElement>("[data-card-id]"))
      .find(link => link.dataset.cardId === place.id);
    if (!card) return;
    unfiltered.current = place.unfiltered;
    card.focus({ preventScroll: true });
    const top = place.top > -card.offsetHeight && place.top < innerHeight ? place.top : 0;
    window.scrollBy({ top: card.getBoundingClientRect().top - top, behavior: "instant" });
  }, [scope]);

  function remember(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (!plain(event)) return;
    const top = event.currentTarget.getBoundingClientRect().top;
    const point: Place = { scope, id, top, unfiltered: unfiltered.current };
    history.replaceState({ ...history.state, directoryPlace: point }, "");
    const key = navigationEntries()?.currentEntry?.key;
    departure = key ? { scope, id, key } : undefined;
  }

  function change(value: string) {
    setDraft(value);
    if (composing.current || value === query) return;
    const url = new URL(location.href);
    if (!query) unfiltered.current = scrollY;
    clearing.current = !value;
    if (value) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
    history.replaceState(value ? { directoryScope: scope } : null, "", url);
  }
  return { root, input, composing, draft, query, remember, change,
    clear() { composing.current = false; change(""); input.current?.focus(); } };
}

const directoryDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
});
function confirmationDate(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return;
  return directoryDate.format(new Date(value));
}

// Fit the printed name, leaving the upper right quadrant for the dry stamp.
// Only the visual short form is abbreviated; the native link names the person.
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const letters = (name: string) => graphemes ? Array.from(graphemes.segment(name), x => x.segment) : Array.from(name);
function inscription(name: string) {
  const units = letters(name);
  const weight = (s: string) => /\p{Extended_Pictographic}/u.test(s) ? 1.65 : /^[WMmw]$/u.test(s) ? 1.05 :
    /^[a-z0-9]$/u.test(s) ? .64 : /\s/u.test(s) ? .34 : 1;
  const length = units.reduce((sum, s) => sum + weight(s), 0);
  if (length <= 13.6) return { size: length <= 3 ? "large" : length <= 4.2 ? "medium" : length <= 8 ? "two" : "small", text: name };
  // Fit each end separately so multi-codepoint emoji are never cut or repeated.
  function end(fromTail: boolean) {
    let width = 0, count = 0;
    for (const unit of fromTail ? [...units].reverse() : units) {
      width += weight(unit);
      if (width > 6) break;
      count++;
    }
    return (fromTail ? units.slice(-count) : units.slice(0, count)).join("");
  }
  return { size: "small", text: end(false).replace(/[\s·・•…]+$/u, "") + "…" +
    end(true).replace(/^[\s·・•…]+/u, "") };
}

function Arrow() {
  return <svg viewBox="0 0 40 26" aria-hidden="true" className="cc-arrow">
    <path d="M2 13H37M28 4l9 9-9 9" fill="none" stroke="currentColor" strokeWidth="2.7" strokeLinecap="square" />
  </svg>;
}

export function Stock() {
  return <>
    <span aria-hidden="true" className="cc-shadow" />
    <span aria-hidden="true" className="cc-face">
      <svg viewBox="0 0 220 195" className="cc-press" fill="none">
        {[125, 147, 169, 191, 213].map(r => <circle key={r} cx="224" cy="-35" r={r} />)}
      </svg>
    </span>
    <span aria-hidden="true" className="cc-edge" />
  </>;
}

export function PersonDirectory({ accountId, relationshipId, session, personHref, managementHref }: DirectoryProps) {
  const { memoryBridgeState: state, viewModel: vm } = session;
  const settings = (event: MouseEvent<HTMLAnchorElement>) => rememberSettings(event, accountId, relationshipId, null);
  const search = useDirectorySearch(directoryScope(accountId, relationshipId));
  const current = vm.relationship?.status === "active" && vm.relationship.id === relationshipId
    ? currentScrapbookPerson(state) : null;
  const entries = useMemo(() => {
    const people = confirmedDirectory(state);
    const identity = personIdentities(state.status === "ready" ? state.people : []);
    // A shared prefix and suffix can hide the one difference between two
    // long names. Preserve that difference on paper, even before a touch.
    const printed = new Map<string, Set<string>>();
    const cards = people.map(person => {
      const { name, suffix, label } = identity(person);
      const print = inscription(name);
      const group = printed.get(print.text) ?? new Set<string>();
      group.add(name);
      printed.set(print.text, group);
      return { person, name, label, suffix, print, key: normalize(label) };
    });
    for (const group of printed.values()) {
      if (group.size < 2) continue;
      // Find a short window that distinguishes the whole group. If the
      // differences are far apart, use the same two cuts on every card.
      const names = [...group].map(letters);
      const start = names[0].findIndex((unit, i) => names.some(parts => parts[i] !== unit));
      if (start < 0) continue;
      const distinct = (i: number) => new Set(names.map(parts => parts.slice(start, start + 2).join("") +
        parts.slice(i, i + 2).join(""))).size === group.size;
      const next = names[0].findIndex((_, i) => i >= start + 2 && distinct(i));
      for (const card of cards) {
        if (!group.has(card.name) || card.name === card.print.text) continue;
        const parts = letters(card.name);
        const middle = next > start + 2 ? [parts.slice(start, start + 2), parts.slice(next, next + 2)]
          : [parts.slice(start, start + 4)];
        if (next >= 0 && next + 2 <= parts.length - 2) {
          card.print.text = [parts.slice(0, 2), ...middle, parts.slice(-2)].map(group => group.join("")).join("…");
        } else if (!card.suffix) {
          card.suffix = "相同简写 " + ([...group].indexOf(card.name) + 1);
        }
      }
    }
    // Assign stock before filtering so search never recolors the same card.
    return cards.sort((a, b) => Number(b.person.id === current) - Number(a.person.id === current))
      .map((item, i) => ({ ...item, stock: i % 3 }));
  }, [current, state]);
  const last = vm.recap.history.reduce((date, row) =>
    row.persistenceStatus === "confirmed" && row.relationshipInteractionId && row.sourceState !== "explicitly_deleted" && row.recordingDate > date
      ? row.recordingDate : date, "");
  const term = normalize(search.query);
  const listed = entries.filter(item => item.key.includes(term));
  const density = entries.length > 6 ? "many" : entries.length > 3 ? "several" : "few";
  return <section ref={search.root} className="calling-cards" data-person-folio="" data-density={density}
    aria-labelledby="person-directory-title">
    <header className="cc-heading">
      <div><h1 id="person-directory-title">全部人物</h1>
        <p aria-live="polite">由你确认的 {entries.length} 位人物{term && <span>，找到 {listed.length} 位</span>}</p>
      </div>
      <div className="cc-actions">
        {entries.length > 0 && <div className="cc-find">
          <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
            <circle cx="11.8" cy="11.8" r="10.1" /><path d="m19.2 19.2 7.5 7.5" />
          </svg>
          <input ref={search.input} type="search" aria-label="搜索人物" autoComplete="off" placeholder="搜索人物"
            value={search.draft} onChange={e => search.change(e.currentTarget.value)}
            onCompositionStart={() => { search.composing.current = true; }}
            onCompositionEnd={e => { search.composing.current = false; search.change(e.currentTarget.value); }}
            onKeyDown={e => {
              if (e.key === "Escape" && !search.composing.current && search.draft) {
                e.preventDefault(); search.clear();
              }
            }} />
          {search.draft && listed.length > 0 && <button type="button" aria-label="清除搜索" onClick={search.clear}>×</button>}
        </div>}
        <Link data-settings-link onClick={settings} className="cc-add" href={managementHref("people").split("#")[0] + "#new-person-name"}>
          <svg aria-hidden="true" viewBox="0 0 22 22"><path d="M11 2v18M2 11h18" stroke="currentColor" strokeWidth="1.9" /></svg>
          新增人物
        </Link>
      </div>
    </header>
    {!current && <p className="cc-check">当前关系的人物尚待核对。 <Link data-settings-link onClick={settings} href={managementHref("people")}>核对我和 Ta</Link></p>}
    {listed.length ? <ul className="cc-stack">{listed.map(({ person, label, print, suffix, stock }) => {
      const meeting = person.id === current && last;
      const date = meeting ? meeting.slice(0, 10) : confirmationDate(person.confirmedAt);
      const caption = meeting ? "最近一次见面" : "由你确认";
      const stamp = date?.replaceAll("-", ".");
      return <li key={person.id} data-stock={stock}>
        <Link className="person-directory-link" href={personHref(person.id)} prefetch={false}
          data-card-id={person.id} onClick={e => search.remember(e, person.id)}
          aria-label={[label, person.id === current && "当前 Ta", caption, stamp].filter(Boolean).join(" ")}
          title={label}>
          <Stock />
          {person.id === current && <span className="cc-ribbon">当前 Ta</span>}
          <span className="cc-name" data-size={print.size} dir="auto">{print.text}</span>
          {suffix && <span className="cc-suffix">{suffix}</span>}
          <span className="cc-meta">{caption}{date && <time dateTime={date}>{stamp}</time>}</span>
          <Arrow />
        </Link>
      </li>;
    })}</ul> : <div className="cc-blank"><Stock />
      <h2>{entries.length ? "没有找到这位人物" : "还没有已确认的人物"}</h2>
      {entries.length ? <button type="button" onClick={search.clear}>清除搜索</button> :
        <p>确认一位人物后，可以从这里翻看这个人的记录。</p>}</div>}
    <footer><Link data-settings-link onClick={settings} href={managementHref("privacy")}>人物与数据设置 <Arrow /></Link></footer>
  </section>;
}
