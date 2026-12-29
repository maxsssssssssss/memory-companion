"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type MouseEvent } from "react";
import { FolioStatus, type PersonFolioProps } from "./person-folio";
import type { DateCompanionPersonArchiveState } from "@/lib/client/date-companion-people";
import type { DateCompanionSessionValue } from "@/lib/client/date-companion-session";
import { PERSON_MATERIAL_READ_TIMEOUT_MS } from "@/lib/client/date-companion-read-deadline";
import type { InteractionVM } from "@/lib/domain/date-companion";
import { bookMeetingTitle } from "./book-recap";
import { CompanionPersonReader } from "./companion-person-reader";
import { usePersonBookNavigation } from "./person-book-navigation";
import { claimPersonBookEntry, hasPersonBookEntry } from "./person-book-entrance";
import { PersonIndex } from "./person-index";
import { indexReader, type Filter } from "./person-index-model";
import { rememberSettings } from "./people-settings-path";
import { PersonDirectory, returnToDirectory } from "./person-directory";
import { personIdentities, personScrapbookContent, scrapbookReaderKey, type ScrapbookMaterial } from "./companion-person-scrapbook-model";
// These two visual stylesheets and their relative assets are shared with the calibrated
// scrapbook. Next emits the assets locally; the independent fixture app is never imported.
import "./person-scrapbook/featured.css";
import "./person-scrapbook/panels.css";
import "./companion-person-scrapbook.css";

type Props = {
  Cover?: ComponentType<PersonFolioProps>;
  screen: "people" | "person";
  accountId: string;
  relationshipId: string | null;
  session: DateCompanionSessionValue;
  personId: string | null;
  archiveState: DateCompanionPersonArchiveState;
  onRetryArchive: () => void;
  directoryHref: string;
  personHref: (id: string) => string;
  managementHref: (kind: "people" | "privacy" | "records") => string;
  meetingHref: (id: string) => string;
};

const dotted = (iso: string) => iso.slice(0, 10).replaceAll("-", ".");
const arrow = <span aria-hidden="true" className="pa-arrow"> →</span>;
const mobileQuery = "(max-width:760px)";
function listenWidth(callback: () => void) {
  const mq = window.matchMedia(mobileQuery);
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}
function isMobile() { return window.matchMedia(mobileQuery).matches; }
function isDesktopServer() { return false; }

function Retry({ message, retry }: { message: string; retry: () => void }) {
  return <div className="scrap-warning" role="alert"><span>{message}</span><button type="button" onClick={retry}>重新读取</button></div>;
}

export function PersonScrapbookLoading({ folio = false }: { folio?: boolean }) {
  if (folio) return <FolioStatus><p role="status">正在翻开人物剪贴册…</p></FolioStatus>;
  return <section className="person-scrapbook scrap-loading" aria-label="人物">
    <div className="scrap-pagebar"><p role="status">正在翻开人物剪贴册…</p></div>
    <div className="scrap-feature" aria-hidden="true"><div className="scrap-board" data-has-lead="true" data-has-meeting="false">
      <div className="scrap-portrait"><div className="scrap-sheet scrap-landscape"><span /></div></div>
      <div className="scrap-sheet scrap-lead"><div className="prep-opening-ink"><i /><i /></div></div>
    </div></div>
  </section>;
}

type SourceButton = (material: ScrapbookMaterial, trigger: HTMLButtonElement, detail: number) => void;
function SourceLink({ material, onSource, className, context }: { material: ScrapbookMaterial; onSource: SourceButton; className: string; context?: string }) {
  const direct = material.archiveEntry ? material.archiveEntry.sourceOrigin === "direct_conversation" :
    material.sources.length > 0 && material.sources.every(s => s.presentation === "direct_quote" && (!s.sourceOrigin || s.sourceOrigin === "direct_conversation"));
  const label = direct ? "查看原话" : "查看依据";
  return <button type="button" className={className} data-person-reading-key={"material-" + material.id}
    aria-label={context ? label + " · " + context : undefined}
    onClick={e => onSource(material, e.currentTarget, e.detail)}>{label}{arrow}</button>;
}

type MeetingLinkProps = { meeting: InteractionVM; href: (id: string) => string; remember: (trigger: HTMLElement) => void; className: string };
function MeetingLink({ meeting, href, remember, className }: MeetingLinkProps) {
  const id = meeting.relationshipInteractionId!;
  return <Link className={className} href={href(id)} data-person-reading-key={"meeting-" + id}
    onClick={(e: MouseEvent<HTMLAnchorElement>) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) remember(e.currentTarget); }}>
    翻开这次复盘{arrow}</Link>;
}

type Content = ReturnType<typeof personScrapbookContent>;
type MaterialRead = { status: "idle" | "loading" | "error" | "ready"; empty: boolean; retry: () => void; message?: string };
function MaterialReadStatus({ details, archive, recovered, archiveHref }: {
  details: MaterialRead | null; archive: MaterialRead; recovered: boolean; archiveHref: string;
}) {
  const [retried, setRetried] = useState<string[]>([]);
  const reads = [...(details ? [{ label: "相处材料", read: details }] : []), { label: "人物档案", read: archive }];
  const cold = reads.filter(({ label, read }) => !retried.includes(label) && (read.status === "idle" || read.status === "loading") && read.empty);
  const statusText = cold.length === reads.length ? "正在读取人物材料…" : cold.map(({ label }) => `正在读取${label}…`).join("");
  return <div className="scrap-read-status">
    {statusText && <p role="status">{statusText}</p>}
    {reads.map(({ label, read }) => {
      const retrying = retried.includes(label);
      const updating = (read.status === "loading" || read.status === "idle") && !read.empty;
      if (!retrying && read.status !== "error" && !updating) return null;
      const status = read.status === "error" ? read.message || `${label}读取失败。`
        : read.status === "ready" ? `${label}已读好。`
        : updating ? `正在更新${label}，已读内容仍可查看。` : "";
      return <div key={label} className="scrap-read-row" data-read-status={read.status}>
        <p role="status" tabIndex={-1}>{status || (retrying ? `正在重新读取${label}…` : "")}</p>
        {read.status === "error" && <button type="button" onClick={event => {
          // Hand off while the retry still owns focus. Later responses never reclaim it.
          if (event.currentTarget === document.activeElement) event.currentTarget.parentElement?.querySelector("p")?.focus({ preventScroll: true });
          setRetried(previous => previous.includes(label) ? previous : [...previous, label]);
          read.retry();
        }}>重新读取{label}</button>}
      </div>;
    })}
    {recovered && <p><Link href={archiveHref}>在全部经历查看补齐的材料{arrow}</Link></p>}
  </div>;
}

function Featured({ data, name, onSource, meetingHref, remember, archiveHref, manageHref, pending, complete, emptyConfirmed, entryScope }: {
  name: string;
  data: Content; onSource: SourceButton; meetingHref: Props["meetingHref"]; remember: MeetingLinkProps["remember"];
  archiveHref: string; manageHref: string; pending: boolean; complete: boolean; emptyConfirmed: boolean; entryScope: string;
}) {
  const narrow = useSyncExternalStore(listenWidth, isMobile, isDesktopServer);
  const entryPath = usePathname();
  const board = useRef<HTMLDivElement>(null);
  const entrance = useRef<{ permitted: boolean } | null>(null);
  const seenPapers = useRef(new Set<string>());
  const stopped = useRef(false);
  const motions = useRef<Animation[]>([]);
  const startFrame = useRef<number | null>(null);
  const lead = data.materials.find(item => item.kind === "recent") ?? data.materials.find(item => item.kind === "archive");
  const shared = data.materials.find(item => item.kind === "shared");
  const latest = data.meetings[0];
  const reserveLead = useRef(Boolean(latest && pending));
  const excerptSlot = useRef(latest && !latest.detailLoaded ? latest.relationshipInteractionId : null);
  const reserveExcerpt = Boolean(latest && excerptSlot.current === latest.relationshipInteractionId);
  const footerShown = useRef(false);
  if (!pending) footerShown.current = true;
  const leadSlot = Boolean(lead || pending || (latest && reserveLead.current));
  useLayoutEffect(() => {
    const cancel = () => {
      if (startFrame.current !== null) cancelAnimationFrame(startFrame.current);
      startFrame.current = null;
      motions.current.forEach(animation => animation.cancel()); motions.current = [];
    };
    const stop = () => { stopped.current = true; cancel(); };
    for (const event of ["pointerdown", "keydown", "focusin", "wheel", "touchstart"] as const) document.addEventListener(event, stop, { capture: true, passive: true });
    const hidden = () => { if (document.hidden) stop(); };
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changedPreference = () => { if (preference.matches) stop(); };
    preference.addEventListener("change", changedPreference);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("resize", stop);
    return () => {
      for (const event of ["pointerdown", "keydown", "focusin", "wheel", "touchstart"] as const) document.removeEventListener(event, stop, true);
      document.removeEventListener("visibilitychange", hidden);
      preference.removeEventListener("change", changedPreference);
      window.removeEventListener("resize", stop);
      cancel();
    };
  }, []);
  useLayoutEffect(() => {
    // /people can resolve the sole verified person without another navigation.
    // Directory and management views never render Featured or claim an entrance.
    if (!/^\/date-companion\/a\/people(?:\/[^/]+)?$/.test(entryPath ?? "")) return;
    if (!entrance.current) entrance.current = { permitted: claimPersonBookEntry(entryScope, data.person!.id) };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      stopped.current = true;
      motions.current.forEach(animation => animation.cancel()); motions.current = [];
    }
    if (!entrance.current.permitted || stopped.current) return;
    // Schedule only the decoration. Content is already readable and usable.
    // StrictMode can dispose/recreate an effect before paint without starting
    // two paper groups or marking never-started papers as already seen.
    const frame = requestAnimationFrame(() => {
      startFrame.current = null;
      if (stopped.current || !board.current?.isConnected) return;
      const papers = [...(board.current?.querySelectorAll<HTMLElement>("[data-paper-key]") ?? [])];
      const mobile = window.matchMedia(mobileQuery).matches;
      const first = seenPapers.current.size === 0;
      const fresh = papers.filter(paper => !seenPapers.current.has(paper.dataset.paperKey!));
      fresh.forEach(paper => seenPapers.current.add(paper.dataset.paperKey!));
      // Motion Prompt #143 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#143
      // Motion Prompt #002 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#002
      // Project adaptation: complete sheets settle once per active navigation; no exploded-phone loop,
      // bar growth or text scaling. The normal-speed sequence ends in the original B layout.
      const parts = {
        landscape: { x: -14, y: -28, angle: -2, duration: 400, delay: 0 },
        lead: { x: 18, y: -34, angle: 2.5, duration: 460, delay: 65 },
        shared: { x: -7, y: -16, angle: -1, duration: 330, delay: 140 },
        meeting: { x: 8, y: -18, angle: 1.2, duration: 330, delay: 180 }
      };
      // Batch geometry reads before starting any visual writes.
      const visible = fresh.map(paper => ({ paper, box: paper.getBoundingClientRect() })).filter(({ paper, box }) =>
        box.bottom > 0 && box.top < innerHeight && (!mobile || ["landscape", "lead"].includes(paper.dataset.paperPart!)));
      const firstDelay = Math.min(...visible.map(({ paper }) => parts[paper.dataset.paperPart as keyof typeof parts].delay));
      for (const { paper } of visible) {
        if (typeof paper.animate !== "function") continue;
        const part = parts[paper.dataset.paperPart as keyof typeof parts];
        const duration = mobile ? 420 : part.duration;
        const delay = first ? part.delay : part.delay - firstDelay;
        const x = mobile ? part.x * .7 : part.x, y = mobile ? Math.max(part.y, -24) : part.y;
        const angle = mobile ? Math.max(-1.5, Math.min(1.5, part.angle)) : part.angle;
        motions.current.push(paper.animate([
          { transform: `translate3d(${x}px,${y}px,0) rotate(${angle}deg)` },
          { transform: "translate3d(0,0,0) rotate(0deg)" }
        ], { duration, delay, easing: "cubic-bezier(.23,1,.32,1)", fill: "backwards" }));
        const shadow = paper.querySelector<HTMLElement>(".scrap-landing-shadow");
        if (shadow) motions.current.push(shadow.animate([{ opacity: .7, transform: "translate3d(7px,10px,0)" }, { opacity: 0, transform: "translate3d(0,0,0)" }],
          { duration: duration + 55, delay, easing: "cubic-bezier(.23,1,.32,1)", fill: "backwards" }));
      }
    });
    startFrame.current = frame;
    return () => {
      cancelAnimationFrame(frame);
      if (startFrame.current === frame) startFrame.current = null;
    };
  }, [entryPath, entryScope, data.person, lead?.id, shared?.id, latest?.id, narrow, leadSlot]);
  const longName = Array.from(name).length > 9;
  const parts = longName ? /^(.+?)(（[^（）]+）|\([^()]+\))$/u.exec(name) : null;
  const byline = (item: ScrapbookMaterial) => <div className="scrap-byline"><time dateTime={item.date}>{dotted(item.date)}</time>
    <SourceLink material={item} onSource={onSource} className="scrap-action" /></div>;
  const shadow = <span className="scrap-landing-shadow" aria-hidden="true" />;
  const sharedLeaf = shared && <section key="shared" className="scrap-sheet scrap-shared"
    data-paper-part="shared" data-paper-key="shared">{shadow}
    <span className="scrap-tape">我们一起</span><p>{shared.text}</p>{byline(shared)}</section>;
  const meetingLeaf = latest && <section key="meeting" className="scrap-sheet scrap-meeting" data-paper-part="meeting" data-paper-key="meeting">{shadow}
    <div className="scrap-meeting-head"><span className="scrap-tape">最近一次见面</span><time className="scrap-date" dateTime={latest.recordingDate}>{dotted(latest.recordingDate)}</time></div>
    <h2>{bookMeetingTitle(latest)}</h2>{latest.savedExcerpt ? <p className={reserveExcerpt ? "scrap-excerpt-space" : undefined}>{latest.savedExcerpt}</p> :
      reserveExcerpt && <p className="scrap-excerpt-space" aria-hidden="true">{!latest.detailLoaded && <span className="prep-opening-ink"><i /></span>}</p>}
    <MeetingLink meeting={latest} href={meetingHref} remember={remember} className="scrap-action" /></section>;
  return <div className="scrap-feature">
    <div ref={board} className="scrap-board" data-reserve-lead={reserveLead.current} data-has-lead={leadSlot} data-has-meeting={!!latest}>
      <div className="scrap-portrait"><div className="scrap-identity"><h1 data-long-name={longName}>
        {parts ? <>{parts[1]}<span className="scrap-name-aside">{parts[2]}</span></> : name}</h1>
        {data.isCurrent && <span className="scrap-current">当前 Ta</span>}</div>
        <div className="scrap-sheet scrap-landscape" aria-hidden="true" data-paper-part="landscape" data-paper-key="landscape"><span />{shadow}</div></div>
      {leadSlot && <section className="scrap-sheet scrap-lead" data-paper-part="lead" data-paper-key="lead">{shadow}
        <span className="scrap-tape">{lead?.kind === "archive" ? "人物档案" : "最近提到"}</span>
        {lead ? <><h2>{lead.text}</h2>{byline(lead)}</> : <>
          <h2 className="scrap-lead-space" aria-hidden={pending || undefined}>{pending ? <span aria-hidden="true" className="prep-opening-ink"><i /><i /></span> :
            complete ? "还没有可展示的近况" : "近况暂未读好"}</h2>
          <div className="scrap-byline" aria-hidden="true" />
        </>}
      </section>}
      {narrow ? [meetingLeaf, sharedLeaf] : [sharedLeaf, meetingLeaf]}
      {!lead && !shared && !latest && emptyConfirmed && <div className="scrap-empty"><h2>这里还没有可翻看的内容</h2>
        <p>{data.isCurrent ? "有了已保存的见面，便可从这里重开。" : "有可核对出处的人物材料时，会出现在这里。"}</p></div>}
    </div>
    {footerShown.current && <><div className="scrap-end"><Link className="scrap-all" href={archiveHref}>全部经历 {arrow}</Link></div>
      {data.isCurrent && <footer className="scrap-foot"><Link href={manageHref}>人物与数据设置</Link></footer>}</>}
  </div>;
}

export function CompanionPersonScrapbook(props: Props) {
  const { session, screen, relationshipId, personId, archiveState, Cover } = props;
  const params = useSearchParams();
  const pathname = usePathname();
  const scope = JSON.stringify([props.accountId, relationshipId, personId]);
  const raw = params?.get("q") ?? "";
  const owner = typeof window === "undefined" ? null : history.state?.personSearchScope
    ?? history.state?.personIndex?.scope ?? history.state?.personBookReader?.scope;
  const query = owner && owner !== scope ? "" : raw;
  const sourceParams = new URLSearchParams(params?.toString());
  if (raw && !query) sourceParams.delete("q");
  useLayoutEffect(() => {
    if (!personId || !raw || params?.get("section") !== "archive") return;
    if (!query) {
      const url = new URL(location.href);
      url.searchParams.delete("q");
      history.replaceState(null, "", url);
    } else if (!owner) {
      history.replaceState({ ...history.state, personSearchScope: scope }, "");
    }
  }, [personId, scope, owner, query, raw, params]);
  for (const key of ["personSource", "personFull", "resumeMeeting"]) sourceParams.delete(key);
  const pageHref = pathname + (sourceParams.size ? "?" + sourceParams : "");
  const section = sourceParams.get("section");
  const state = session.memoryBridgeState;
  const data = personScrapbookContent(personId, state, archiveState, session.viewModel, relationshipId);
  const details: MaterialRead | null = data.isCurrent ? {
    status: session.relationshipDetailsLoaded ? "ready" : session.detailReadState.status === "ready" ? "idle" : session.detailReadState.status,
    empty: !data.meetings.some(meeting => meeting.detailLoaded) && !data.materials.some(material => material.kind !== "archive"),
    message: session.detailReadState.status === "error" ? session.detailReadState.message : undefined,
    retry: () => void session.ensureRelationshipDetailsLoaded({ timeoutMs: PERSON_MATERIAL_READ_TIMEOUT_MS })
  } : null;
  const archive: MaterialRead = {
    status: archiveState.status === "not_found" ? "error" : archiveState.status === "ready" ? archiveState.refresh ?? "ready" : archiveState.status,
    empty: !data.materials.some(material => material.kind === "archive"), retry: props.onRetryArchive,
    message: archiveState.status === "error" || archiveState.status === "ready" ? archiveState.message : undefined
  };
  const pending = archiveState.status === "loading" || archiveState.status === "idle" || details?.status === "loading" || details?.status === "idle";
  const complete = (!data.isCurrent || session.relationshipDetailsLoaded) && archiveState.status === "ready";
  const hasError = details?.status === "error" || archive.status === "error";
  const presentation = useRef<{ scope: string; held: boolean; data: Content } | null>(null);
  if (!presentation.current || presentation.current.scope !== scope) presentation.current = { scope, held: false, data };
  // Only the exceptional, partially-read composition keeps its paper positions.
  // The latest authoritative model still supplies identities, source eligibility,
  // removals and all archive rows; this is not a second data or permission cache.
  if (!presentation.current.held) {
    presentation.current.data = data;
    if (!pending && hasError) presentation.current.held = true;
  }
  const displayed: Content = !presentation.current.held ? data : {
    ...data,
    materials: presentation.current.data.materials.flatMap(previous => {
      const current = data.materials.find(material => material.id === previous.id);
      return current ? [current] : [];
    }),
    meetings: presentation.current.data.meetings.flatMap(previous => {
      const current = data.meetings.find(meeting => meeting.relationshipInteractionId === previous.relationshipInteractionId);
      // An initially absent excerpt may wait for the archive page, but existing
      // text must follow authoritative edits/removals even if its height changes.
      return current ? [{ ...current, savedExcerpt: previous.savedExcerpt ? current.savedExcerpt : previous.savedExcerpt }] : [];
    })
  };
  const ready = Boolean(data.person && !pending);
  const entryScope = JSON.stringify([props.accountId, relationshipId]);
  const nav = usePersonBookNavigation(scope, ready, () => hasPersonBookEntry(entryScope, personId ?? data.person?.id ?? null));
  const onSource: SourceButton = (material, trigger, detail) => nav.openSource(scrapbookReaderKey(material), trigger, detail);
  const meetingHref = (id: string) => {
    const url = new URL(props.meetingHref(id), "http://localhost");
    const returnUrl = new URL(pageHref, url);
    returnUrl.searchParams.set("resumeMeeting", id);
    url.searchParams.set("returnTo", returnUrl.pathname + returnUrl.search);
    return url.pathname + url.search + url.hash;
  };
  const folio = Boolean(Cover && screen === "person" && !section);
  if (state.status === "error") {
    const retry = <Retry message={state.message} retry={() => void session.ensureMemoryBridgeLoaded(true)} />;
    return folio ? <FolioStatus>{retry}</FolioStatus> : <div className="person-scrapbook">{retry}</div>;
  }
  if (state.status !== "ready") return <PersonScrapbookLoading folio={folio} />;
  if (screen === "people") return <PersonDirectory {...props} />;
  if (!data.person || archiveState.status === "not_found") return <FolioStatus>
    <Link className="pa-back" href={props.directoryHref}>← 全部人物</Link><h1>{personId ? "没有找到这位人物" : "当前关系的人物尚待核对"}</h1>
    <p>{personId ? "这位人物不存在、尚未确认，或不属于当前账号。" : "先核对这段关系中的我和 Ta，再翻开对应的剪贴册。"}</p>
    {!personId && <Link href={props.managementHref("people")}>核对我和 Ta</Link>}</FolioStatus>;
  const detailHref = props.personHref(data.person.id);
  const archiveUrl = new URL(detailHref, "http://localhost");
  archiveUrl.searchParams.set("section", "archive");
  const { name, label, suffix } = personIdentities(state.people)(data.person);
  const archiveHref = archiveUrl.pathname + archiveUrl.search;
  const reader = nav.sourceId && section === "archive" ? indexReader(data, nav.sourceId) : undefined;
  const status = <MaterialReadStatus key={"status-"+scope} details={details} archive={archive} archiveHref={archiveHref}
    recovered={!section && presentation.current.held && complete && !hasError} />;
  return <div className="person-scrapbook" data-flight-status={hasError ? "error" : complete ? "ready" : "pending"} data-person-book-id={section ? undefined : data.person.id}>
    {section === "archive" ? <PersonIndex key={scope} data={data} name={name} suffix={suffix} sectionHref={detailHref}
      manage={props.managementHref("records")} filter={(params?.get("filter") || "all") as Filter} query={query}
      session={session} meetingHref={meetingHref} remember={nav.rememberMeeting} openSource={nav.openSource}
      complete={complete} scope={scope} arrival={nav.indexArrival} sourceItem={reader?.material.id} status={status} /> : Cover ?
      <Cover key={scope} name={name} suffix={suffix} current={displayed.isCurrent}
        lead={displayed.materials.find(m => m.kind === "recent") ?? displayed.materials.find(m => m.kind === "archive")}
        shared={displayed.materials.find(m => m.kind === "shared")} latest={displayed.meetings[0]}
        source={(material, context) => <SourceLink className="folio-link" material={material} onSource={onSource} context={context} />}
        reopen={meeting => <MeetingLink className="folio-link" meeting={meeting} href={meetingHref} remember={nav.rememberMeeting} />}
        directory={props.directoryHref} onDirectory={event => returnToDirectory(event, props.accountId, relationshipId, data.person!.id)}
        archive={archiveHref} manage={props.managementHref("privacy")}
        onSettings={event => rememberSettings(event, props.accountId, relationshipId, data.person!.id)}
        pending={pending} complete={complete && !hasError} /> : <>
      <div className="scrap-pagebar"><Link href={props.directoryHref}>← 全部人物</Link></div>
      <Featured key={scope} data={displayed} name={label} onSource={onSource} meetingHref={meetingHref} remember={nav.rememberMeeting}
        archiveHref={archiveHref} manageHref={props.managementHref("privacy")} pending={pending} complete={complete}
        emptyConfirmed={complete && !data.materials.length && !data.meetings.length}
        entryScope={entryScope} /></>}
    {section !== "archive" && status}
    {nav.sourceId && <CompanionPersonReader binding={reader?.binding}
      material={section === "archive" ? reader?.material : data.materials.find(m => scrapbookReaderKey(m) === nav.sourceId)} fullId={nav.fullId}
      session={session} personId={data.person.id} personName={label} currentPerson={data.isCurrent}
      onFull={nav.openFull} onBack={nav.backReader} entry={nav.sourceEntry} />}
  </div>;
}
