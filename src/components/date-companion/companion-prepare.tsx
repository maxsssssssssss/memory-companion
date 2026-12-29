"use client";

import Link from "next/link";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { PromiseVM, RecapItemVM, SourceRefVM } from "@/lib/domain/date-companion";

import styles from "./companion-prepare.module.css";

type CompanionPrepareProps = {
  items: RecapItemVM[];
  openPromises?: PromiseVM[];
  relationshipName?: string;
  latestInteractionId?: string;
  onOpenSource?: (source: SourceRefVM, segmentId: string) => Promise<void> | void;
  readingScope?: string;
  notebookId?: string | null;
  newDraft?: boolean;
};

const PREPARE_GROUPS = [
  { kind: "mentioned", title: "Ta 最近最在意的", empty: "还没有经你确认、能确定归给 Ta 的内容" },
  { kind: "moment", title: "上次聊到", empty: "还没有带真实来源、适合回看的片段" },
  { kind: "promise", title: "你答应过", empty: "目前没有待完成的约定" },
  { kind: "continue", title: "可以自然继续", empty: "还没有根据已确认原话整理出的开放问题" }
] as const;

function formatTimestamp(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

// The history entry gets only an opaque marker. Never put excerpts, account
// details or draft text in history, and never replay stale data on return.
type Visit = {
  token: string;
  scope: string;
  uploadId: string;
  segmentId: string;
  expanded: string[];
  sourceKey: string;
  top: number;
};
let visit: Visit | undefined;

export function matchesPrepareSource(scope: string | undefined, uploadId?: string | null, segmentId?: string | null) {
  return Boolean(scope && visit?.scope === scope && visit.uploadId === uploadId && visit.segmentId === segmentId);
}

function currentVisit(scope?: string) {
  if (!scope || typeof window === "undefined" || visit?.scope !== scope) return;
  if (window.history.state?.prepareVisit === visit.token) return visit;
}

function Fold({ title, open, toggle, kind, children }: {
  title: string;
  open: boolean;
  toggle: () => void;
  kind?: string;
  children: ReactNode;
}) {
  return (
    <details className={kind ? styles.letterCard : styles.sourceDetails} data-card-kind={kind} open={open}>
      <summary aria-expanded={open} onClick={event => { event.preventDefault(); toggle(); }}>
        <span>{title}</span>
        {!kind && <span>{open ? "收起" : "展开"}</span>}
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20">
          <path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </summary>
      {children}
    </details>
  );
}

function fromRecord(source: SourceRefVM) {
  return source.quote.trim() !== "";
}

export function CompanionPrepare(props: CompanionPrepareProps) {
  return <Reader key={props.readingScope} {...props}/>;
}

function Reader({
  items, latestInteractionId, onOpenSource, openPromises = [], relationshipName,
  readingScope, notebookId, newDraft
}: CompanionPrepareProps) {
  const [origin] = useState(() => currentVisit(readingScope));
  const [expanded, setExpanded] = useState(origin?.expanded ?? ["mentioned"]);
  const toggle = (key: string) => setExpanded(keys =>
    keys.includes(key) ? keys.filter(value => value !== key) : [...keys, key]);
  const target = useRef<HTMLButtonElement>(null);
  const restored = useRef(false);

  useLayoutEffect(() => {
    const button = target.current;
    if (!button || !origin || restored.current) return;
    // Back/forward and App Router both restore scroll during a route change.
    // Align to the live source after layout, including when earlier text reflows.
    const frame = requestAnimationFrame(() => {
      if (!button.isConnected || currentVisit(readingScope) !== origin) return;
      restored.current = true;
      button.focus({ preventScroll: true });
      const top = Math.max(8, Math.min(origin.top, innerHeight - button.offsetHeight - 8));
      window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [items, openPromises, origin, readingScope]);

  const validItems = items.filter(item => item.disposition === "kept" && item.sources.some(fromRecord));
  const validPromises = openPromises.filter(item => item.status === "open" && item.sources.some(fromRecord));
  const displayName = relationshipName?.trim() || "Ta";
  const discussion = "/date-companion/a/prepare" +
    (notebookId ? "?preparation=" + encodeURIComponent(notebookId) : newDraft ? "?draft=new" : "");

  function sourcesFor(rowKey: string, sources: SourceRefVM[]) {
    return (
      <Fold title="可以核对的原话" open={expanded.includes(rowKey)} toggle={() => toggle(rowKey)}>
        <ul className={styles.sourceList}>
          {sources.filter(fromRecord).map(source => {
            const segmentId = source.segmentIds[0];
            const canOpen = source.canOpenTranscript && segmentId;
            const sourceKey = JSON.stringify([rowKey, source.id, source.uploadId, segmentId]);
            return (
              <li className={styles.sourceItem} key={sourceKey}>
                <blockquote>{source.presentation === "direct_quote" ? "“" + source.quote + "”" : source.quote}</blockquote>
                <div className={styles.sourceMeta}>
                  <span>{[
                    source.recordingDate, source.speakerLabel,
                    source.presentation === "direct_quote" ? "直接原话" : "根据原话整理",
                    source.timeKnown !== false && Number.isFinite(source.startSeconds) && formatTimestamp(source.startSeconds)
                  ].filter(Boolean).join(" · ")}</span>
                  {canOpen && onOpenSource ? (
                    <button className={styles.sourceJump} ref={origin?.sourceKey === sourceKey ? target : undefined}
                      onClick={event => {
                        if (readingScope) {
                          const token = crypto.randomUUID();
                          window.history.replaceState({ ...window.history.state, prepareVisit: token }, "");
                          visit = {
                            token, scope: readingScope, uploadId: source.uploadId, segmentId, expanded, sourceKey,
                            top: event.currentTarget.getBoundingClientRect().top
                          };
                        }
                        void onOpenSource(source, segmentId);
                      }}
                      type="button">在完整文字稿中查看</button>
                  ) : canOpen ? (
                    <Link className={styles.sourceJump} href={"/date-companion/a/recap?segment=" + encodeURIComponent(segmentId) + "#full-transcript"}>在完整文字稿中查看</Link>
                  ) : <span>已保留可核对原话</span>}
                </div>
              </li>
            );
          })}
        </ul>
      </Fold>
    );
  }

  return (
    <section className={styles.spread} aria-labelledby="prepare-records-title">
      <header className={styles.folio}>
        <h1 id="prepare-records-title">见 {displayName} 之前，花半分钟想一想</h1>
        <p>这里只回看已确认的复盘线索和未完成的约定。</p>
        <div><span>本次准备</span><Link className={styles.sourceJump} href={discussion}>回到相处讨论</Link></div>
      </header>
      <section className={styles.letterStack} aria-label="见面前准备卡">
        {PREPARE_GROUPS.map(group => {
          const entries = group.kind === "promise" ? validPromises :
            validItems.filter(item => item.kind === group.kind);
          return (
            <Fold key={group.kind} kind={group.kind} title={group.title}
              open={expanded.includes(group.kind)} toggle={() => toggle(group.kind)}>
              {entries.length === 0 ? <p className={styles.prepareEmpty}>{group.empty}</p> :
                entries.map(item => {
                  const date = item.sources.find(fromRecord)?.recordingDate;
                  return (
                    <div className={styles.prepareItem} key={item.id}>
                      {date && <time dateTime={date}>{date}</time>}
                      <p>{"text" in item ? item.text : item.displayedText || item.proposedText}</p>
                      {sourcesFor(JSON.stringify([group.kind, item.id]), item.sources)}
                    </div>
                  );
                })}
            </Fold>
          );
        })}
      </section>
      <div className={styles.prepareActions}>
        <Link className={styles.sourceJump}
          href={latestInteractionId ? "/date-companion/a/recap?interaction=" + encodeURIComponent(latestInteractionId)
            : "/date-companion/a/recap"}>查看最近一次相处</Link>
        <Link className={styles.sourceJump} href="/date-companion/a/person">回到关于 Ta</Link>
      </div>
    </section>
  );
}
