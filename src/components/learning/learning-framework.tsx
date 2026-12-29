"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LearningMaterial } from "@/lib/domain/learning";
import type { FrameworkChapter, FrameworkNode, FrameworkView } from "@/lib/domain/learning-framework";
import { learningInvalidationChannel, LearningApiError, learningApi, learningErrorMessage } from "@/lib/client/learning-api";
import styles from "./learning.module.css";
import { LearningText, LearningSurfaceLoading } from "./learning-text";
import type { OverviewView } from "@/lib/domain/learning-study";
import { useLearningCitation } from "./learning-citation";
import { LearningRelations, LearningNodeConversation } from "./learning-study";
import { useLearningUnsaved } from "./use-learning-unsaved";
import { useLearningReadingKey } from "./learning-reading-state";
import { useLearningReadingPosition } from "./use-learning-reading-position";

type Editor = { chapter: FrameworkChapter; node?: FrameworkNode; title: string; explanation: string; note: string; noteOnly?: boolean };
// Old model overviews remain stored verbatim. Omit only their retired coverage sentences in the reader.
function overviewForDisplay(text: string | null) {
  if (!text?.includes("未覆盖全文")) return text;
  return text.split(/(?<=[。！？!?；;\n])/u).filter(sentence => !sentence.includes("未覆盖全文")).join("").trim();
}
export function LearningFramework({ courseTitle, onPractice, pageId, materials, selected, disabled, saveSelection, onSource, refreshKey = 0, preparationActive = false, onPrepare, readingActive = true }: {
  courseTitle?: string; onPractice?: () => void;
  pageId: string; materials: LearningMaterial[]; selected: string[]; disabled: boolean;
  refreshKey?: number; preparationActive?: boolean; onPrepare?: () => Promise<void>; readingActive?: boolean;
  saveSelection: () => Promise<void>; onSource: (materialId: string, paragraph: number, parsed?: import("@/lib/domain/learning-pdf-study").ParsedTextBinding) => void;
}) {
  const [view, setView] = useState<FrameworkView | null>(null);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [openConversations, setOpenConversations] = useState<Set<string>>(() => new Set());
  const [conversation, setConversation] = useState<string | null>(null);
  const readingKey = useLearningReadingKey(pageId);
  const { reader, map, chapterId, chooseChapter, readInMap, mapOpen, toggleMap } = useLearningReadingPosition({
    readingKey, pageId, chapters: view?.chapters ?? [], ready: view !== null, active: readingActive,
  });
  const resolveCitation = useLearningCitation(onSource);
  const [overview, setOverview] = useState<OverviewView | null>();
  const [receipt, setReceipt] = useState("");
  const editTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (editor || saving) return;
    const trigger = editTrigger.current;
    editTrigger.current = null;
    if (trigger?.isConnected && !trigger.closest("[hidden], [inert]") && document.activeElement === document.body) {
      trigger.focus({ preventScroll: true });
    }
  }, [editor, saving]);
  useEffect(() => { if (!receipt) return; const id=setTimeout(() => setReceipt(""), 2500); return () => clearTimeout(id); }, [receipt]);
  const [directory, setDirectory] = useState("framework");
  const [managing, setManaging] = useState(false);
  const [showGenerate, setShowGenerate] = useState(false);
  const closeConversation = useCallback(() => setConversation(null), []);
  const dirty = Boolean(editor && (editor.title !== (editor.node?.title ?? editor.chapter.title)
    || editor.explanation !== (editor.node?.explanation ?? editor.chapter.explanation) || editor.note !== (editor.node?.note ?? "")));
  useLearningUnsaved(dirty);
  const [uncertain, setUncertain] = useState<{ id: string; ids: string[] } | null>(null);
  const alive = useRef(true);
  const mutation = useRef(false);
  const generating = useRef(false);
  const reads = useRef(0);
  const editorTitle = useRef<HTMLInputElement>(null);
  const active = view?.runs.some((r) => r.status === "generating" || r.status === "validating") ?? false;
  const audioPending = materials.some((m) => selected.includes(m.id) && m.kind === "audio" && m.audio?.transcription !== "completed");
  const pdfSelected = materials.some((m) => selected.includes(m.id) && m.kind === "pdf" && !m.pdfStudy);
  const reload = useCallback(async () => {
    const sequence = ++reads.current;
    try {
      const result = await learningApi.framework(pageId);
      if (alive.current && sequence === reads.current) setView(result.framework);
    } catch (reason) {
      if (!alive.current || sequence !== reads.current) return;
      setError(learningErrorMessage(reason));
      if (reason instanceof LearningApiError && [401, 404, 410].includes(reason.status)) { setView(null); setEditor(null); }
    }
  }, [pageId]);
  useEffect(() => {
    alive.current = true;
    void reload();
    const refresh = () => { void reload(); };
    window.addEventListener("focus", refresh);
    const channel = learningInvalidationChannel();
    if (channel) channel.onmessage = (event) => { if (event.data?.pageId === pageId) refresh(); };
    return () => { alive.current = false; reads.current++; channel?.close(); window.removeEventListener("focus", refresh); };
  }, [pageId, reload]);
  useEffect(() => {
    if (!active && !starting && !uncertain) return;
    const timer = setInterval(() => { void reload(); }, 1500);
    return () => clearInterval(timer);
  }, [active, starting, uncertain, reload]);
  useEffect(() => { void reload(); }, [materials, reload]);
  useEffect(() => { if (refreshKey) void reload(); }, [refreshKey, reload]);
  useEffect(() => {
    if (uncertain && view?.runs.some((r) => r.id === uncertain.id)) setUncertain(null);
  }, [view, uncertain]);
  useEffect(() => { editorTitle.current?.focus(); }, [editor?.chapter.id, editor?.node?.id]);

  const organize = async () => {
    if (generating.current || active || starting) return;
    generating.current = true; setStarting(true); setError("");
    const submission = uncertain ?? { id: crypto.randomUUID(), ids: [...selected] };
    try {
      if (onPrepare) { await onPrepare(); await reload(); return; }
      if (!uncertain) await saveSelection();
      // Retain the same ID if the HTTP outcome is unknown; never silently replay with a new ID.
      setUncertain(submission);
      const generated = await learningApi.organize(pageId, submission.id, submission.ids);
      if (alive.current && generated?.overviewError) setError(`章节已保存，关系总览未更新。${learningErrorMessage(new LearningApiError(409, generated.overviewError), "overview")}`);
      if (alive.current) setUncertain(null);
      await reload();
    } catch (reason) {
      if (alive.current) {
        setError(learningErrorMessage(reason));
        if (reason instanceof LearningApiError && (reason.status < 500 || reason.code === "learning_generation_not_configured")) setUncertain(null);
      }
      await reload();
    } finally { generating.current = false; if (alive.current) setStarting(false); }
  };
  const saveEditor = async () => {
    if (!editor || mutation.current) return;
    mutation.current = true; setSaving(true); setError("");
    try {
      await learningApi.editFramework(pageId, editor.node
        ? { kind: "node", chapterId: editor.chapter.id, revision: editor.chapter.revision, nodeId: editor.node.id,
          title: editor.title, explanation: editor.explanation, note: editor.note }
        : { kind: "chapter", chapterId: editor.chapter.id, revision: editor.chapter.revision, title: editor.title, explanation: editor.explanation });
      if (alive.current) { setEditor(null); setReceipt("修改已保存"); }
      await reload();
    } catch (reason) {
      if (alive.current) setError(learningErrorMessage(reason));
      if (!(reason instanceof LearningApiError) || reason.status >= 500) {
        try {
          const latest = (await learningApi.framework(pageId)).framework;
          const chapter = latest.chapters.find(c => c.id === editor.chapter.id);
          const value = editor.node ? chapter?.nodes.find(n => n.id === editor.node!.id) : chapter;
          if (alive.current && chapter && chapter.revision > editor.chapter.revision && value?.title === editor.title &&
            value.explanation === editor.explanation && (!editor.node || ("note" in value && value.note === editor.note))) {
            setEditor(null); setError(""); setReceipt("已核对，修改已保存");
          }
        } catch { /* Keep the original edit and its revision until a read succeeds. */ }
      }
      await reload();
    }
    finally { mutation.current = false; if (alive.current) setSaving(false); }
  };
  const move = async (chapter: FrameworkChapter, node: FrameworkNode, target: FrameworkChapter, position: number) => {
    if (mutation.current) return;
    mutation.current = true; setSaving(true); setError("");
    try {
      await learningApi.editFramework(pageId, { kind: "move", chapterId: chapter.id, revision: chapter.revision, nodeId: node.id,
        targetChapterId: target.id, targetRevision: target.revision, position });
      await reload();
    } catch (reason) { if (alive.current) setError(learningErrorMessage(reason)); await reload(); }
    finally { mutation.current = false; if (alive.current) setSaving(false); }
  };
  const openSource = async (chapter: FrameworkChapter, node: FrameworkNode, index: number) => {
    setError("");
    try {
      await resolveCitation(() => learningApi.frameworkSource(pageId, chapter.id, node.id, index));
    } catch (reason) { if (alive.current) setError(learningErrorMessage(reason)); }
  };
  const activeChapter = view?.chapters.find(c => c.id === chapterId)?.id ?? view?.chapters[0]?.id;
  const runOverviews = (view?.runs ?? []).filter(run => run.overview).flatMap((run, index) => {
    const text = overviewForDisplay(run.overview);
    return text ? [{ id: run.id, number: index + 1, text }] : [];
  });
  const current = view?.chapters.find(c => c.id === activeChapter);
  const currentIndex = current ? (view?.chapters.indexOf(current) ?? 0) : 0;
  const related = overview?.published && !overview.published.stale ? overview.published.result.items : [];
  const chapterNav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = chapterNav.current;
    const selected = nav?.querySelector<HTMLButtonElement>("button[aria-current]");
    if (!nav || !selected) return;
    const measure = () => nav.style.setProperty("--chapter-marker", (selected.offsetTop + 18) + "px");
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(nav);
    return () => observer?.disconnect();
  }, [activeChapter, view, directory]);
  const latestChapter = view?.chapters.find(c => c.id === editor?.chapter.id);
  const latestNode = latestChapter?.nodes.find(n => n.id === editor?.node?.id);
  const startEdit = (chapter: FrameworkChapter, node?: FrameworkNode, noteOnly = false) => {
    editTrigger.current = document.activeElement as HTMLElement; setError(""); setReceipt("");
    setEditor({chapter,node,noteOnly,title:node?.title ?? chapter.title,explanation:node?.explanation ?? chapter.explanation,note:node?.note ?? ""});
  };
  const editForm = editor ? <form className={styles.frameworkEditor} aria-label="编辑框架" onSubmit={event => { event.preventDefault(); void saveEditor(); }}>
    <h3>{editor.noteOnly ? "编辑个人笔记" : editor.node ? "编辑知识点与个人笔记" : "编辑章节"}</h3>
    {!editor.noteOnly ? <><label>标题<input ref={editorTitle} required maxLength={160} value={editor.title} disabled={saving} onChange={e => setEditor({ ...editor, title: e.target.value })} /></label>
    <label>解释<textarea aria-label="解释" required rows={6} maxLength={20000} value={editor.explanation} disabled={saving} onChange={e => setEditor({ ...editor, explanation: e.target.value })} /></label></> : null}
    {editor.node ? <label>个人笔记<textarea autoFocus={editor.noteOnly} aria-label="个人笔记" rows={4} maxLength={20000} value={editor.note} disabled={saving} onChange={e => setEditor({ ...editor, note: e.target.value })} /></label> : null}
    {latestChapter && latestChapter.revision !== editor.chapter.revision ? <div role="status"><p>此章节已更新。草稿已保留，请对照最新内容后继续。</p>
      <details><summary>查看最新保存的内容</summary><p>{latestNode?.explanation ?? latestChapter.explanation}</p>{latestNode?.note ? <p>个人笔记 · {latestNode.note}</p> : null}</details>
      <button type="button" disabled={saving || Boolean(editor.node && !latestNode)} onClick={() => { setEditor({...editor,chapter:latestChapter,node:latestNode,
        title:editor.title === (editor.node?.title ?? editor.chapter.title) ? latestNode?.title ?? latestChapter.title : editor.title,
        explanation:editor.explanation === (editor.node?.explanation ?? editor.chapter.explanation) ? latestNode?.explanation ?? latestChapter.explanation : editor.explanation,
        note:editor.note === (editor.node?.note ?? "") ? latestNode?.note ?? "" : editor.note}); setError(""); }}>保留草稿，采用最新版本</button></div> : null}
    <div className={styles.row}><button type="submit" disabled={saving} className={styles.primary}>{saving ? "正在保存…" : "保存修改"}</button>
      <button type="button" disabled={saving} onClick={() => { if (!dirty || window.confirm("修改尚未保存，确定放弃这些修改？")) setEditor(null); }}>取消编辑</button></div>
  </form> : null;
  return <section ref={reader} className={`${styles.section} ${styles.readingSection}`} aria-label="知识框架">
    <div className={styles.readerTools}><h2 className={styles.srOnly}>知识框架</h2><div className={styles.row}>
      {view?.chapters.length ? <><button type="button" aria-pressed={managing} onClick={() => setManaging(v => !v)}>编辑与管理</button><button type="button" aria-expanded={showGenerate} onClick={() => setShowGenerate(v => !v)}>整理新材料</button></> : null}
    </div></div>
    {view && !preparationActive && (showGenerate || !view.chapters.length || active || starting || uncertain) ? <div className={styles.generation}>
      <p className={styles.muted}>{onPrepare ? "准备选定材料并整理为新章节。已有正文、修改和笔记会保留。" : "将选定材料整理为新章节。已有正文、修改和笔记会保留。"}</p>
      <div className={styles.row}><button type="button" className={styles.primary} disabled={disabled || active || starting || (!uncertain && (!selected.length || (!onPrepare && (pdfSelected || audioPending))))} onClick={() => void organize()}>
        {starting || active ? "正在整理…" : uncertain ? "核对并继续本次整理" : "整理所选材料"}</button><span className={styles.muted}>已选 {selected.length} 份材料</span></div>
      {pdfSelected && !onPrepare ? <p role="status">所选 PDF 尚未设置可用学习范围，请到材料区完成解析并选择页码。不会忽略这份材料。</p> : null}
      {audioPending && !onPrepare ? <p role="status">所选录音尚未完成转写，请先到材料区转写。</p> : null}
    </div> : null}
    {error ? <div role="alert" className={styles.error}><p>{error}</p><button type="button" onClick={() => void reload()}>核对已保存内容</button></div> : null}
    {uncertain ? <p role="status">正在核对这次整理结果，请保留当前页面。核对完成前不会开始另一份整理。</p> : null}
    {!preparationActive ? view?.runs.map((run, index) => run.status === "completed" ? null : <p key={run.id} role="status" className={styles.muted}>
      {run.status === "failed" && <strong>第 {index + 1} 次整理 · </strong>}
      {run.status === "failed" ? learningErrorMessage(new LearningApiError(409, run.failure ?? "framework_provider_failed")) : run.status === "validating" ? "正在检查来源并保存章节…" : "正在整理章节，旧成果仍可阅读…"}
    </p>) : null}
    {!view ? <LearningSurfaceLoading title="正在读取框架…" /> : !view.chapters.length ? <p className={styles.muted}>{preparationActive ? "材料正在整理，完成后会在这里显示知识框架。" : "添加材料后即可开始整理。也可以选用已准备好的材料，直接进入练习。"}</p> : <div className={styles.readerLayout}>
      <aside className={styles.readerNav} aria-label="阅读目录">
        {courseTitle ? <div className={styles.courseName}><small>课程</small><strong>{courseTitle}</strong></div> : null}
        {current ? <div className={styles.chapterNumber}><span>章节</span><b>{String(currentIndex+1).padStart(2,"0")}</b><strong>{current.title}</strong></div> : null}
        <div className={styles.directoryTabs}><button type="button" aria-pressed={directory === "framework"} onClick={() => setDirectory("framework")}>AI 框架</button><button type="button" aria-pressed={directory === "materials"} onClick={() => setDirectory("materials")}>原材料</button></div>
        <label className={styles.mobileDirectory}>{directory === "framework" ? "当前章节" : "查看原材料"}<select value={directory === "framework" ? activeChapter ?? "" : ""} onChange={event => { if (directory === "framework") chooseChapter(event.target.value); else if (event.target.value) onSource(event.target.value, 1); }}>
          {directory === "framework" ? view.chapters.map(c => <option key={c.id} value={c.id}>{c.title}</option>) : <><option value="">选择材料查看</option>{materials.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</>}
        </select></label>
        {directory === "framework" ? <nav ref={chapterNav} aria-label="章节目录" className={styles.chapterChoices}>{view.chapters.map((chapter, i) => <button type="button" key={chapter.id} aria-current={activeChapter === chapter.id ? "location" : undefined} onClick={() => chooseChapter(chapter.id)}><span>{i + 1}. {chapter.title}</span></button>)}</nav>
          : <nav aria-label="原材料目录">{materials.map(m => <button type="button" key={m.id} onClick={() => onSource(m.id, 1)}>{m.title}<small>{m.kind === "pdf" ? "PDF 原页" : m.kind === "audio" ? "录音转写" : "文本原文"}</small></button>)}</nav>}
        {directory === "framework" && current?.nodes.length ? <details className={styles.nodeDirectory}><summary>本章知识点 · {current.nodes.length}</summary>{current.nodes.map(n => <button key={n.id} onClick={() => readInMap(current.id,n.id)}>{n.title}</button>)}</details> : null}
      </aside>
      <div className={styles.readerBody}>
        {view.chapters.map(chapter => <section hidden={activeChapter !== chapter.id} key={chapter.id} id={"chapter-" + chapter.id} tabIndex={-1} className={styles.frameworkChapter}>
          <div className={styles.chapterLead} data-waiting={overview === undefined || undefined}><div>{chapter.nodes.some(n => !n.edited) ? <p className={styles.eyebrow}>AI 整理</p> : null}<h2>{chapter.title}</h2><p className={styles.original}><LearningText>{chapter.explanation}</LearningText></p></div>
            {related.some(item => item.chapterIds.includes(chapter.id)) ? <aside aria-label="本章知识关系" className={styles.relationAside}><h3>知识关系</h3>{related.filter(item => item.chapterIds.includes(chapter.id)).slice(0,1).map(item => <div key={item.title}><strong>{item.title}</strong><ul>{item.chapterIds.map(id => <li key={id}>{view.chapters.find(c => c.id === id)?.title}</li>)}</ul></div>)}<button type="button" onClick={() => { toggleMap(true); requestAnimationFrame(() => {map.current?.scrollIntoView({block:"start"}); map.current?.querySelector("summary")?.focus({preventScroll:true});}); }}>查看完整图谱 <span aria-hidden="true">↗</span></button></aside> : null}
          </div>
          {managing ? <button type="button" disabled={saving || !!editor} onClick={() => startEdit(chapter)}>编辑章节</button> : null}
          {editor?.chapter.id === chapter.id && !editor.node ? editForm : null}
          {chapter.nodes.map((node, index) => <article key={node.id} id={"knowledge-" + node.id} tabIndex={-1} className={styles.frameworkNode} aria-label={node.title}>
            <div className={styles.knowledgeGrid}><div className={styles.knowledgeText}><h3>{node.title}</h3>{node.edited ? <p className={styles.eyebrow}>已编辑</p> : null}<p className={styles.original}><LearningText>{node.explanation}</LearningText></p>
            {node.supplement ? <aside className={styles.frameworkSupplement}><strong>补充解释 · 材料外</strong><p className={styles.original}>{node.supplement}</p></aside> : null}
            <div className={styles.nodeActions}><button type="button" aria-label="记笔记" disabled={saving || !!editor} onClick={() => startEdit(chapter,node,true)}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m4 17 1 4 4-1L21 8l-5-5L4 17Zm9-11 5 5M3 23h18"/></svg> 记笔记</button><button type="button" aria-expanded={conversation === node.id} onClick={() => { setOpenConversations(old => new Set([...old, node.id])); setConversation(node.id); }} aria-label="没看懂 / 继续追问"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M5 18l-2 4 6-3h5a8 8 0 0 0 0-16h-3a8 8 0 0 0-6 15Z"/><path d="M8 11h1m3 0h1m3 0h1"/></svg> 继续追问</button>
              <details><summary>更多</summary><button type="button" disabled={saving || !!editor} onClick={() => startEdit(chapter,node)}>编辑知识点 / 笔记</button></details></div>
            {managing ? <div className={styles.row}>
              <button type="button" disabled={saving || !!editor || index === 0} onClick={() => void move(chapter, node, chapter, index - 1)}>上移</button>
              <button type="button" disabled={saving || !!editor || index === chapter.nodes.length - 1} onClick={() => void move(chapter, node, chapter, index + 1)}>下移</button>
              <label>移动到章节<select aria-label="移动到章节" value="" disabled={saving || !!editor} onChange={event => { const target = view.chapters.find(c => c.id === event.target.value); if (target) void move(chapter, node, target, target.nodes.length); }}><option value="">选择目标章节</option>{view.chapters.filter(c => c.id !== chapter.id).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
            </div> : null}
            {editor?.node?.id === node.id ? editForm : null}
            </div>{node.note || node.sources.length ? <aside className={styles.marginNotes} aria-label={node.title+"的旁注"}>{node.note ? <aside className={styles.frameworkNote}><strong>个人笔记</strong><p className={styles.original}>{node.note}</p></aside> : null}{node.sources.length ? <div className={styles.referenceList}><strong>参考材料</strong><p className={styles.referencePreview}>{materials.find(m => m.id === node.sources[0].materialId)?.title ?? "来源已删除"}{node.sources[0].parsed ? ` · 第 ${node.sources[0].parsed.physicalPage} 物理页` : ` · 第 ${node.sources[0].paragraph} 段`}</p><details className={styles.sourceDisclosure}><summary>引用 · {node.sources.length}</summary><div className={styles.sources} aria-label="知识点来源">{node.sources.map((ref, ri) => {
              const material = materials.find(m => m.id === ref.materialId);
              return <button type="button" key={ri} disabled={!material} onClick={() => void openSource(chapter, node, ri)}>{material ? material.title + ' · ' + (ref.parsed ? '第 ' + ref.parsed.physicalPage + ' 物理页 · 来源区域' : ref.startSeconds !== undefined ? ref.startSeconds.toFixed(1) + '–' + ref.endSeconds?.toFixed(1) + ' 秒' : '第 ' + ref.paragraph + ' 段') : "来源已删除"}</button>;
            })}</div></details></div> : null}</aside> : null}</div>
          </article>)}
          {onPractice ? <footer className={styles.readFooter}><button type="button" className={styles.primary} onClick={onPractice}>开始练习 <span aria-hidden="true">→</span></button></footer> : null}
        </section>)}
        {/* Chapter transforms must not become the containing block for a fixed dialog.
            Keep visited conversations mounted so closing one preserves its draft. */}
        {view.chapters.flatMap(chapter => chapter.nodes.filter(node => openConversations.has(node.id)).map(node => (
          <LearningNodeConversation
            key={node.id} pageId={pageId} materials={materials} onSource={onSource}
            chapter={chapter} node={node} onSaved={reload} noteLocked={Boolean(editor)}
            open={chapter.id === activeChapter && conversation === node.id} onClose={closeConversation}
          />
        )))}
        <details ref={map} className={styles.relations} open={mapOpen} onToggle={event => { if (event.target === event.currentTarget) toggleMap(event.currentTarget.open); }}><summary>思维导图 · {view.chapters.length} 章</summary>
          <LearningRelations pageId={pageId} readingKey={readingKey} onOverview={setOverview} materials={materials} onSource={onSource} chapters={view.chapters} onChapter={id => readInMap(id)} onNode={readInMap}
            refreshKey={String(starting) + view.chapters.map(c => c.id + ':' + c.revision).join(',') + materials.map(m => m.id).join(',')} />
          {runOverviews.length > 0 ? <details><summary>历次整理说明</summary>{runOverviews.map(run => <div key={run.id}><h3>第 {run.number} 次整理</h3><p className={styles.original}>{run.text}</p></div>)}</details> : null}
        </details>
        {editor && editor.chapter.id !== activeChapter ? <p role="status">另一章有未关闭的编辑。<button onClick={() => chooseChapter(editor.chapter.id)}>回到编辑</button></p> : null}
      </div>
    </div>}
    <span role="status" className={styles.saveReceipt}>{receipt}</span>
  </section>;
}
