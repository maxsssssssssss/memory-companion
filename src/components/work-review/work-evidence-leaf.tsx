"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { WorkEvidenceView, WorkMeetingDetail, WorkReviewApi } from "@/lib/client/work-review-api";
import { WorkReviewApiError } from "@/lib/client/work-review-api";
import { formatEvidenceTime } from "./work-review-shared";
import a from "./work-archive.module.css";

export type EvidenceSelection = Readonly<{
  ownerId: string; title: string; publicationId: string; segmentId: string; trigger: HTMLElement | null;
}>;
type Reading = { selection: EvidenceSelection; evidence?: WorkEvidenceView; speaker?: string; error?: string; retry?: boolean };

function resolveSource(detail: WorkMeetingDetail, selected: EvidenceSelection): Reading {
  const owner = [...detail.candidates.filter(c => c.status === "pending_review"), ...detail.findings].find(c => c.id === selected.ownerId);
  const sources = owner ? [...owner.evidence, ...(owner.planChangeStages ?? []).flatMap(stage => stage.evidence)] : [];
  const evidence = sources.find(e => e.segmentId === selected.segmentId && e.publicationId === selected.publicationId);
  if (!evidence || !detail.transcriptSegments.some(s => s.id === evidence.segmentId)) {
    return { selection: selected, error: "这条来源已失效或已移除。" };
  }
  return { selection: selected, evidence, speaker: detail.speakerAliases.find(alias => alias.rawLabel === evidence.rawSpeakerLabel)?.displayLabel };
}

export function WorkEvidenceLeaf({ api, detail, selected, closing, onClose, onExited, onLocate }: Readonly<{
  api?: WorkReviewApi; detail: WorkMeetingDetail; selected: EvidenceSelection; closing: boolean;
  onClose: () => void; onExited: () => void; onLocate: (source: EvidenceSelection) => void;
}>) {
  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState<Reading | null>(null);
  const latest = useRef({ onClose, onExited, closing });
  useLayoutEffect(() => { latest.current = { onClose, onExited, closing }; });
  const [narrow, setNarrow] = useState(() => typeof matchMedia === "function" && matchMedia("(max-width:850px)").matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia("(max-width:850px)");
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (closing) return;
    const controller = new AbortController();
    setReading(null);
    const read = async () => {
      try {
        const current = api ? await api.getMeeting(detail.meeting.id, controller.signal) : detail;
        if (!controller.signal.aborted) setReading(resolveSource(current, selected));
      } catch (e) {
        if (controller.signal.aborted) return;
        const gone = e instanceof WorkReviewApiError && [401,403,404,410].includes(e.status);
        setReading({ selection: selected, error: gone ? "来源已失效或当前账号无权查看。" : "暂时无法读取原文。", retry: !gone });
      }
    };
    void read();
    return () => controller.abort();
  }, [api, detail, selected, attempt, closing]);

  useLayoutEffect(() => {
    if (closing) return;
    closeButton.current?.focus({ preventScroll:true });
  }, [selected, closing]);
  useEffect(() => {
    if (closing) return;
    function onKey(e: KeyboardEvent) {
      if(e.key === "Escape") { e.preventDefault(); latest.current.onClose(); }
      if(!narrow || e.key !== "Tab" || !panel.current) return;
      const elements = Array.from(panel.current.querySelectorAll<HTMLElement>("button:enabled,summary,[href]")).filter(el => el.getClientRects().length);
      const first = elements[0], last = elements.at(-1);
      if(e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      if(!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
    document.addEventListener("keydown",onKey);
    return () => document.removeEventListener("keydown",onKey);
  }, [narrow, closing]);

  const animation = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    const outgoing = closing;
    const settle = () => { if (outgoing && latest.current.closing) latest.current.onExited(); };
    const old = animation.current;
    const from = old ? { transform:getComputedStyle(el).transform, opacity:getComputedStyle(el).opacity }
      : outgoing ? { transform:"translateX(0)",opacity:1 } : { transform:"translateX(16px)",opacity:0 };
    old?.cancel();
    if (!el.animate || reduced?.matches) { settle(); return; }
    const next = el.animate([from, { transform:outgoing ? "translateX(16px)" : "translateX(0)", opacity:outgoing ? 0 : 1 }],
      { duration:outgoing ? 175 : 220, easing:"cubic-bezier(.22,.72,.22,1)", fill:"both" });
    animation.current = next;
    next.onfinish = settle;
    const stopMotion = () => { if(reduced?.matches) { next.cancel(); settle(); } };
    reduced?.addEventListener("change",stopMotion);
    return () => { next.onfinish=null; reduced?.removeEventListener("change",stopMotion); };
  }, [closing]);
  useEffect(() => () => { animation.current?.cancel(); }, []);

  const data = reading?.selection === selected ? reading : null;
  const evidence = data?.evidence;
  return <>
    <div className={a.scrim} aria-hidden="true" onClick={onClose} />
    <aside ref={panel} className={a.leaf} role="dialog" aria-modal={narrow || undefined} aria-label="来源核对" data-closing={closing || undefined}>
      <header className={a.leafHeader}><h2>会议原文</h2><button type="button" ref={closeButton} aria-label="关闭原文附页" onClick={onClose}>×</button></header>
      <div className={a.leafBody} key={selected.ownerId + selected.segmentId}>
        <h3>{selected.title}</h3>
        {data?.error ? <div role="alert"><p>{data.error}</p>{data.retry && <button type="button" className={a.secondary} onClick={() => setAttempt(n => n+1)}>重新读取原文</button>}</div>
          : evidence ? <>
            <time>{formatEvidenceTime(evidence.startSeconds,evidence.endSeconds)}</time>
            {data.speaker && <small>{data.speaker}</small>}
            <blockquote>{evidence.text}</blockquote>
            {(evidence.contextBefore || evidence.contextAfter) && <details><summary>查看上下文</summary>{evidence.contextBefore && <p>{evidence.contextBefore}</p>}{evidence.contextAfter && <p>{evidence.contextAfter}</p>}</details>}
            <button type="button" className={a.link} onClick={() => onLocate(selected)}>在完整原文中定位 →</button>
          </> : <p role="status">正在读取原文…</p>}
      </div>
    </aside>
  </>;
}
