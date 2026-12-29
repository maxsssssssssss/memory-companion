import Link from "next/link";
import { useId, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { repeatsMeetingExcerpt } from "@/lib/client/date-companion-adapter";
import type { InteractionVM } from "@/lib/domain/date-companion";
import { bookMeetingTitle } from "./book-recap";
import type { ScrapbookMaterial } from "./companion-person-scrapbook-model";
import "./person-folio.css";

export type PersonFolioProps = {
  name: string;
  suffix?: string;
  current: boolean;
  lead?: ScrapbookMaterial;
  shared?: ScrapbookMaterial;
  latest?: InteractionVM;
  source: (material: ScrapbookMaterial, context: string) => ReactNode;
  reopen: (meeting: InteractionVM) => ReactNode;
  directory: string;
  onDirectory?: (event: MouseEvent<HTMLAnchorElement>) => void;
  archive: string;
  manage: string;
  onSettings?: (event: MouseEvent<HTMLAnchorElement>) => void;
  pending: boolean;
  complete: boolean;
};

export function IndexSheets() {
  const grain = useId();
  return <svg className="folio-index" viewBox="0 0 1422 106" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <path id={grain + "peach"} d="M5 89 Q276 57 818 33 C850 33 841 5 869 5 Q1000 1 1130 2 Q1158 2 1163 28 L1175 103 H6Z" />
      <path id={grain + "lilac"} d="M8 90 Q369 70 1124 59 C1158 59 1143 29 1181 29 Q1267 27 1341 30 Q1366 31 1370 54 L1378 105 H9Z" />
      <pattern id={grain} width="550" height="550" patternUnits="userSpaceOnUse">
        <image href="/companion-home/fiber.webp" width="550" height="550" />
      </pattern>
      <clipPath id={grain + "edge"}>
        <use href={"#" + grain + "peach"} /><use href={"#" + grain + "lilac"} />
      </clipPath>
    </defs>
    <g className="folio-tab">
      <use href={"#" + grain + "peach"} fill="#fddbd7" />
      <path fill="#c9aec4" d="M1172 61 H1371 Q1392 61 1394 78 L1397 103 H1172Z" />
      <use href={"#" + grain + "lilac"} fill="#e5d4f4" />
    </g>
    <rect className="folio-tab-grain" width="1422" height="106" clipPath={"url(#" + grain + "edge)"} fill={"url(#" + grain + ")"} />
  </svg>;
}

/** All paint is outside the reading flow. Only the exposed reverse of the
 * cover is curved. The lower leaves and the pocket meet behind that edge. */
export function CoverTurn() {
  const key = useId();
  const paint = (name: string) => "url(#" + key + name + ")";
  return <svg className="folio-turn" aria-hidden="true" viewBox="0 0 330 260" preserveAspectRatio="none">
    <defs>
      <linearGradient id={key + "lilac"} x1="58%" y1="54%" x2="92%" y2="89%">
        <stop stopColor="#b88588" /><stop offset=".68" stopColor="#d7bdcf" /><stop offset="1" stopColor="#ead6e4" />
      </linearGradient>
      <linearGradient id={key + "peach"} x1="58%" y1="55%" x2="88%" y2="87%">
        <stop stopColor="#d39a8e" /><stop offset=".47" stopColor="#edb9a8" /><stop offset="1" stopColor="#fbd8c9" />
      </linearGradient>
      <linearGradient id={key + "turn"} x1=".29" y1=".16" x2=".71" y2=".91">
        <stop stopColor="#f8e7e0" /><stop offset=".43" stopColor="#fff4ed" />
        <stop offset=".53" stopColor="#fae9e4" /><stop offset=".67" stopColor="#e6c9c1" />
        <stop offset=".79" stopColor="#fff3ec" /><stop offset="1" stopColor="#d4a99d" />
      </linearGradient>
      <radialGradient id={key + "light"} cx=".43" cy=".69" r=".56">
        <stop stopColor="#fffdf6" stopOpacity=".42" /><stop offset=".58" stopColor="#fffaf4" stopOpacity="0" />
        <stop offset="1" stopColor="#b37260" stopOpacity=".19" />
      </radialGradient>
      <path id={key + "flap"} d="M8 258 C70 257 66 216 129 161 C212 88 274 96 307 58 Q327 38 328 5 C326 53 297 90 268 126 C209 199 181 209 137 225 Q62 253 8 258Z" />
    </defs>
    <g className="folio-replies">
      <path fill={paint("lilac")} d="M122 208 C213 178 268 106 314 56 L296 185 Q294 209 274 210 L122 212Z" />
      <path fill={paint("peach")} stroke="#ae6e602b" d="M114 211 C208 179 268 106 314 56 L261 199 Q257 216 238 216 L105 221Z" />
    </g>
    <use href={"#" + key + "flap"} fill={paint("turn")} className="folio-lift" />
    <use href={"#" + key + "flap"} fill={paint("light")} stroke="#fff7ec" strokeWidth=".85" />
    <path stroke="#fffdf6" strokeWidth="2" fill="none" d="M8 258 C70 257 66 216 129 161 C212 88 274 96 307 58 Q327 38 328 5" />
  </svg>;
}

function Pocket({ children }: { children: ReactNode }) {
  return <div className="folio-cover">
    <IndexSheets />
    <div aria-hidden="true" className="folio-vellum" />
    <div aria-hidden="true" className="folio-bind"><i /><i /></div>
    {children}
    <div className="folio-pocket" aria-hidden="true" />
    <CoverTurn />
  </div>;
}

function DateLine({ value }: { value: string }) {
  return <time dateTime={value}>{value.slice(0, 10).replaceAll("-", ".")}</time>;
}

export function FolioStatus({ children }: { children: ReactNode }) {
  return <div className="person-scrapbook"><div data-person-folio="" className="folio-state">
    <Pocket><div className="folio-message">{children}</div></Pocket>
  </div></div>;
}

// Keep the user's separator with the preceding grapheme, without changing
// spelling, copy/paste text, or the accessible heading.
export function nameParts(name: string) {
  if (!/[·・•]/u.test(name) || typeof Intl.Segmenter === "undefined") return name;
  const parts: ReactNode[] = [];
  const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name);
  let offset = 0;
  for (const dot of name.matchAll(/\s*[·・•]+/gu)) {
    const last = letters.containing(dot.index - 1);
    if (!last || last.index < offset) continue;
    parts.push(name.slice(offset, last.index));
    offset = dot.index + dot[0].length;
    parts.push(<span className="folio-joint" key={last.index}>{last.segment}<span>{dot[0]}</span></span>);
  }
  return [...parts, name.slice(offset)];
}

function useFolioTypography(hasLead: boolean, hasMeeting: boolean) {
  const board = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = board.current;
    if (!root) return;
    const name = root.querySelector<HTMLElement>(".folio-name")!;
    const summary = root.querySelector<HTMLElement>(".folio-lead p");
    const title = root.querySelector<HTMLElement>(".folio-meeting h3");
    const lines = (el: HTMLElement) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    const measure = () => {
      const wide = name.offsetWidth > root.clientWidth * .53;
      const short = summary && lines(summary) === 2;
      const stacked = title && lines(title) > 1;
      name.toggleAttribute("data-wide", wide);
      summary?.toggleAttribute("data-pair", !!short);
      title?.toggleAttribute("data-stacked", !!stacked);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const el of [root, name, summary, title]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [hasLead, hasMeeting]);
  return board;
}

export function PersonFolio({ name, suffix, current, lead, shared, latest, directory, onDirectory, archive, manage, onSettings,
  pending, complete, source, reopen }: PersonFolioProps) {
  const ready = useRef(false);
  if (!pending) ready.current = true;
  const topic = lead?.kind === "archive" ? "人物档案" : "最近提到";
  const hasNotes = !!(shared || latest);
  const quote = lead?.verbatim && !/^[“「『"]/.test(lead.text);
  const repeated = latest && lead?.kind === "recent" && repeatsMeetingExcerpt(latest, lead.id, lead.text, lead.sources);
  const board = useFolioTypography(!!lead, !!latest);
  return <div ref={board} className="scrap-board" data-person-folio="">
    <Link href={directory} onClick={onDirectory} className="folio-back"><span aria-hidden="true">←</span> 全部人物</Link>
    <header className="folio-name">
      <h1>{nameParts(name)}{suffix && <span className="folio-identity"> · {suffix}</span>}</h1>
      {current && <span>当前 Ta</span>}
    </header>
    <Pocket>
      {lead && <section className="folio-lead">
        <div className="folio-heading"><h2>{topic}</h2>
          <div className="folio-meta"><DateLine value={lead.date} />{source(lead, topic)}</div>
        </div>
        <p data-summary={lead.verbatim ? undefined : ""}>{quote && <span aria-hidden="true">“</span>}{lead.text}{quote &&
          <span aria-hidden="true" className={/[。！？”]$/.test(lead.text) ? "folio-stop" : undefined}>”</span>}</p>
      </section>}
      {!lead && !hasNotes && <div className="folio-message">
        {complete && !pending && <><h2>这里还没有可翻看的内容</h2>
          <p>{current ? "有了已保存的见面，便可从这里重开。" : "有可核对出处的人物材料时，会出现在这里。"}</p></>}
      </div>}
      <div className="folio-notes">
        {shared && <section key="shared" className="folio-shared">
          <span className="folio-stock" aria-hidden="true" />
          <h2>我们一起</h2><p>{shared.text}</p>
          <div className="folio-meta"><DateLine value={shared.date} />{source(shared, "我们一起")}</div>
        </section>}
        {latest && <section key="meeting" className="folio-meeting">
          <span className="folio-stock" aria-hidden="true" />
          <div className="folio-heading"><h2>最近一次见面</h2><DateLine value={latest.recordingDate} /></div>
          <h3>{bookMeetingTitle(latest)}</h3>
          {latest.savedExcerpt && !repeated && <p>{latest.savedExcerpt}</p>}
          {reopen(latest)}
        </section>}
      </div>
    </Pocket>
    {ready.current && <footer className="folio-end">
      <Link href={archive} aria-label={suffix ? "全部经历 · " + name + " · " + suffix : undefined}>全部经历 <span aria-hidden="true">→</span></Link>
      <Link data-settings-link href={manage} onClick={onSettings}>人物与数据设置</Link>
    </footer>}
  </div>;
}
