"use client";

import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { createDailyReflectionApi, DailyReflectionApiError } from "@/lib/client/daily-reflection-api";
import type { DailyReflectionWorkingCardDetailView } from "@/lib/domain/daily-reflection-api";

import { CompanionTranscript, formatTimestamp, type CompanionTranscriptLine } from "../date-companion/companion-transcript";
import { ReflectionJDialog } from "./reflection-j-dialog";
import look from "./cards-a/card-look.module.css";
import { readingSourceLabels, readingSourceLines } from "./reflection-reading-data";
import styles from "./reflection-reading-result.module.css";

const iconPaths = {
  check: "m5 12 4 4L19 6",
  back: "M19 12H5m6-6-6 6 6 6",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  chevron: "m6 9 6 6 6-6",
  edit: "m14 4 6 6M4 20l5-1L21 7l-4-4L5 15z",
  quote: "M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a3 3 0 0 1 3-3ZM7 9h10M7 13h7",
  more: "M5 12h.01M12 12h.01M19 12h.01"
};

export function ReadingIcon({ name }: { name: keyof typeof iconPaths }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]} /></svg>;
}

export type ReadingSource = {
  key: string;
  segmentId: string | null;
  external?: { reflectionId: string; uploadId: string };
  returnToOrigin?: boolean;
};

type Evidence = DailyReflectionWorkingCardDetailView["evidence"][number];

export function ReflectionReadingQuotes({ id, open, evidence, unavailable, lines, reflectionId, showSource }: {
  id: string;
  open: boolean;
  evidence: readonly Evidence[];
  unavailable?: boolean;
  lines: CompanionTranscriptLine[];
  reflectionId: string;
  showSource(source: ReadingSource, trigger: HTMLElement): void;
}) {
  const groups = new Map<string, Evidence[]>();
  for (const item of evidence) {
    const group = groups.get(item.uploadId) ?? [];
    group.push(item);
    groups.set(item.uploadId, group);
  }

  return <div id={id} className={styles["result-quotes"]} data-open={open} inert={!open} aria-hidden={!open}>
    <div className={styles["result-quotes-inner"]}>
      <div className={styles["result-quotes-content"]}>
        {!groups.size && <p className={styles["result-notice"]}>没有可查看的原话</p>}
        {Array.from(groups, ([uploadId, group]) => {
          const first = group[0]!;
          const local = group.find((item) => lines.some((line) => line.id === item.sourceSegmentId && line.uploadId === uploadId));
          const external = first.sourceReflectionId && first.sourceReflectionId !== reflectionId
            ? { reflectionId: first.sourceReflectionId, uploadId } : undefined;
          const sourceLabel = first.effectiveOrigin === "user_reflection" || first.effectiveOrigin === "direct_conversation"
            ? readingSourceLabels[first.effectiveOrigin] : readingSourceLabels.unknown;
          return <section key={uploadId} aria-label={sourceLabel} className={styles["result-quote-group"]}>
            <p className={styles["result-source-meta"]}>{sourceLabel}</p>
            {group.map((item) => {
              const line = lines.find((entry) => entry.id === item.sourceSegmentId && entry.uploadId === uploadId);
              const rawSpeaker = item.speaker?.trim();
              const numbered = rawSpeaker?.match(/^speaker[\s_-]+(\d+)$/iu);
              const speaker = line?.speakerLabel || item.speakerDisplayName || (numbered ? `说话人 ${numbered[1]}` : rawSpeaker);
              return <figure data-source-id={item.sourceSegmentId} key={item.sourceSegmentId}>
                <blockquote className={styles["result-source-quote"]}>{item.text}</blockquote>
                <figcaption className={styles["result-source-meta"]}>
                  {speaker && <span>{speaker}</span>}
                  {Number.isFinite(item.startSeconds) && Number.isFinite(item.endSeconds) &&
                    <span>{formatTimestamp(item.startSeconds)}—{formatTimestamp(item.endSeconds)}</span>}
                </figcaption>
              </figure>;
            })}
            {!unavailable && (local || external) ? <button type="button" className={styles["result-link"]} onClick={(event) =>
              showSource({ key: id + ":" + uploadId, segmentId: (local ?? first).sourceSegmentId, external: local ? undefined : external },
                event.currentTarget)}>查看文字稿 <ReadingIcon name="arrow" /></button>
              : <p className={styles["result-notice"]}>{unavailable ? "这张卡片的原话已不可用。" : "只有这些片段，暂无完整文字稿"}</p>}
          </section>;
        })}
      </div>
    </div>
  </div>;
}

const api = createDailyReflectionApi();

function RecordingText({ lines, segmentId, reader }: {
  lines: CompanionTranscriptLine[]; segmentId: string | null; reader: RefObject<HTMLDivElement | null>;
}) {
  return <CompanionTranscript lines={lines}
    highlightedSegmentId={segmentId && lines.some(line => line.id === segmentId) ? segmentId : null}
    readerTitle="这段录音的文字" fullSearchPrompt="搜索这段录音的文字" countUnit="段" readingScrollRef={reader} />;
}

function TranscriptReader({ source, lines }: { source: ReadingSource; lines: CompanionTranscriptLine[] }) {
  const reader = useRef<HTMLDivElement>(null);
  const reflectionId = source.external?.reflectionId;
  const uploadId = source.external?.uploadId;
  const [remote, setRemote] = useState<CompanionTranscriptLine[] | "loading" | "missing" | "unavailable" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!reflectionId || !uploadId) return;
    let controller: AbortController;
    function read(id: string) {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      void api.get(id, signal).then(detail => {
        if (signal.aborted) return;
        if (detail.reflection.status === "deleted") setRemote("missing");
        else setRemote(detail.reflection.id === id && detail.upload?.id === uploadId ? readingSourceLines(detail) : "unavailable");
      }).catch(cause => {
        if (signal.aborted) return;
        if (cause instanceof DailyReflectionApiError && cause.status === 404) setRemote("missing");
        else if (cause instanceof DailyReflectionApiError && (cause.status === 403 || cause.code === "daily_reflection_evidence_unavailable")) setRemote("unavailable");
        else setRemote("error");
      });
    }
    const checkOnReturn = () => {
      if (document.hidden) controller.abort();
      else read(reflectionId);
    };
    read(reflectionId);
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", checkOnReturn);
    };
  }, [attempt, reflectionId, uploadId]);

  const transcript = source.external ? remote : lines;
  return <div ref={reader} className={styles["result-source-content"]} role="region" aria-label="录音文字阅读区" tabIndex={0}>
    {transcript === "missing" || transcript === "unavailable" ? <p role="alert" className={styles["result-notice"]}>{transcript === "missing" ? "找不到这条来源复盘。" : "这段录音的原始来源已不可用。"}</p>
      : transcript === "error" ? <><p role="alert" className={styles["result-notice"]}>暂时无法读取这段录音的文字。</p><button className={styles["result-link"]} type="button" onClick={() => { setRemote("loading"); setAttempt(value => value + 1); }}>重新读取</button></>
      : transcript === "loading" ? <p role="status" className={styles["result-notice"]}>正在读取录音文字…</p>
      : transcript.length > 0 ? <RecordingText lines={transcript} segmentId={source.segmentId} reader={reader} />
        : <p className={styles["result-notice"]}>暂无可读取的录音文字。</p>}
  </div>;
}

export function ReflectionReadingSource({ source, lines, close }: {
  source: ReadingSource | null;
  lines: CompanionTranscriptLine[];
  close: () => void;
}) {
  return <ReflectionJDialog className={styles["result-source-dialog"]} title="这段录音的文字" step={source ? "reading-source" : null} close={close}>
    {source && <TranscriptReader key={JSON.stringify([source.key, source.external?.reflectionId, source.external?.uploadId])} source={source} lines={lines} />}
  </ReflectionJDialog>;
}

/** The journal link opens the reader before its authorized session read resolves. */
export function JournalTranscript({ segmentId, lines, error, retry, close, children }: {
  segmentId: string;
  lines: CompanionTranscriptLine[] | null;
  error: string | null;
  retry(): void;
  close(): void;
  children: ReactNode;
}) {
  const leaving = useRef(false);
  const [exitNotice, setExitNotice] = useState<{ message: string | null; retryable: boolean } | null>(null);
  const reader = useRef<HTMLDivElement>(null);
  const hasSegment = lines?.some(line => line.id === segmentId);
  const notice = exitNotice ?? {
    message: error ?? (lines && !hasSegment ? "这段原话已无法定位。" : null),
    retryable: Boolean(error),
  };
  const ready = hasSegment && !notice.message && !exitNotice;

  function returnToJournal() {
    if (leaving.current) return;
    leaving.current = true;
    // Keep the last visible shell while the return route commits. A late read
    // must not fill a reader the user already dismissed.
    if (!ready) setExitNotice(notice);
    close();
  }

  return <>
    {ready ? children : null}
    <div className={`${look.look} ${styles["result-page"]} ${styles["journal-reader-host"]}`}>
      <ReflectionJDialog className={`${styles["result-source-dialog"]} ${styles["journal-source-dialog"]}`}
        step="reading-source" title="这段录音的文字" close={returnToJournal}>
        <div ref={reader} tabIndex={0} role="region" aria-label="录音文字阅读区" className={styles["result-source-content"]}>
          {ready && lines ? <RecordingText lines={lines} segmentId={segmentId} reader={reader} />
            : notice.message ? <>
              <p role="alert" className={styles["result-notice"]}>{notice.message}</p>
              {notice.retryable && <button type="button" className={styles["result-link"]} onClick={() => {
                if (leaving.current) return;
                reader.current?.focus({ preventScroll: true });
                retry();
              }}>重新读取</button>}
            </> : <p role="status" className={styles["result-notice"]}>正在核对来源复盘…</p>}
        </div>
      </ReflectionJDialog>
    </div>
  </>;
}
