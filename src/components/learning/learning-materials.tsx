"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { LearningMaterial, LearningPage, LearningSource } from "@/lib/domain/learning";
import { LEARNING_INVALIDATION_CHANNEL, learningApi, learningErrorMessage } from "@/lib/client/learning-api";
import { ProductDialog } from "@/components/product-system/product-primitives";
import PdfOriginal from "./learning-pdf-viewer";
import book from "./learning-library.module.css";
import styles from "./learning.module.css";

function displayName(item: LearningMaterial) {
  return (item.kind !== "text" && item.filename) || item.title;
}

function materialStatus(item: LearningMaterial) {
  if (item.kind === "pdf") return item.pdfStudy ? `可用范围 ${item.pdfStudy.physicalPages.length}/${item.pdf?.pageCount} 页 · 内容未核实` : "原件已保存 · 尚无可用学习范围";
  if (item.kind === "audio") {
    switch (item.audio?.transcription) {
      case "completed": return "转写完成";
      case "processing": return "正在转写";
      case "failed": return "转写未完成，原音保留";
      default: return "原音已保存，尚未转写";
    }
  }
  return item.kind === "txt" ? "TXT 原文" : "粘贴文本";
}

function timeLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
}

function TextOriginal({ pageId, item, initialOffset, onOffset, onProgress }: {
  pageId: string; item: LearningMaterial; initialOffset: number; onOffset: (offset: number) => void; onProgress: () => void;
}) {
  const [source, setSource] = useState<LearningSource | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const savedOffset = useRef(initialOffset);
  const unavailable = item.kind === "audio" && item.audio?.transcription !== "completed";
  useEffect(() => {
    if (unavailable) return;
    let current = new AbortController();
    const read = async () => {
      current.abort(); current = new AbortController();
      const { signal } = current;
      try {
        const result = await learningApi.source(pageId, item.id, signal);
        if (signal.aborted) return;
        if (result.source.material.id !== item.id) throw new Error("source_changed");
        setSource(result.source); setError("");
      } catch (reason) {
        if (!signal.aborted) { setSource(null); setError(learningErrorMessage(reason)); }
      }
    };
    void read();
    const refresh = () => { if (!document.hidden) void read(); };
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(LEARNING_INVALIDATION_CHANNEL) : null;
    if (channel) channel.onmessage = event => { if (event.data?.pageId === pageId) { setSource(null); refresh(); } };
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { current.abort(); channel?.close(); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [pageId, item.id, unavailable, attempt]);
  useLayoutEffect(() => { if (source && scroll.current) scroll.current.scrollTop = savedOffset.current; }, [source]);
  if (unavailable) return <div className={book.paperStatus}><h2>{displayName(item)}</h2><p>{materialStatus(item)}</p><button type="button" onClick={onProgress}>查看处理详情</button></div>;
  if (error || !source) return <div className={book.paperStatus} role={error ? "alert" : "status"}>
    <h2>{displayName(item)}</h2><p>{error || "正在读取原文…"}</p>
    {error ? <button type="button" onClick={() => { setError(""); setAttempt(n => n + 1); }}>重试读取原文</button> : null}
  </div>;
  return <div ref={scroll} className={book.textScroll} tabIndex={0} aria-label={`${displayName(item)}原文`} onScroll={event => {
    savedOffset.current = event.currentTarget.scrollTop; onOffset(savedOffset.current);
  }}>
    <article className={book.textOriginal}>
      <h2>{displayName(item)}</h2>
      {item.kind === "audio" ? <p className={book.transcriptNote}>录音转写 · 时间位置来自 ASR，文字可能有误。</p> : null}
      {source.paragraphs.map(p => <div key={p.number}>
        <span className={book.locator}>{p.startSeconds === undefined ? `第 ${p.number} 段` : `${timeLabel(p.startSeconds)}${p.endSeconds === undefined ? "" : " – " + timeLabel(p.endSeconds)}`}</span>
        <p>{p.text}</p>
      </div>)}
    </article>
  </div>;
}

export function LearningMaterials({ page, selected, busy, preparing, saving, selectionError, onRetry, onSelect, onOrganize, onProgress, onSource, onDelete }: {
  page: LearningPage; selected: string[]; busy: boolean; preparing: boolean; saving: boolean; selectionError: string;
  onRetry: () => void; onSelect: (id: string, checked: boolean) => void; onOrganize: () => void;
  onProgress: () => void; onSource: (id: string, position?: number) => void; onDelete: (item: LearningMaterial) => void;
}) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const offsets = useRef(new Map<string, number>());
  const pdfPages = useRef(new Map<string, number>());
  const switchButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const current = page.materials.find(item => item.id === previewId) ?? page.materials[0];
  const closeList = useCallback(() => {
    setListOpen(false);
    if (listOpen) requestAnimationFrame(() => switchButton.current?.focus({ preventScroll: true }));
  }, [listOpen]);
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 780px)");
    if (!media) return;
    const update = () => { if (!media.matches) setListOpen(false); };
    update(); media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  if (!current) return <section className={book.emptyPaper}><h2>还没有已保存材料</h2><p>从「添加材料」放入第一份课件、录音或笔记。</p></section>;
  const rows = <ul className={book.files} aria-label="材料清单">{page.materials.map(item => <li key={item.id} data-current={current.id === item.id}>
    <label className={book.check}><input type="checkbox" checked={selected.includes(item.id)} disabled={busy}
      aria-label={`${displayName(item)}，用于本次学习范围`} onChange={event => onSelect(item.id, event.target.checked)} /></label>
    <button className={book.fileName} type="button" aria-current={current.id === item.id ? "true" : undefined}
      aria-label={`预览 ${displayName(item)}`} onClick={() => { setPreviewId(item.id); closeList(); }}>{displayName(item)}</button>
  </li>)}</ul>;
  const scope = <div className={book.scope}>
    <span id={id} className={book.selected}>已选 {selected.length} 份</span>
    <span className={styles.srOnly} role="status">{saving ? "正在保存选择…" : !selectionError ? "选择已自动保存" : ""}</span>
    {selectionError ? <div className={styles.error} role="alert"><p>{selectionError}</p><p>选择尚未保存，本地选择已保留</p>
      <button type="button" onClick={onRetry} disabled={saving}>重试保存选择</button></div> : null}
    <button type="button" className={styles.primary} aria-describedby={id} disabled={!selected.length || busy || preparing || !!selectionError}
      onClick={() => { setListOpen(false); onOrganize(); }}>整理所选材料</button>
  </div>;
  return <section className={book.desk} aria-label="学习材料">
    <div className={book.previewColumn} inert={listOpen || undefined}>
      <div className={book.mobilePicker}><strong>{displayName(current)}</strong>
        <button ref={switchButton} type="button" aria-haspopup="dialog" aria-expanded={listOpen} onClick={() => setListOpen(true)}>切换材料</button></div>
      <section className={book.paper} aria-label={`原件预览：${displayName(current)}`} data-material-id={current.id}>
        {current.kind === "pdf" && current.pdf
          ? <PdfOriginal key={current.id} pageId={page.id} material={current} initialPage={pdfPages.current.get(current.id) ?? 1}
              onPaperPage={n => pdfPages.current.set(current.id, n)} />
          : <TextOriginal key={current.id} pageId={page.id} item={current} initialOffset={offsets.current.get(current.id) ?? 0}
              onOffset={n => offsets.current.set(current.id, n)} onProgress={onProgress}/>}
      </section>
      <div className={book.paperTools}>
        <details><summary>原件详情</summary><p>{displayName(current)} · {materialStatus(current)}</p>
          {current.pdf?.compatibilityWarnings?.some(w => w.code === "long_name_preserved") ? <p>较长 PDF 名称已完整保留。</p> : null}
          {current.pdf?.compatibilityWarnings?.some(w => w.code === "font_hinting_removed") ? <p>部分字体已停用无效微调指令，请核对原页显示。</p> : null}
          {current.kind === "pdf" || current.kind === "audio" ? <button className={book.quiet} type="button" onClick={onProgress}>查看处理详情</button> : null}
          <button className={book.quiet} type="button" disabled={busy} aria-label={`删除材料 ${current.title}`} onClick={() => onDelete(current)}>删除材料</button>
        </details>
        {current.kind === "pdf" && !current.pdfStudy ? <button type="button" className={book.quiet} onClick={onProgress}>尚无解析范围 · 查看授权</button> : null}
        <button className={book.quiet} type="button" aria-label={`${current.kind === "pdf" ? "查看原页" : "查看原文"} ${current.title}`}
          onClick={() => onSource(current.id, current.kind === "pdf" ? pdfPages.current.get(current.id) : undefined)}>展开原件</button>
      </div>
    </div>
    <aside className={book.rail} aria-label="学习范围" inert={listOpen || undefined}>
      {!listOpen ? rows : null}
      {!listOpen ? scope : null}
    </aside>
    <ProductDialog title="切换材料" open={listOpen} interactive onClose={closeList}
      footer={<div className={book.listFooter}>{scope}<button type="button" onClick={closeList}>返回预览</button></div>}>{rows}
    </ProductDialog>
  </section>;
}
