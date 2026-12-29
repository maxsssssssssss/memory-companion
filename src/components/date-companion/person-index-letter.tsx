import Link from "next/link";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { bookMeetingTitle } from "./book-recap";
import { formatTimestamp } from "./companion-transcript";
import { boundSourceKey, categories, dotted, indexSources, type IndexContent, type IndexRow, type IndexSource } from "./person-index-model";

export function FineArrow({ down = false }: { down?: boolean }) {
  return <svg className="ix-arrow" aria-hidden="true" viewBox="0 0 26 20" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path transform={down ? "rotate(90 13 10)" : undefined} d="M2 10H24M17 3l7 7-7 7" />
  </svg>;
}

export function PaperTurn() {
  const id = useId();
  return <svg aria-hidden="true" className="ix-curl" viewBox="0 0 184 163" preserveAspectRatio="none">
    <defs>
      <linearGradient id={id} x1=".27" y1=".22" x2=".85" y2=".9">
        <stop stopColor="#d6b3af" /><stop offset=".45" stopColor="#f8e6e0" />
        <stop offset=".58" stopColor="#fff5ee" /><stop offset=".7" stopColor="#efdad5" />
        <stop offset=".88" stopColor="#c29590" /><stop offset="1" stopColor="#fffaf1" />
      </linearGradient>
    </defs>
    <path d="M0 163 C55 161 108 146 154 85 Q184 44 184 0 C184 52 137 46 96 78 C56 107 57 157 0 163Z"
      fill={"url(#" + id + ")"} />
    <path d="M0 162 C57 156 56 106 96 77 C137 45 183 52 183 0" fill="none" stroke="#fffdfa" strokeWidth="2" />
  </svg>;
}

function RecordedTime({ seconds }: { seconds?: number }) {
  if (seconds === undefined) return null;
  const time = formatTimestamp(seconds);
  return <i>{time.length === 4 ? "0" + time : time}</i>;
}

// Measure just the selected text in the actual display face. The typography
// decision always starts at the same size, independent of the previous result.
function LetterText({ text, quote }: { text: string; quote: boolean }) {
  const prose = useRef<HTMLDivElement>(null);
  const paragraphs = text.split(/\r?\n\s*\r?\n/);
  const multi = paragraphs.length > 1;
  useLayoutEffect(() => {
    const body = prose.current!;
    const page = body.closest("article")!;
    if (multi) {
      page.dataset.prose = "long";
      return;
    }
    let width = 0;
    const measure = () => {
      width = page.clientWidth;
      page.dataset.prose = "short";
      const type = getComputedStyle(body);
      const lines = Number(type.getPropertyValue("--feature-lines")) || 3;
      if (body.offsetHeight > parseFloat(type.lineHeight) * lines + 1) page.dataset.prose = "long";
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      if (page.clientWidth !== width) measure();
    }) : null;
    observer?.observe(page);
    window.addEventListener("resize", measure);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [multi, text, quote]);
  return <div ref={prose} className="ix-prose" data-quoted={quote}>
    {paragraphs.map((paragraph, i) => <p key={i}>{quote && i === 0 && <span className="ix-open">“</span>}
      {paragraph}{quote && i === paragraphs.length - 1 && <span className="ix-close">”</span>}</p>)}
  </div>;
}

export type LetterActions = {
  meetingHref: (id: string) => string;
  remember: (trigger: HTMLElement) => void;
  openSource: (key: string, trigger: HTMLButtonElement, detail: number) => void;
};

export function IndexLetter({ row, data, name, action, meetingHref, remember, openSource }: LetterActions & {
  row: IndexRow; data: IndexContent; name: string; action?: ReactNode;
}) {
  const item = row.material;
  const sources = item ? indexSources(item, data) : [];
  const single = sources.length === 1 ? sources[0] : undefined;
  const meeting = row.meeting ?? single?.meeting;
  const quote = !!(item?.verbatim && single);
  const title = meeting && bookMeetingTitle(meeting);
  const meetingId = meeting?.relationshipInteractionId;
  const link = meetingId && <Link className="ix-link" data-person-reading-key={"meeting-" + meetingId}
    aria-label={"翻开这次复盘 · " + title} href={meetingHref(meetingId)} prefetch={false}
    onClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) remember(e.currentTarget); }}>
    翻开复盘 <FineArrow /></Link>;

  function evidence(s: IndexSource) {
    const label = s.direct ? "查看原话" : "查看依据";
    const key = boundSourceKey(item!, s.binding);
    const heading = s.meeting ? bookMeetingTitle(s.meeting) : item?.archiveEntry?.sourceStatement || "已保存的来源";
    return <button type="button" key={key} className={single ? "ix-link" : "ix-citation"}
      data-person-reading-key={"material-" + key}
      aria-label={[label, categories[row.kind], dotted(s.date), heading, s.seconds === undefined ? null : formatTimestamp(s.seconds)].filter(Boolean).join(" · ")}
      onClick={e => openSource(key, e.currentTarget, e.detail)}>
      {single ? label : <><time dateTime={s.date}>{dotted(s.date).slice(s.date.slice(0,4) === row.date.slice(0,4) ? 5 : 0)}</time>
        <span>{heading}</span><span><RecordedTime seconds={s.seconds} /></span></>}
      <FineArrow />
    </button>;
  }

  return <article className="ix-letter" aria-label={categories[row.kind]} tabIndex={-1}
    data-letter-kind={row.kind} data-linked={sources.length > 1 ? "many" : "single"}>
    <div className="ix-liner" aria-hidden="true" /><div className="ix-stock" aria-hidden="true" /><PaperTurn />
    <header className="ix-letterhead"><h2>{categories[row.kind]}</h2>
      <time dateTime={row.date}>{item?.promise && <span>提及于 </span>}{dotted(row.date)}</time></header>
    {item?.archiveEntry && row.summary && row.summary !== row.text && <h3>{row.summary}</h3>}
    <LetterText text={row.text} quote={quote} />
    {row.meeting && <div className="ix-meeting">
      {row.summary && <p>{row.summary}</p>}<div className="ix-by"><span>已保存的复盘</span>{link}</div>
    </div>}
    {item && <>
      <div className="ix-by">
        {quote ? <span>{name}{single?.seconds !== undefined && <>　<RecordedTime seconds={single.seconds} /></>}</span>
          : action ?? <span>{item.archiveEntry?.sourceOrigin === "direct_conversation" ? "人物档案中的摘要" :
            item.archiveEntry?.sourceStatement ?? (item.kind === "suggestion" ? "根据原话整理的建议" : "复盘摘要")}</span>}
        {single && evidence(single)}
      </div>
      {single && meeting && <section className="ix-linked">
        <h3>来自这次见面</h3><h4>{title}</h4>
        {meeting.savedExcerpt && meeting.savedExcerpt !== row.text && <p>{meeting.savedExcerpt}</p>}
        {link}
      </section>}
      {sources.length > 1 && <section className="ix-linked">
        <h3>关联来源 <i>{sources.length}</i></h3>
        <div className="ix-citations">{sources.map(evidence)}</div>
      </section>}
      {!sources.length && <p>暂时没有可定位的来源。</p>}
    </>}
  </article>;
}
