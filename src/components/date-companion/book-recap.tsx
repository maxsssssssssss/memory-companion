"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DateCompanionParticipantRole, InteractionVM, RecapItemVM } from "@/lib/domain/date-companion";

import { useRecapReading } from "./use-recap-reading";
import { chaptersFor, indexLines, paragraphs, resolveNote, savePosition, stamp, type Chapter, type Match, type Section } from "./recap-index";
import { useBookPanels, BookTranscriptButton, lockBookPageScroll } from "./book-panels";
import { formatTimestamp } from "./companion-transcript";
import { PaperFeedbackMarks, usePaperFeedback } from "./paper-state-motion";
import styles from "./book-recap.module.css";

export function bookMeetingTitle(interaction: InteractionVM | null) {
  if (!interaction) return "单次复盘";
  if (interaction.title.trim() && interaction.title !== "这次相处") return interaction.title.trim();
  const name = interaction.fileName.replace(/\.[^.]+$/, "").trim();
  if (name && !/^[\d_\-.\s]+$/.test(name)) return name;
  const [, month, day] = /^(?:\d{4})-(\d{2})-(\d{2})/.exec(interaction.recordingDate) || [];
  return month && day ? `${Number(month)} 月 ${Number(day)} 日的相处` : "这次相处";
}

export function formatRecapDuration(seconds?: number) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} 秒`;
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours} 小时 ${minutes} 分钟` : `${minutes} 分钟`;
}

function RecapFolio({interaction, archiveHref, children}: {
  interaction: InteractionVM | null; archiveHref?:string; children?:ReactNode;
}) {
  const day = interaction?.recordingDate;
  const date = day && new Date(day + "T12:00:00");
  const label = date && Number.isFinite(date.getTime()) ?
    date.getFullYear()+" 年 "+(date.getMonth()+1)+" 月 "+date.getDate()+" 日　星期"+"日一二三四五六"[date.getDay()] : day;
  const duration = formatRecapDuration(interaction?.durationSeconds);
  return <aside className={styles.folio}>
    <div className={styles.rim}>
      {archiveHref && <Link href={archiveHref}><Arrow back/>历次见面</Link>}
      {children}
    </div>
    <header className={styles.folioHeading}>
      <h1>{bookMeetingTitle(interaction)}</h1>
      <div>
        {day && <time dateTime={day}>{label}</time>}
        {duration && <span><svg aria-hidden="true" viewBox="0 0 44 36" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <path d="M3 16v4m8-11v18m7-24v30m8-24v18m7-14v10m7-7v4"/>
        </svg>录音 {duration}</span>}
      </div>
    </header>
  </aside>;
}

function Arrow({back=false}:{back?:boolean}) {
  return <svg width="28" height="24" viewBox="0 0 28 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={back?"M26 12H3l8-8M3 12l8 8":"M2 12h23l-8-8m8 8l-8 8"}/>
  </svg>;
}

export function BookRecapDetailReading({interaction, error, onRetry}: {
  interaction: InteractionVM | null; error?: string; onRetry: () => void;
}) {
  return <article className={styles.spread} data-book-detail-reading aria-label="单次复盘">
    <RecapFolio interaction={interaction}/>
    <div className={styles.readingSheet}>
      <p role="status">{error ?? "正在读取相处内容…"}</p>
      {!error && <div className={styles.directoryInk} data-directory-ink="" aria-hidden="true"><i/><i/></div>}
      {error && <button className={styles.link} type="button" onClick={onRetry}>重新读取</button>}
    </div>
  </article>;
}

function More({children}:{children:ReactNode}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    function outside(event:Event) {
      const root = menu.current;
      if (root?.open && event.target instanceof Element && !root.contains(event.target)
        && !event.target.closest("dialog") && !document.querySelector("dialog[open]")) root.open=false;
    }
    document.addEventListener("pointerdown",outside);
    document.addEventListener("focusin",outside);
    return ()=>{
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("focusin",outside);
    };
  },[]);
  return <details ref={menu} className={styles.more} onKeyDown={event=>{
    if (event.key!=="Escape" || event.defaultPrevented || event.target instanceof Element && event.target.closest("dialog")) return;
    event.currentTarget.open=false;
    event.currentTarget.querySelector("summary")?.focus();
  }}>
    <summary aria-label="更多本次复盘工具" title="更多本次复盘工具">···</summary>
    <div>{children}</div>
  </details>;
}


const genericTitles = new Set(["这次值得记住","Ta 提到的","你答应的","可以自然继续","这次出现的约定","下次自然接上","Ta 说起了什么","一次值得记住的互动"]);
const unassignedLabels: Record<RecapItemVM["kind"], string> = {
  moment:"待核对的片段", mentioned:"待核对的话题", promise:"待核对的约定", continue:"待核对的后续话题"
};

export function bookItemCopy(item: RecapItemVM, text: string, withholdAttribution: boolean) {
  if (withholdAttribution) {
    const first = item.sources[0];
    const title = first && stamp(first) ? `${unassignedLabels[item.kind]} · ${formatTimestamp(first.startSeconds)}` : unassignedLabels[item.kind];
    return {title, text:"这条内容的说话人归属需要核对。"};
  }
  const title = item.title.trim();
  // Persisted records currently expose a group label, not a separate editorial
  // title. Once the summary changes, it is also the only current title source.
  const shortTitle = title && !genericTitles.has(title) && Array.from(title).length <= 32
    && text.trim() === item.proposedText.trim();
  // Readers use the original paragraphs. Never derive a heading from quotes.
  const preview = text.trim().match(/^[^\r\n。！？]+[。！？]?[”’」』]?/u)?.[0].trim() || text.trim();
  return {title:shortTitle ? title : preview || unassignedLabels[item.kind], text};
}

export function bookRetentionReason(
  item: RecapItemVM,
  disposition: RecapItemVM["disposition"],
  manuallyExcluded: boolean,
  knownRole: (id?: string, segmentId?: string) => DateCompanionParticipantRole | undefined,
) {
  if (disposition !== "excluded") return null;
  if (manuallyExcluded) return "你选择不留下这条。恢复后仍按来源判断能否保留。";
  if (!item.sources.length) return "没有可核对的来源，本次不保留。";
  if (item.sources.some(source => !source.speakerId)) return "有来源尚未识别说话人，本次暂不保留。可先查看原话。";
  const roles = item.sources.map(source => knownRole(source.speakerId, source.segmentIds[0]));
  if (roles.some(role => !role || role === "unresolved")) return "有来源的说话人身份尚未确认，核对后再决定能否保留。";
  if (item.kind === "mentioned" && roles.some(role => role !== "companion")) {
    return roles.every(role => role === "self")
      ? "这条来源已确认由我说出，不符合「Ta 说起了什么」的保留条件。原话仍可查看。"
      : "这条来源包含我和 Ta 的话，不能整条归为 Ta 说起的内容。原话仍可逐句查看。";
  }
  if (item.kind === "promise" && roles.some(role => role !== "self")) {
    return roles.every(role => role === "companion")
      ? "这条来源已确认由 Ta 说出，不是我作出的约定，本次不保留。"
      : "这条来源包含多人，不能整条认定为我作出的约定，本次不保留。";
  }
  return "这条在完成复盘时没有留下，仍可核对来源。";
}

export type BookItem = {
  item: RecapItemVM;
  title: string;
  text: string;
  disposition: RecapItemVM["disposition"];
  exclusionReason: string | null;
  manuallyExcluded: boolean;
  pendingIdentity: boolean;
  subjects: string[];
};

type Props = {
  interaction: InteractionVM | null;
  entries: BookItem[];
  groups: ReadonlyArray<{kind: RecapItemVM["kind"]; title: string}>;
  confirmed: boolean;
  editable: boolean;
  saving: boolean;
  participantReviewComplete: boolean;
  participantPanel: (()=>ReactNode) | null;
  retryFinalize?:boolean;
  hasTranscript: boolean;
  question: ReactNode;
  observation: ReactNode;
  memory: ReactNode;
  memoryChoice?: ReactNode;
  canFinalize: boolean;
  submitting: boolean;
  error: string | null;
  memoryNote: string;
  admissionNotice?: ReactNode;
  onReread?: () => void;
  homeHref?: string;
  archiveHref?:string;
  readingScope?:string;
  speakerLabel: (id?: string, segmentId?: string) => string;
  editingId: string | null;
  editingText: string;
  onEdit: (item: RecapItemVM) => void;
  onText: (value: string) => void;
  onApply: () => void;
  onCancel: () => void;
  onChangeRetention: (item: RecapItemVM) => void;
  onFinalize: () => void;
};

function Corner({note=false}:{note?:boolean}) {
  const id=useId();
  return <svg aria-hidden="true" focusable="false" data-book-curl={note?"note":"chapter"}
    className={styles.curl} viewBox="0 0 78 64" fill="none">
    <defs>
      <linearGradient id={id} x1=".48" y1=".26" x2=".83" y2=".86">
        <stop stopColor="#fffcf7"/>
        <stop offset=".29" stopColor="#fffdf9"/>
        <stop offset=".52" stopColor={note?"#f8e6d8":"#fff6f0"}/>
        <stop offset=".73" stopColor={note?"#e5bfaa":"currentColor"}/>
        <stop offset="1" stopColor="#fffaf5"/>
      </linearGradient>
    </defs>
    <path d="M2 63C36 60 32 36 47 31S71 30 77 3C75 32 33 64 2 63Z" fill={"url(#"+id+")"}/>
    <path d="M2 63C36 60 32 36 47 31S71 30 77 3" stroke="#fffdfa" strokeWidth={note?1.35:1.5}/>
  </svg>;
}

type Highlights = {matches:Match[]; current?:Match};

function highlight(text:string, hits:Highlights|undefined, part:Match["part"], source?:string) {
  if (!hits) return text;
  const parts:ReactNode[]=[];
  let from=0;
  for (const match of hits.matches) {
    if (match.part!==part || match.source!==source) continue;
    const {offset,length}=match;
    const word=text.slice(offset,offset+length);
    parts.push(text.slice(from,offset),match===hits.current
      ? <mark key={offset}>{word}</mark>
      : <span key={offset} className={styles.match}>{word}</span>);
    from=offset+length;
  }
  return parts.length ? <>{parts}{text.slice(from)}</> : text;
}

// Keep the original label intact in the DOM. Only the first flex item can
// ellipsize. The suffix starts at a grapheme boundary, including joined emoji.
const clusters = typeof Intl.Segmenter==="function" ? new Intl.Segmenter(undefined,{granularity:"grapheme"}) : null;
function nameParts(label:string) {
  if (!clusters || label.length<4) return;
  const units=Array.from(clusters.segment(label));
  if (units.length<4) return;
  const cut=units[units.length-(units.length>9 ? 4 : 2)].index;
  return <><span>{label.slice(0,cut)}</span><span>{label.slice(cut)}</span></>;
}

function SpeakerCaption({name,clipped,show}:{name:string;clipped:boolean;show:(name:string)=>void}) {
  const parts=nameParts(name);
  if (!parts) return <figcaption>{name}</figcaption>;
  return <figcaption>{clipped
    ? <button type="button" className={styles.name} aria-label={"查看完整称呼，"+name}
        aria-haspopup="dialog" onClick={()=>show(name)}>{parts}</button>
    : <span className={styles.name}>{parts}</span>}</figcaption>;
}

function FullName({name,close}:{name:string;close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  return <dialog ref={dialog} className={styles.fullName} aria-label="完整称呼" onCancel={close}
    onClick={event=>{if (event.target===event.currentTarget) close();}}>
    <div><p>{name}</p><button type="button" onClick={close}>关闭</button></div>
  </dialog>;
}

function Notes({entry,lines,hit}:{entry:BookItem;lines:ReturnType<typeof indexLines>;hit?:Highlights}) {
  const book=useBookPanels();
  const root=useRef<HTMLDivElement>(null);
  const [fullName,show]=useState("");
  const [clipped,setClipped]=useState<Set<string>>(new Set());
  // One observer per expanded note with potentially long names, never per
  // sentence or scroll event. A narrow English name may fit in full.
  useLayoutEffect(()=>{
    const el=root.current!;
    if (!el.querySelector("figcaption > *")) return;
    const measure=()=>{
      const next=new Set<string>();
      for (const part of el.querySelectorAll<HTMLElement>("figcaption > * > :first-child")) {
        if (part.scrollWidth>part.clientWidth+1) next.add(part.closest<HTMLElement>("[data-book-source]")!.dataset.bookSource!);
      }
      setClipped(old=>old.size===next.size && Array.from(next).every(id=>old.has(id)) ? old : next);
    };
    measure();
    if (typeof ResizeObserver==="undefined") return;
    const observer=new ResizeObserver(measure);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[entry.item.sources,book?.speakerLabel]);
  return <div className={styles.note}>
    <div data-sources="" ref={root}>
      {entry.item.sources.map(source=>{
        const {direct,links,changed}=resolveNote(source,lines);
        const label = changed ? "已保存片段 · 与当前文字稿不同" : direct ? ""
          : source.presentation==="suggestion" ? "根据原话整理的建议"
          : source.presentation==="derived_summary" ? "根据原话整理" : "待核对的文字";
        const labelName=direct && !changed ? book?.speakerLabel(source.speakerId,source.segmentIds[0]) : "";
        const action = !direct ? "查看依据" : book?.full ? "查看文字稿" : "核对保存的原话";
        const time=stamp(source);
        return <figure data-long-name={Array.from(labelName || "").length>3} key={source.id} data-book-source={source.id} data-source-kind={direct && !changed ? "direct_quote":"derived_summary"}>
          <div>{!links.length ? time : links.map(segment=>{
            const line=lines.get(segment);
            const seek = direct && links.length===1 ? time : line && stamp(line);
            const name=action+(links.length>1 || !direct ? " · "+seek : "");
            return <button key={segment} type="button" aria-label={name} title={name} aria-haspopup="dialog"
              data-source-segment={segment} data-reading-focus={"source-"+segment}
              onClick={event=>{
                const field=event.currentTarget.closest("[data-book-item]")?.querySelector<HTMLTextAreaElement>("textarea");
                book?.open(segment,event.currentTarget,field,event.detail);
              }}>{seek || action}</button>;
          })}</div>
          <SpeakerCaption name={labelName || ""} clipped={clipped.has(source.id)} show={show}/>
          <div>{label && <small>{label}</small>}
            {direct && !changed ? <blockquote>{highlight(source.quote,hit,"source",source.id)}</blockquote>
              : <p>{highlight(source.quote,hit,"source",source.id)}</p>}
            {!links.length && !changed && <small>{direct?"已保存的原话片段":"没有可逐字核对的片段。"}</small>}
          </div>
        </figure>;
      })}
    </div>
    <Corner note/>
    {fullName && <FullName name={fullName} close={()=>show("")}/>}
  </div>;
}

function Leaf({entry, page, onReview, open, turning, toggle, number, hit, lines, feedback}: {
  feedback:ReturnType<typeof usePaperFeedback>;
  entry:BookItem; page:Props; onReview:()=>void; open:boolean; turning:boolean; toggle:(pointer:boolean)=>void;
  number:number; hit?:Highlights; lines:ReturnType<typeof indexLines>;
}) {

  const {item, disposition, manuallyExcluded, pendingIdentity} = entry;
  const id = useId();
  const requestEdit=useRef(false);
  const [keyboardToggle,setKeyboardToggle] = useState(false);
  const heading = useRef<HTMLButtonElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const feedbackTarget = useRef<HTMLDivElement>(null);
  const operationSequence = useRef(0);
  const focusFrame = useRef(0);
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const scope = `${page.interaction?.relationshipInteractionId ?? page.interaction?.id ?? "none"}:${item.id}`;
  const {confirm, cancel: cancelFeedback} = feedback;
  const pendingFeedback = useRef<{
    id:string; scope:string; detail:number;
    expectedText?:string; expectedExcluded?:boolean;
  } | null>(null);
  const editing = page.editingId === item.id;
  const tooLong = editing && page.editingText.trim().length > 10_000;
  const editingNow = useRef(editing);
  editingNow.current = editing;
  const canChange = page.editable && !page.confirmed;
  const retention = disposition === "kept" ? page.confirmed ? "已保留" : "将保留" : manuallyExcluded ? "已移除" : pendingIdentity ? "待核对" : "未保留";
  useLayoutEffect(() => {
    const field = textarea.current;
    if (!editing || !field || !requestEdit.current) return;
    requestEdit.current=false;

    // Replacing a wrapped summary can put its editor above the tapped button.
    // Reveal it before handing off focus, so the first keystroke keeps its place.
    const bounds = field.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const height = viewport?.height ?? window.innerHeight;
    const area=field.closest('[role="region"]')?.getBoundingClientRect();
    if (bounds.top < Math.max(top,area?.top ?? 0) || bounds.bottom > Math.min(top + height,area?.bottom ?? Infinity)) {
      const editor = field.parentElement;
      const target = editor && editor.getBoundingClientRect().height <= height ? editor : field;
      target.scrollIntoView?.({block: "nearest", inline: "nearest", behavior: "instant"});
    }
    field.focus({preventScroll: true});
  }, [editing]);
  useEffect(()=>()=>{
    pendingFeedback.current = null;
    cancelAnimationFrame(focusFrame.current);
  },[scope]);
  useLayoutEffect(()=>{
    const operation = pendingFeedback.current;
    if (!operation) return;
    // Only this explicit action can confirm a receipt. A later render, source
    // return or formal save response cannot create another draft operation.
    pendingFeedback.current = null;
    if (operation.scope !== scope) return;
    const applied = operation.expectedText !== undefined;
    if (applied ? editing || entry.text !== operation.expectedText : manuallyExcluded !== operation.expectedExcluded) return;
    setFeedbackMessage(applied ? "修改已应用到本次草稿。" : manuallyExcluded
      ? "这条已从本次保留选择中移除，仍可恢复。"
      : disposition === "kept" ? "这条已恢复，将随本次复盘保留。" : "已恢复来源判断，这条目前仍未保留。");
    confirm({id:operation.id, target:()=>feedbackTarget.current, detail:operation.detail, kind:applied ? "applied" : "selection"});
  });
  function beginEdit() {
    pendingFeedback.current = null;
    cancelAnimationFrame(focusFrame.current);
    cancelFeedback();
    setFeedbackMessage("");
    requestEdit.current=true;
    page.onEdit(item);
  }
  function finishEdit(apply:boolean, detail=0) {
    pendingFeedback.current = null;
    cancelFeedback();
    if (apply) {
      if (!canChange || page.saving || !editing || tooLong || !page.editingText.trim()) return;
      const expectedText = page.editingText.trim();
      if (expectedText !== entry.text) pendingFeedback.current = {
        id:`${id}:apply:${++operationSequence.current}`, scope, detail, expectedText,
      };
      page.onApply();
    } else page.onCancel();
    cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(()=> {
      if (!editingNow.current) (edit.current || heading.current)?.focus({preventScroll:true});
    });
  }
  function changeRetention(detail:number) {
    if (!canChange || page.saving || disposition !== "kept" && !manuallyExcluded) return;
    pendingFeedback.current = {
      id:`${id}:selection:${++operationSequence.current}`, scope, detail, expectedExcluded:!manuallyExcluded,
    };
    page.onChangeRetention(item);
  }
  function disclose(detail:number) {
    setKeyboardToggle(detail===0);
    toggle(detail!==0);
  }
  const {heading:title,body}=paragraphs(entry);
  const first=item.sources[0];
  const summaryLabel=item.kind==="continue" ? "接续建议" : "摘要";
  const single=first && item.sources.length===1 && first.presentation==="direct_quote";
  const affordance=item.sources.every(s=>s.presentation==="direct_quote" && s.quote) && first ? "原话" : "来源";
  const ribbon=<><svg aria-hidden="true" viewBox="0 0 24 30" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round"
    fill={disposition==="kept"?"currentColor":canChange?"transparent":"none"}><path d="M3 28V3Q3 2 4 2H20Q21 2 21 3V28L12 21Z"/></svg>
    <span id={id+"-retention"}>{retention}</span></>;
  return (
    <li className={styles.leaf} data-book-item={item.id} data-disposition={disposition} data-open={open} data-unfold={turning?"":undefined}
      data-keyboard-toggle={keyboardToggle} onFocusCapture={event=>{if((event.target as Element)!==heading.current)setKeyboardToggle(true);}}>
      <div className={styles.row}>
        <span className={styles.number} aria-hidden="true">{String(number).padStart(2,"0")}</span>
        <div className={styles.copy}>
          <h4><button ref={heading} type="button" data-reading-focus="title" aria-controls={id} aria-expanded={open}
            onClick={event=>disclose(event.detail)}>
            {!body && <span className={styles.sr}>{summaryLabel}</span>}{highlight(title,hit,"heading")}
          </button></h4>
          {body && <p aria-label={summaryLabel}>{highlight(body,hit,"body")}</p>}
          <span className={styles.sr}>{single
            ? page.speakerLabel(first.speakerId,first.segmentIds[0])+(stamp(first)?" · "+formatTimestamp(first.startSeconds):"")
            : item.sources.length+" 条来源"}</span>
        </div>
        <span className={styles.time}>{first && stamp(first)}</span>
        <button type="button" data-reading-focus="notes" aria-controls={id} aria-expanded={open} className={styles.show}
          onClick={event=>disclose(event.detail)}>{open?"收起":"查看"}{affordance}
          <svg aria-hidden="true" width="21" height="14" fill="none" stroke="currentColor" strokeWidth="2.4">
            <path d={open?"M2 12l8-8 9 8":"M2 3l8 8 9-8"}/>
          </svg>
        </button>
        {canChange && (disposition==="kept" || manuallyExcluded) ?
          <button className={styles.ribbon} type="button" data-reading-focus="keep" disabled={page.saving || editing}
            aria-describedby={id+"-retention"} aria-label={manuallyExcluded?"恢复这条":"这条不留下"} title={manuallyExcluded?"恢复这条":"这条不留下"}
            onClick={event=>changeRetention(event.detail)}>{ribbon}</button>
          : entry.exclusionReason && !canChange ? <details className={styles.explain}>
            <summary className={styles.ribbon} title="查看未保留的原因">{ribbon}</summary>
            <p>{entry.exclusionReason}</p>
          </details> : <span className={styles.ribbon}>{ribbon}</span>}
      </div>
      {entry.exclusionReason && canChange && <div className={styles.reason}>
        <p>{entry.exclusionReason}</p>
        {pendingIdentity && page.participantPanel && <button className={styles.link} onClick={onReview} type="button">核对说话人</button>}
      </div>}
      <div id={id} data-reveal="" hidden={!open && !turning} inert={!open} aria-hidden={!open}>
        {(open || turning) && (first ? <Notes entry={entry} lines={lines} hit={hit}/> : <p className={styles.reason}>没有可逐字核对的片段。</p>)}
        {(open || turning) && entry.subjects.length>0 && <p className={styles.reason}>长期归属 · {entry.subjects.join("、")}</p>}
      </div>
      {canChange && <div className={styles.editLine} ref={feedbackTarget} data-recap-feedback="">
        <PaperFeedbackMarks/>
        {editing ? <div className={styles.editor}>
          <label htmlFor={id+"-edit"}>修改摘要</label>
          {tooLong && <span role="alert">摘要不能超过 10,000 个字符，请精简后再应用。</span>}
          <textarea aria-invalid={tooLong} ref={textarea} id={id+"-edit"} value={page.editingText} disabled={page.saving} data-reading-focus="edit"
            onChange={event=>page.onText(event.currentTarget.value)} rows={3}
            onKeyDown={event=>{if (event.nativeEvent.isComposing) return; if (event.key==="Escape") {event.preventDefault();finishEdit(false);}
              if ((event.ctrlKey || event.metaKey) && event.key==="Enter" && page.editingText.trim()) finishEdit(true);}}/>
          <div><button disabled={page.saving || tooLong || !page.editingText.trim()} type="button" onClick={event=>finishEdit(true,event.detail)}>应用修改</button>
          <button disabled={page.saving} type="button" onClick={()=>finishEdit(false)}>取消</button></div>
        </div> : (open || turning) && disposition==="kept" &&
          <button ref={edit} inert={!open} className={styles.link} disabled={page.saving || !!page.editingId} onClick={beginEdit} type="button">修改</button>}
        <span className={styles.sr} role="status" aria-live="polite" aria-atomic="true">{feedbackMessage}</span>
      </div>}
    </li>
  );
}


function SearchLabel() {
  return <><svg aria-hidden="true" viewBox="0 0 31 31" fill="none" stroke="currentColor" strokeWidth="2.2">
    <circle cx="13" cy="13" r="11"/><path d="m21 21 8 8"/>
  </svg>搜索本次复盘</>;
}

function Reader({page,sections,onReview,ending}:{
  page:Props; sections:Section[]; onReview:()=>void; ending:ReactNode;
}) {
  const record=page.interaction!.relationshipInteractionId ?? page.interaction!.id;
  const book=useBookPanels();
  const r=useRecapReading(sections,page.groups,page.readingScope,record,book?.initialTarget);
  const lines=useMemo(()=>indexLines(book?.lines ?? []),[book?.lines]);
  const [finding,setFinding]=useState(false);
  const field=useRef<HTMLInputElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const composing=useRef(false);
  const focusSearch=useRef(false);
  const selected=r.section.kind;
  // One receipt controller per live chapter. No per-row media or popstate listeners.
  const feedback=usePaperFeedback(record+":"+selected);
  const highlights=useMemo(()=>{
    const byItem=new Map<string,Highlights>();
    for (const match of r.hits) {
      const group=byItem.get(match.id) ?? {matches:[] as Match[],current:r.hit};
      group.matches.push(match);
      byItem.set(match.id,group);
    }
    return byItem;
  },[r.hits,r.hit]);
  const current=r.hit ? r.hits.indexOf(r.hit) : -1;
  const id=useId();
  function openSearch() {
    r.beginSearch();
    setFinding(true);
  }
  function closeSearch() {
    composing.current=false;
    r.search("",0,true);
    setFinding(false);
    focusSearch.current=true;
  }
  useLayoutEffect(()=>{
    if (finding) field.current?.focus({preventScroll:true});
    else if (focusSearch.current) {
      opener.current?.focus({preventScroll:true});
      focusSearch.current=false;
    }
  },[finding]);
  return <>
    <div data-reader="" className={styles.stack}>
      <div className={styles.jump}>
        {finding && <div className={styles.search} role="search" aria-label="搜索本次复盘"
          onKeyDown={event=>{
            if (composing.current || event.nativeEvent.isComposing) return;
            if (event.key==="Escape") {event.preventDefault();closeSearch();}
            if (event.key==="Enter" && event.target===field.current) {
              event.preventDefault();r.search(r.query,current+(event.shiftKey?-1:1));
            }
          }}>
          <input ref={field} aria-describedby={id+"-scope"} aria-label="搜索本次复盘" autoComplete="off" defaultValue={r.query}
            onCompositionStart={()=>{composing.current=true;}}
            onCompositionEnd={event=>{composing.current=false;r.search(event.currentTarget.value);}}
            onChange={event=>{if (!composing.current) r.search(event.currentTarget.value);}}/>
          <span role="status">{!r.query.trim()?"":r.hit ? (current+1)+" / "+r.hits.length : "无结果"}</span>
          <button type="button" aria-label="上一处" disabled={!r.hit} onClick={()=>r.search(r.query,current-1)}><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 13l7-7 7 7"/></svg></button>
          <button type="button" aria-label="下一处" disabled={!r.hit} onClick={()=>r.search(r.query,current+1)}><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 7l7 7 7-7"/></svg></button>
          <button type="button" onClick={()=>{r.search("");field.current!.value="";field.current!.focus({preventScroll:true});}}>清除</button>
          <button type="button" onClick={closeSearch}>关闭</button>
          <small id={id+"-scope"}>仅检索本次已显示的章节、摘要、建议与可用原话，不含完整文字稿。</small>
        </div>}
      </div>
      {sections.map(({kind,title,rows})=>{
        const active=selected===kind;
        const leaving=!active && r.passage?.kind==="turn" && r.passage.paper.get(kind);
        const display=leaving ? rows.slice(leaving.first,leaving.last) : rows;
        const hit=highlights.get(rows[0].item.id);
        return <section key={kind} data-book-group={kind} data-active={active} className={styles.sheet}
          aria-labelledby={id+kind}>
          <header className={styles.head} data-chapter-jump={active?"":undefined}>
            {(active || leaving) && <svg className={styles.tab} aria-hidden="true" viewBox="0 0 144 72">
              <path d="M1 72V62C1 43 8 40 23 35S31 1 66 1H144V72Z" fill="var(--tag)"/>
              <path d="M1 72V62C1 43 8 40 23 35S31 1 66 1H144" fill="none" stroke="#fffdfc" strokeWidth="2"/>
            </svg>}
            <h2><button id={id+kind} type="button" aria-expanded={active}
              aria-controls={active?id+"-list":undefined} aria-disabled={active}
              onClick={event=>{if(!active)r.select(kind,event.detail===0);}}>
              <span>{highlight(title,hit,"chapter")}</span>
              <span className={styles.count}>{rows.length}</span>
              {(!active || r.passage?.kind==="turn") && <Arrow/>}
            </button>
              {active && !finding && <select aria-label="切换复盘章节" value={selected} onChange={event=>r.select(event.target.value as Chapter,true)}>
                {sections.map(section=><option key={section.kind} value={section.kind}>{section.title}　{section.rows.length}</option>)}
              </select>}
            </h2>
            {leaving && <span aria-hidden="true" className={styles.find}><SearchLabel/></span>}
            {active && !finding && <button ref={opener} type="button" className={styles.find} onClick={openSearch}>
              <SearchLabel/>
            </button>}
          </header>
          {(active || leaving) && <>
            <div className={styles.area} data-reading-area="" id={active?id+"-list":undefined} role={active?"region":undefined}
              aria-label={active?title+"正文":undefined} ref={active?r.area:undefined} tabIndex={active?0:undefined}
              inert={!active} aria-hidden={!active || undefined}
              data-above={leaving && leaving.above?"":undefined} data-below={leaving && leaving.below?"":undefined}
              data-clear-end={leaving && leaving.clear?"":undefined}>
              <ol style={leaving ? {transform:"translateY("+leaving.offset+"px)"}:undefined}>{display.map((entry,index)=>
                <Leaf key={entry.item.id} entry={entry} page={page} feedback={feedback} onReview={onReview} lines={lines}
                  hit={highlights.get(entry.item.id)} number={index+1+(leaving?leaving.first:0)}
                  turning={active && r.passage?.kind==="notes" && r.passage.entries.has(entry.item.id)}
                  open={r.open.has(entry.item.id)} toggle={pointer=>r.toggle(entry.item.id,pointer)}/>
              )}</ol>
            </div>
            <output ref={active?r.counter:undefined} aria-hidden={!active || undefined} className={styles.counter} aria-label="当前条目位置" aria-live="off">{leaving?leaving.count:null}</output>
          </>}
          <Corner/>
        </section>;
      })}
    </div>
    {page.editingId && sections.some(s=>s.rows.some(e=>e.item.id===page.editingId)) && <div className={styles.unsaved} role="status">摘要尚未应用
      <button type="button" onClick={()=>r.locateEditor(page.editingId!)}>返回修改</button>
    </div>}
    {ending}
  </>;
}


export function BookRecap(page:Props) {
  const {interaction,entries,groups}=page;
  const panels=useBookPanels();
  const ready = interaction?.status==="ready";
  const [reviewing,setReviewing]=useState(false);
  const speakers = useRef<HTMLDialogElement>(null);
  const speakerReturn = useRef<{element:HTMLElement|null;x:number;y:number}|null>(null);
  const unlockSpeakers = useRef<(()=>void)|null>(null);
  useEffect(()=>()=>{
    unlockSpeakers.current?.();
    unlockSpeakers.current=null;
  },[ready,Boolean(page.participantPanel)]);
  const closeSpeakers = () => {
    unlockSpeakers.current?.();
    unlockSpeakers.current=null;
    setReviewing(false);
    const point=speakerReturn.current;
    speakerReturn.current=null;
    if (!point) return;
    point.element?.isConnected && point.element.focus({preventScroll:true});
    window.scrollTo({left:point.x,top:point.y,behavior:"instant"});
  };
  const openSpeakers = () => {
    if (!speakers.current || speakers.current.open) return;
    // A native close event is queued. Release the previous visit before a
    // rapid reopen, rather than letting that late event unlock the new one.
    if (unlockSpeakers.current) closeSpeakers();
    speakerReturn.current={element:document.activeElement instanceof HTMLElement ? document.activeElement : null,
      x:window.scrollX,y:window.scrollY};
    unlockSpeakers.current=lockBookPageScroll();
    setReviewing(true);
    try { speakers.current.showModal(); }
    catch (error) { closeSpeakers(); throw error; }
  };
  const dismissSpeakers = () => {
    speakers.current?.close();
    closeSpeakers();
  };
  const kept = entries.filter(entry=>entry.disposition==="kept").length;
  const sections=useMemo(()=>chaptersFor(groups,entries),[groups,entries]);
  const writing=page.editable && !page.confirmed;
  const count=entries.length>0 && <p>{page.confirmed?"已保留":page.editable?"将保留":"有依据的条目"} {kept} 条　未保留 {entries.length-kept} 条</p>;
  const editing=entries.some(entry=>entry.item.id===page.editingId);
  const failure=useRef<HTMLDivElement>(null);
  const failedCompletion=writing && page.retryFinalize && !!page.error;
  useLayoutEffect(()=>{
    const el=failure.current;
    if (!el || !failedCompletion) return;
    el.focus({preventScroll:true});
    el.scrollIntoView?.({block:"nearest",behavior:"instant"});
  },[failedCompletion,page.error]);
  const ending=<section className={styles.end} aria-labelledby="book-ending-title">
    <div><h2 id="book-ending-title">{page.confirmed?"本次复盘已完成":!entries.length?"这次没有可保存的条目":!page.editable?"只读查看":"这次留下的内容"}</h2>
      {count}
      <p>{!entries.length ? (page.hasTranscript?"仍可核对这次录音的原话。":"这次没有提取出复盘条目。") :
        page.confirmed?"留下的文字和当时的原话，随时可以回来翻看。" : !page.editable?"这份记录目前仅可查看。" : page.memoryNote}</p>
      {writing && kept===0 && <p id="book-completion-reason">需要先确认至少一条有真实来源、且说话人归属一致的内容。{entries.some(entry=>entry.manuallyExcluded) ? "可以恢复已移除的条目。" : ""}</p>}
    </div>
    {writing && page.memoryChoice}
    {writing && page.memory}
    {writing && page.admissionNotice && <aside className={styles.admission}>{page.admissionNotice}</aside>}
    {failedCompletion && <div ref={failure} className={styles.completionError} role="alert" tabIndex={-1}>
      <p><span>{page.error}</span> 当前输入和选择仍在。</p>
      {page.onReread && <button type="button" className={styles.link} disabled={page.saving} onClick={page.onReread}>重新读取保存结果</button>}
    </div>}
    {writing && <button type="button" disabled={!page.canFinalize || editing} aria-describedby={kept===0?"book-completion-reason":undefined}
      onClick={page.onFinalize}>{page.submitting?"正在完成…":page.error && page.retryFinalize?"重试完成本次复盘":"完成本次复盘"}</button>}
  </section>;
  const record=interaction?.relationshipInteractionId ?? interaction?.id;
  useEffect(()=>{
    if (ready && !sections.length && record) savePosition(page.readingScope,record,null);
  },[page.readingScope,ready,record,sections.length]);
  return <article className={styles.spread} data-book-recap="" data-writing={writing} aria-label="单次复盘">
    <RecapFolio interaction={interaction} archiveHref={page.archiveHref}>
      {ready && page.participantPanel && (writing || !page.participantReviewComplete) &&
        <button type="button" onClick={openSpeakers}>核对说话人</button>}
      {interaction && <More>
        <p>{interaction.fileName} <span>{ready?"已整理":interaction.status==="failed"?"处理失败":"正在处理"}</span></p>
        {ready && <>
          {page.participantPanel && page.participantReviewComplete &&
            <button type="button" onClick={openSpeakers}>{writing?"查看已核对的身份":"核对说话人"}</button>}
          {page.hasTranscript && <BookTranscriptButton/>}
          {page.question}
          {page.observation}
          {!writing && page.memory}
          {!writing && !!sections.length && ending}
        </>}
      </More>}
    </RecapFolio>
    {panels?.unavailable && <p className={styles.error} role="status">这句原话已无法核对，可能没有保存在本机，或与当前文字稿不一致。</p>}
    {!!page.error && !failedCompletion && <p className={styles.error} role="alert">{page.error}</p>}
    {ready ? sections.length
      ? <Reader key={JSON.stringify([page.readingScope,record])} page={page} sections={sections} onReview={openSpeakers} ending={writing && ending}/>
      : ending
    : <section className={styles.readingSheet}>
      <h2>{!interaction?"还没有相处记录":interaction.status==="failed"?"这次整理没有完成":"这次相处正在整理"}</h2>
      {!interaction && <p>上传一段录音后，这里会出现可核对的复盘。</p>}
      {interaction?.status==="processing" && <p>当前进度 {typeof interaction.progress==="number"?Math.round(interaction.progress)+"%":"正在更新"}</p>}
      {interaction?.status==="failed" && <p>{interaction.errorMessage || "回到首页查看失败原因或重试。"}</p>}
      <Link href={page.homeHref ?? "/date-companion/a"}>返回首页</Link></section>}


    {ready && page.participantPanel && <dialog ref={speakers} data-book-speakers aria-label="核对说话人" className={styles.speakers}
      onClose={()=>{if (!speakers.current?.open) closeSpeakers();}}
      onCancel={event=>{event.preventDefault();dismissSpeakers();}}>
      <header><span>本次录音</span><button type="button" onClick={dismissSpeakers}>返回复盘</button></header>
      {reviewing && page.participantPanel()}
    </dialog>}
  </article>;
}
