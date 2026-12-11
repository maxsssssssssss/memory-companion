"use client";

import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { LEARNING_AUDIO_MAX_BYTES, LEARNING_AUDIO_BATCH_MAX_BYTES, LEARNING_BATCH_MAX_BYTES, LEARNING_BATCH_MAX_FILES, LEARNING_TEXT_MAX_BYTES, LEARNING_PDF_MAX_BYTES, LEARNING_PDF_BATCH_MAX_BYTES, LEARNING_PDF_BATCH_MAX_FILES, type LearningPage } from "@/lib/domain/learning";
import { LearningApiError, learningApi, learningErrorMessage } from "@/lib/client/learning-api";
import { ProductDialog } from "@/components/product-system/product-primitives";
import type { LearningPreparationRun } from "@/lib/domain/learning-preparation";
import styles from "./learning.module.css";
import book from "./learning-library.module.css";
import { useLearningUnsaved } from "./use-learning-unsaved";

type Draft = { id: string; title: string; kind: "text" | "txt" | "pdf" | "audio"; file: File };
type ImportIntent = "organize" | "prepare" | "save";

function importEffect(drafts: Draft[], intent: ImportIntent) {
  if (intent === "save") return `仅保存这 ${drafts.length} 份原件，稍后可在材料页查看。`;
  const hasPdf = drafts.some(draft => draft.kind === "pdf");
  const steps: string[] = [];
  if (hasPdf) steps.push("解析 PDF");
  if (drafts.some(draft => draft.kind === "audio")) steps.push("转写录音");
  const processing = steps.length ? `，${steps.join("、")}` : "";
  const organize = steps.length ? "后整理为阅读章节。" : "并整理为阅读章节。";
  const outcome = intent === "organize" ? organize : "，供之后出题。";
  return `保存这 ${drafts.length} 份材料${processing}${outcome}${hasPdf ? "PDF 识别不完整时，需确认可用范围。" : ""}`;
}

function checkBatch(items: Array<Pick<Draft, "kind" | "file">>) {
  const pdfs = items.filter((item) => item.kind === "pdf");
  const texts = items.filter((item) => item.kind === "text" || item.kind === "txt");
  const audios = items.filter((item) => item.kind === "audio");
  if (audios.length > 2 || audios.reduce((sum, item) => sum + item.file.size, 0) > LEARNING_AUDIO_BATCH_MAX_BYTES) throw new Error("每批最多 2 份录音、共 128 MiB，可分批追加。");
  if (pdfs.length > LEARNING_PDF_BATCH_MAX_FILES) throw new Error("每批最多 5 份 PDF，可继续分批追加。");
  if (texts.length > LEARNING_BATCH_MAX_FILES) throw new Error("每批最多 16 份文本，可继续分批追加。");
  if (pdfs.reduce((sum, item) => sum + item.file.size, 0) > LEARNING_PDF_BATCH_MAX_BYTES) throw new Error("本批 PDF 超过 50 MiB，请分批保存。");
  if (texts.reduce((sum, item) => sum + item.file.size, 0) > LEARNING_BATCH_MAX_BYTES) throw new Error("本批文本超过 4 MiB，请分批保存。");
}
export function LearningMaterialInput({ pageId, disabled, onSaved, onBusy, onPreparation, onAdd, onMaterials, hidden = false, showInput = true, showDetails = false, dialogOpen, onDialogChange, progress, advanced, advancedLabel = "按材料查看处理详情" }: {
  pageId: string; disabled: boolean; onSaved: (page: LearningPage) => void; onBusy: (busy: boolean) => void; onPreparation?: (run?: LearningPreparationRun) => void;
  onAdd?: () => void; onMaterials?: () => void;
  hidden?: boolean; showInput?: boolean; showDetails?: boolean; dialogOpen?: boolean; onDialogChange?: (open: boolean) => void; progress?: ReactNode; advanced?: ReactNode; advancedLabel?: string;
}) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [pasteState, setPasteState] = useState<"closed" | "open" | "added">("closed");
  const pasteOpen = pasteState === "open";
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [locked, setLocked] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [intent, setIntent] = useState<ImportIntent>("organize");
  const [localOpen, setLocalOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const pastePanel = useRef<HTMLDivElement>(null);
  const addedNote = useRef<string | null>(null);
  const dialogHost = useRef<HTMLDivElement>(null);
  const open = dialogOpen ?? localOpen;
  useLayoutEffect(() => {
    if (!addedNote.current) return;
    const row = document.getElementById(`learning-draft-${addedNote.current}`);
    addedNote.current = null;
    if (!row) return;
    row.dataset.appending = "";
    const [entry] = row.getAnimations?.() ?? [];
    const finish = () => { delete row.dataset.appending; };
    if (entry) void entry.finished.then(finish, finish);
    else finish();
    row.focus({ preventScroll: true });

    // A long batch can put the new row below the dialog even after the editor folds.
    // Reveal just the missing distance, following the fold's actual height.
    const editor = pastePanel.current;
    const scroller = row.closest("section")?.parentElement;
    const cells = row.querySelector<HTMLElement>(`.${book.ledgerCells}`);
    if (!editor || !scroller || !cells) return;
    const startHeight = editor.getBoundingClientRect().height;
    const top = row.getBoundingClientRect().top - startHeight;
    const bounds = scroller.getBoundingClientRect();
    const distance = top < bounds.top ? top - bounds.top : Math.max(0, top + cells.offsetHeight - bounds.bottom);
    if (!distance) return;
    const startScroll = scroller.scrollTop;
    if (!startHeight) { scroller.scrollTop = startScroll + distance; return; }
    const observer = new ResizeObserver(() => {
      if (document.activeElement !== row) { observer.disconnect(); return; }
      const remaining = editor.getBoundingClientRect().height;
      scroller.scrollTop = startScroll + distance * (1 - remaining / startHeight);
      if (!remaining) observer.disconnect();
    });
    observer.observe(editor);
    return () => observer.disconnect();
  }, [drafts, open, showInput]);
  const lastView = useRef({ open, showInput });
  useLayoutEffect(() => {
    if (lastView.current.open && open && lastView.current.showInput !== showInput) {
      const heading = dialogHost.current?.querySelector<HTMLElement>('[role="dialog"] > header h2');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        const body = heading.closest("header")?.nextElementSibling;
        if (body) body.scrollTop = 0;
      }
    }
    lastView.current = { open, showInput };
  }, [open, showInput]);
  const changeOpen = useCallback((open: boolean) => { setLocalOpen(open); onDialogChange?.(open); }, [onDialogChange]);
  const close = useCallback(() => { changeOpen(false); setNotice(value => value.startsWith("已保存") ? "" : value); }, [changeOpen]);
  const openAdd = onAdd ?? (() => changeOpen(true));
  const inFlight = useRef(false);
  useLearningUnsaved(Boolean(drafts.length || (pasteState !== "added" && (title.trim() || text.trim()))));
  const blocked = disabled || locked || reading;
  const add = (items: Draft[]) => {
    checkBatch([...drafts, ...items]);
    setDrafts((current) => [...current, ...items]); setNotice("");
  };
  return <>
    {dialogOpen === undefined && !hidden ? <button type="button" onClick={() => changeOpen(true)}>添加材料</button> : null}
    {!!drafts.length && !hidden && !open ? <button type="button" className={styles.draftReturn} onClick={openAdd}>待保存材料 · {drafts.length} 份，继续确认</button> : null}
    <div ref={dialogHost} className={`${styles.materialDialog} ${book.workDialog}`} data-view={showInput ? "add" : "result"}>
    <ProductDialog open={open} keepMounted onClose={close} title={showInput ? "添加材料" : "材料与进度"}>
    <section hidden={!showInput} aria-label="添加材料">
    <div className={book.importTools}>
      <div className={book.importActions}>
      <div className={book.fileEntry}>
        <button type="button" className={drafts.length ? book.lightButton : styles.primary} disabled={blocked} onClick={() => fileInput.current?.click()}>选择文件</button>
        <span>PDF、TXT 或录音，可多选</span>
      </div>
      <input ref={fileInput} className={styles.fileInput} aria-label="添加文件" tabIndex={-1} type="file" accept=".txt,.pdf,.mp3,.m4a,.mp4,.wav,.webm,.ogg,.opus,.flac,.aac,.mpga" multiple disabled={blocked} onChange={async event => {
        const files = Array.from(event.target.files ?? []); event.target.value = "";
        if (!files.length || inFlight.current) return;
        changeOpen(true);
        inFlight.current = true; setReading(true); onBusy(true); setError("");
        try {
          const imported: Draft[] = [];
          for (const file of files) {
            const kind = /\.pdf$/iu.test(file.name) ? "pdf" : /\.txt$/iu.test(file.name) ? "txt" : /\.(mp3|m4a|mp4|wav|webm|ogg|opus|flac|aac|mpga)$/iu.test(file.name) ? "audio" : null;
            if (!kind) throw new Error("请选择 PDF、UTF-8 TXT 或已有录音文件。");
            const limit = kind === "pdf" ? LEARNING_PDF_MAX_BYTES : kind === "audio" ? LEARNING_AUDIO_MAX_BYTES : LEARNING_TEXT_MAX_BYTES;
            if (file.size > limit) throw new Error(`${file.name} 超过单份文件大小限制，请拆分后添加。`);
            if (kind === "txt") {
              let content: string;
              try { content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()); }
              catch { throw new Error("TXT 不是有效的 UTF-8 文本，请转换编码后添加。"); }
              if (!content.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(content)) throw new Error("文本为空或包含非文本内容。");
            }
            imported.push({ id: crypto.randomUUID(), kind, file, title: file.name.replace(/\.(pdf|txt)$/iu, "").slice(0, 160) || "学习材料" });
          }
          add(imported);
        } catch (reason) { setError(reason instanceof Error ? reason.message : "无法添加文件。"); changeOpen(true); }
        finally { inFlight.current = false; setReading(false); onBusy(false); }
      }} />
      <button type="button" className={book.lightButton} aria-expanded={pasteOpen} aria-controls="learning-paste-fields"
        disabled={blocked} onClick={() => {
          if (pasteState === "added") { setTitle(""); setText(""); }
          setPasteState(pasteOpen ? "closed" : "open");
        }}>粘贴文本或笔记</button>
      </div>
      <div id="learning-paste-fields" ref={pastePanel} className={book.pastePanel} data-open={pasteOpen}
        inert={!pasteOpen} aria-hidden={!pasteOpen}>
      <div className={book.collapseClip}><div className={`${styles.stack} ${book.pasteFields}`}>
        <label>文本标题<input maxLength={160} value={title} disabled={blocked} onChange={event => setTitle(event.target.value)} /></label>
        <label>粘贴文本<textarea rows={6} value={text} disabled={blocked} onChange={event => setText(event.target.value)} placeholder="课堂笔记、阅读摘录或学习材料…" /></label>
        <button type="button" disabled={blocked || !title.trim() || !text.trim()} onClick={() => {
          setError("");
          try {
            const file = new File([text], "pasted-text.txt", { type: "text/plain;charset=utf-8" });
            if (file.size > LEARNING_TEXT_MAX_BYTES) throw new Error("单份文本超过 1 MiB，请按自然章节拆分。");
            if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) throw new Error("材料包含非文本内容，请检查后再添加。");
            const id = crypto.randomUUID();
            add([{ id, title: title.trim(), kind: "text", file }]);
            addedNote.current = id;
            setPasteState("added");
          } catch (reason) { setError(reason instanceof Error ? reason.message : "无法添加文本。"); changeOpen(true); }
        }}>加入本次材料</button>
      </div></div>
      </div>
    </div>
    {drafts.length ? <div className={book.batchLedger}>
      <h3>等待确认 · {drafts.length} 份材料</h3>
      <div className={book.ledgerHead} aria-hidden="true"><span>材料名称</span><span>类型</span><span>状态</span><span>操作</span></div>
      <ul>{drafts.map((draft) => <li key={draft.id} id={`learning-draft-${draft.id}`} tabIndex={-1}
        aria-labelledby={`learning-name-${draft.id}`} aria-describedby={`learning-status-${draft.id}`} data-file={draft.kind !== "text" || undefined}>
        <div className={book.collapseClip}><div className={book.ledgerCells}>
        <strong id={`learning-name-${draft.id}`}>{draft.kind === "text" ? draft.title : draft.file.name}</strong>
        <span>{draft.kind === "pdf" ? "PDF" : draft.kind === "audio" ? "录音" : draft.kind === "txt" ? "TXT" : "笔记"}</span>
        <span id={`learning-status-${draft.id}`}>{saving ? "保存中" : locked ? "待核对" : "待保存"}</span>
        <button className={book.textAction} disabled={blocked} type="button" aria-label={`移除待保存材料 ${draft.title}`} onClick={() => setDrafts((items) => items.filter((item) => item.id !== draft.id))}>移除</button>
        </div></div>
      </li>)}</ul>
      <div className={book.commitArea}>
        <label>保存后<select value={intent} disabled={blocked} onChange={event => setIntent(event.target.value as typeof intent)}>
          <option value="organize">整理阅读框架</option>
          <option value="prepare">准备练习材料</option>
          <option value="save">只保存原件</option>
        </select></label>
      <p id="learning-import-effect">{importEffect(drafts, intent)}</p>
      <button type="button" className={styles.primary} aria-describedby="learning-import-effect" disabled={disabled || saving || reading} onClick={async () => {
        if (inFlight.current) return;
        inFlight.current = true; onBusy(true); setLocked(true); setSaving(true); setError(""); setNotice("");
        const form = new FormData();
        form.set("intent", intent);
        form.set("materials", JSON.stringify(drafts.map(({ id, title, kind }) => ({ id, title, kind }))));
        for (const draft of drafts) form.append("files", draft.file);
        try {
          const result = await learningApi.save(pageId, form);
          const details = (result.preparation ?? []).map(item => {
            const name = drafts.find(d => d.id === item.materialId)?.title ?? "材料";
            return item.status === "needs_range" ? `${name}：已保存，请在处理详情中选择解析范围。`
              : item.status === "unavailable" ? `${name}：${learningErrorMessage(new LearningApiError(503, item.error ?? "request_failed"))}`
              : item.status === "already_started" ? `${name}：已有处理记录，可查看状态或手动恢复。`
              : `${name}：已开始或等待处理，可在此查看进度。`;
          });
          onSaved(result.page);
          setNotice(result.run && onPreparation ? "" : [`已保存：${drafts.length}/${drafts.length}`, ...details].join("\n"));
          setDrafts([]); setLocked(false); onPreparation?.(result.run);
        } catch (reason) {
          setError(learningErrorMessage(reason));
          if (reason instanceof LearningApiError && [400, 413, 422].includes(reason.status)) {
            setLocked(false); setNotice("保存失败，本批未保存。可移除不支持的文件后再次保存。");
          } else setNotice("本批保存尚未确认；重试会沿用本次提交，不会重复创建。");
        }
        finally { inFlight.current = false; setSaving(false); onBusy(false); }
      }}>{saving ? `正在保存 ${drafts.length} 份…` : locked ? "重试保存材料" : `${intent === "organize" ? "开始整理" : intent === "prepare" ? "准备材料" : "只保存"} · ${drafts.length} 份`}</button>
      </div>
      <p className={book.draftNote}>离开或刷新页面会清空待保存材料。</p>
    </div> : null}
    {reading ? <p role="status">正在准备文件…</p> : null}
    {notice ? <p role="status" style={{ whiteSpace: "pre-line" }}>{notice}</p> : null}
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    {notice.startsWith("已保存") && onMaterials ? <button type="button" className={book.lightButton} onClick={onMaterials}>查看材料</button> : null}
    <details className={book.disclosure}><summary>支持的文件与大小</summary>
      <p>PDF 单份上限 20 MiB、200 页，每批最多 5 份、共 50 MiB。请使用未加密的文件。</p>
      <p>文本与 UTF-8 TXT 单份上限 1 MiB，每批最多 16 份、共 4 MiB。</p>
      <p>录音单份上限 64 MiB、2 小时，每批最多 2 份、共 128 MiB。原音保留至主动删除，暂不支持回听。</p>
    </details>
    </section>
    <div hidden={showInput}>
      {progress ?? <p className={book.noRun}>尚无整理任务</p>}
      {drafts.length ? <button type="button" className={book.lightButton} onClick={openAdd}>待保存材料 · {drafts.length} 份，继续确认</button> : null}
      {advanced ? <details open={(dialogOpen && showDetails) || undefined} className={book.disclosure}><summary>{advancedLabel}</summary>{advanced}</details> : null}
    </div>
    </ProductDialog>
    </div>
  </>;
}
