"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { type LearningPage, type LearningSource } from "@/lib/domain/learning";
import type { LearningPreparationRun } from "@/lib/domain/learning-preparation";
import { LEARNING_INVALIDATION_CHANNEL, LearningApiError, learningApi, learningErrorMessage } from "@/lib/client/learning-api";
import { ProductDialog, ProductEvidence, ProductState } from "@/components/product-system/product-primitives";
import { LearningMaterials } from "./learning-materials";
import book from "./learning-library.module.css";
import { LearningMaterialInput } from "./learning-material-input";
import { LearningAudio } from "./learning-audio";
import { LearningFramework } from "./learning-framework";
import { LearningPdfStudy } from "./learning-pdf-study";
import { LearningQuiz } from "./learning-quiz";
import { LearningAgentPanel } from "./learning-agent-panel";
import { LearningPreparation } from "./learning-preparation";
import { LearningSurfaceLoading } from "./learning-text";
import styles from "./learning.module.css";
import { LearningCitation, type ResolveCitation } from "./learning-citation";
import { useLearningUnsaved } from "./use-learning-unsaved";
import { clearLearningReadingState, useLearningReadingKey } from "./learning-reading-state";

const LearningPdfViewer = dynamic(() => import("./learning-pdf-viewer"), { ssr: false, loading: () => <p role="status">正在打开 PDF 查看器…</p> });

export function LearningWorkspace({ pageId }: { pageId: string }) {
  return <LearningWorkspaceContent key={pageId} pageId={pageId} />;
}

function LearningWorkspaceContent({ pageId }: { pageId: string }) {
  const router = useRouter();
  const readingKey = useLearningReadingKey(pageId);
  const [page, setPage] = useState<LearningPage | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [source, setSource] = useState<LearningSource | null>(null);
  const [sourceError, setSourceError] = useState("");
  const [paragraph, setParagraph] = useState(1);
  const [regions,setRegions]=useState<Array<{physicalPage:number;box:[number,number,number,number]}>>([]);
  const sourceEpoch = useRef(0);
  const citationResolver = useRef<ResolveCitation | null>(null);
  const [resolving, setResolving] = useState(false);
  const [closingSource, setClosingSource] = useState(false);
  const [sourceRead, setSourceRead] = useState(0);
  const [citationError, setCitationError] = useState("");
  const [accessLost, setAccessLost] = useState(false);
  const [raw, setRaw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectionError, setSelectionError] = useState("");
  const [selectionSaving, setSelectionSaving] = useState(false);
  const [preparationEpoch, setPreparationEpoch] = useState(0);
  const [preparationReceipt, setPreparationReceipt] = useState<LearningPreparationRun | null>(null);
  const [frameworkEpoch, setFrameworkEpoch] = useState(0);
  const [preparationActive, setPreparationActive] = useState(false);
  const [materialDialogMode, setMaterialDialogMode] = useState<"add" | "progress" | "details">("progress");
  const [materialDialogOpen, setMaterialDialogOpen] = useState(false);
  const [preparationStatus, setPreparationStatus] = useState("查看材料");
  const [attempt, setAttempt] = useState(0);
  const [area, setArea] = useState("read");
  const readingSurface = useRef<HTMLDivElement>(null);
  const [visitedQuiz, setVisitedQuiz] = useState(false);
  const [visitedAgent, setVisitedAgent] = useState(false);
  const [expandedSource, setExpandedSource] = useState(false);
  const initialized = useRef(false);
  const scrollPositions = useRef<Record<string, number>>({});
  const [confirmation, setConfirmation] = useState<{ kind: "page" } | { kind: "material"; id: string; title: string } | null>(null);
  const mutating = useRef(false);
  const pageRef = useRef<LearningPage | null>(null);
  const selectedRef = useRef<string[]>([]);
  const selectionDirty = useRef(false);
  const selectionVersion = useRef(0);
  const selectionWork = useRef<Promise<void> | null>(null);
  const preparationSubmission = useRef<{ id: string; materialIds: string[] } | null>(null);
  const alive = useRef(true);
  const removed = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const publish = useCallback((value: LearningPage) => {
    if (!alive.current || removed.current || (pageRef.current && value.revision < pageRef.current.revision)) return;
    const previousIds = new Set(pageRef.current?.materials.map(item => item.id));
    const next = selectionDirty.current
      ? [...selectedRef.current.filter(id => value.materials.some(item => item.id === id)),
        ...value.materials.filter(item => !previousIds.has(item.id) && item.selected).map(item => item.id)]
      : value.materials.filter(item => item.selected).map(item => item.id);
    pageRef.current = value; selectedRef.current = next;
    setPage(value); setSelected(next);
  }, []);
  const saveSelection = useCallback((): Promise<void> => {
    if (selectionWork.current) return selectionWork.current;
    if (!selectionDirty.current || !pageRef.current) return Promise.resolve();
    setSelectionSaving(true); setSelectionError("");
    const work = (async () => {
      while (selectionDirty.current && pageRef.current && alive.current && !removed.current) {
        const version = selectionVersion.current;
        const result = await learningApi.select(pageId, pageRef.current.revision, [...selectedRef.current]);
        if (!alive.current || removed.current) return;
        if (result.page.revision < pageRef.current.revision) throw new LearningApiError(409, "source_changed");
        if (version === selectionVersion.current) selectionDirty.current = false;
        publish(result.page);
      }
    })().catch(reason => {
      if (alive.current) setSelectionError(learningErrorMessage(reason));
      throw reason;
    }).finally(() => { selectionWork.current = null; if (alive.current) setSelectionSaving(false); });
    selectionWork.current = work;
    return work;
  }, [pageId, publish]);
  const retrySelection = async () => {
    try {
      const { page: latest } = await learningApi.get(pageId);
      if (!alive.current || removed.current) return;
      if (pageRef.current && latest.revision < pageRef.current.revision) throw new LearningApiError(409, "source_changed");
      const ids = latest.materials.filter(item => item.selected).map(item => item.id);
      if (ids.length === selectedRef.current.length && ids.every(id => selectedRef.current.includes(id))) {
        selectionDirty.current = false;
        setSelectionError("");
      }
      publish(latest);
      await saveSelection();
    } catch (reason) { if (alive.current) setSelectionError(learningErrorMessage(reason)); }
  };
  const preparationUpdated = useCallback(async (runs: LearningPreparationRun[]) => {
    try {
      const result = await learningApi.get(pageId);
      if (!alive.current || removed.current) return;
      publish(result.page);
      if (runs.some(run => run.id === preparationSubmission.current?.id)) preparationSubmission.current = null;
      setFrameworkEpoch(value => value + 1);
    } catch (reason) {
      if (alive.current && reason instanceof LearningApiError && [401, 404, 410].includes(reason.status)) { setPage(null); setActive(null); setSource(null); }
      throw reason;
    }
  }, [pageId, publish]);
  const openProgress = () => { setMaterialDialogMode("progress"); setMaterialDialogOpen(true); };
  const openAdd = () => { setMaterialDialogMode("add"); setMaterialDialogOpen(true); };
  const receivePreparation = (run: LearningPreparationRun) => {
    setPreparationReceipt(run);
    if (run.status === "preparing" || run.status === "generating") setPreparationActive(true);
  };
  const showPreparation = (run: LearningPreparationRun) => {
    if (!alive.current || removed.current) return;
    receivePreparation(run);
    openProgress();
  };
  const prepareSelected = async () => {
    try { await saveSelection(); }
    catch (reason) {
      // The materials list already owns the range error and its in-place retry.
      if (area === "materials") return;
      throw reason;
    }
    const materialIds = [...selectedRef.current];
    const pending = preparationSubmission.current;
    if (pending) {
      const { runs } = await learningApi.preparation(pageId);
      const sameScope = pending.materialIds.length === materialIds.length && pending.materialIds.every(id => materialIds.includes(id));
      const confirmed = runs.find(run => run.id === pending.id);
      if (confirmed) {
        preparationSubmission.current = null; setPreparationEpoch(n => n + 1);
        if (sameScope) { showPreparation(confirmed); return; }
      } else if (!sameScope) {
        preparationSubmission.current = null;
      }
    }
    const request = preparationSubmission.current ?? { id: crypto.randomUUID(), materialIds };
    preparationSubmission.current = request;
    try {
      const { run } = await learningApi.startPreparation(pageId, request.id, request.materialIds);
      showPreparation(run);
      preparationSubmission.current = null;
    } catch (reason) {
      if (reason instanceof LearningApiError && reason.status < 500) preparationSubmission.current = null;
      throw reason;
    } finally { if (alive.current) setPreparationEpoch(value => value + 1); }
  };
  const closeDialog = useCallback(() => { if (!mutating.current) setConfirmation(null); }, []);
  const finishSource = useCallback(() => {
    setClosingSource(false); setActive(null); setSource(null); setRegions([]); setExpandedSource(false);
    setResolving(false); setCitationError(""); setSourceError(""); setAccessLost(false);
    citationResolver.current = null;
  }, []);
  const closeSource = useCallback(() => {
    sourceEpoch.current++; setClosingSource(true);
    const url = new URL(window.location.href);
    if (url.searchParams.has("material") && window.history.state?.learningSourcePage === pageId) { window.history.back(); return; }
    for (const key of ["material", "paragraph", "pdfPage"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
  }, [pageId]);
  useEffect(() => {
    if (!closingSource) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (preference?.matches) { finishSource(); return; }
    const timer = window.setTimeout(finishSource, 190);
    const stop = () => { if (preference?.matches) finishSource(); };
    preference?.addEventListener?.("change", stop);
    return () => { clearTimeout(timer); preference?.removeEventListener?.("change", stop); };
  }, [closingSource, finishSource]);
  const changeArea = (next: string) => {
    if (next === area) return;
    scrollPositions.current[area] = window.scrollY;
    if (next === "read" && area === "agent") setFrameworkEpoch(value => value + 1);
    setArea(next); if (next === "quiz") setVisitedQuiz(true); if (next === "agent") setVisitedAgent(true);
    const url = new URL(window.location.href); url.searchParams.set("view", next);
    window.history.pushState(window.history.state, "", url);
    if (next !== "read") requestAnimationFrame(() => window.scrollTo(0, scrollPositions.current[next] ?? 0));
  };
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setActive(query.get("material"));
    setParagraph(Math.max(1, Number(query.get("pdfPage") ?? query.get("paragraph")) || 1));
    const controller = new AbortController();
    void learningApi.get(pageId, controller.signal).then(({ page: value }) => {
      if (!controller.signal.aborted) {
        publish(value); setError("");
        if (!initialized.current) {
          const next = query.get("view");
          const initialArea = next === "quiz" || next === "materials" || next === "agent" ? next : value.materialCount ? "read" : "materials";
          setArea(initialArea);
          const url = new URL(window.location.href); url.searchParams.set("view", initialArea);
          window.history.replaceState(window.history.state, "", url);
          setVisitedQuiz(next === "quiz"); setVisitedAgent(next === "agent"); initialized.current = true;
        }
      }
    }).catch((reason) => {
      if (controller.signal.aborted) return;
      setError(learningErrorMessage(reason));
      if (reason instanceof LearningApiError && [401, 404, 410].includes(reason.status)) { setPage(null); setActive(null); setSource(null); }
    });
    return () => controller.abort();
  }, [pageId, attempt, publish]);
  useEffect(() => {
    const restore = () => {
      const query = new URLSearchParams(window.location.search);
      const view = query.get("view");
      if (view && ["read", "quiz", "agent", "materials"].includes(view)) {
        setArea(view);
        if (view === "quiz") setVisitedQuiz(true);
        if (view === "agent") setVisitedAgent(true);
      }
      const material = query.get("material");
      if (material) {
        sourceEpoch.current++;
        setClosingSource(false); setResolving(false); setCitationError(""); setAccessLost(false);
        setSource(null); setSourceError(""); setRaw(false); setRegions([]); setActive(material);
        setParagraph(Math.max(1, Number(query.get("pdfPage") ?? query.get("paragraph")) || 1));
        setSourceRead(n => n + 1);
      } else if (active || resolving || citationError) {
        sourceEpoch.current++;
        setClosingSource(true);
      }
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [active, resolving, citationError]);
  const activeMaterial = page?.materials.find(item => item.id === active);
  useEffect(() => {
    if (!page || !active || closingSource) return;
    if (!activeMaterial) {
      setSource(null); setAccessLost(true); setSourceError("来源已删除或当前账号无法查看。"); return;
    }
    if (activeMaterial.kind === "pdf") { setAccessLost(false); setSourceError(""); return; }
    let controller = new AbortController();
    const load = () => {
      controller.abort(); controller = new AbortController(); const { signal } = controller;
      const token = sourceEpoch.current;
      void learningApi.source(pageId, active, signal).then(({source: result}) => {
        if (!signal.aborted && token === sourceEpoch.current) { setSource(result); setSourceError(""); setAccessLost(false); }
      }).catch(reason => {
        if (signal.aborted || token !== sourceEpoch.current) return;
        setSource(null); setAccessLost(reason instanceof LearningApiError && [401,403,404,410].includes(reason.status));
        setSourceError(learningErrorMessage(reason));
      });
    };
    load();
    const refresh = () => { if (!document.hidden) load(); };
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(LEARNING_INVALIDATION_CHANNEL);
    if (channel) channel.onmessage = event => { if(event.data?.pageId === pageId) load(); };
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { controller.abort(); channel?.close(); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [active, pageId, page?.id, activeMaterial?.id, activeMaterial?.kind, activeMaterial?.audio?.transcription, sourceRead, closingSource]);
  useEffect(() => {
    // Real paragraph heights are required here: estimated content-visibility
    // heights shift a late paragraph away after the drawer has scrolled to it.
    if (!raw && source) document.getElementById(`learning-paragraph-${paragraph}`)?.scrollIntoView?.({ block: "start" });
  }, [paragraph, raw, source]);

  const viewSource = (id: string | null, sourceParagraph = 1, parsed?: import("@/lib/domain/learning-pdf-study").ParsedTextBinding) => {
    setMaterialDialogOpen(false); setClosingSource(false); setResolving(false); setCitationError(""); setSourceError(""); setAccessLost(false);
    if (active !== id) setSource(null);
    const token=++sourceEpoch.current;setRegions([]);
    if(id&&parsed)void learningApi.parsedSource(pageId,id,parsed.documentId,parsed.blockId).then(r=>{if(token===sourceEpoch.current&&r.state==="available")setRegions(r.source.source_regions.map(r=>({physicalPage:r.physical_page,box:r.normalized_bbox})));}).catch(e=>{if(token===sourceEpoch.current)setError(learningErrorMessage(e));});
    setActive(id); setParagraph(sourceParagraph); setRaw(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("pdfPage"); url.searchParams.delete("paragraph");
    if (id) { url.searchParams.set("material", id); url.searchParams.set(page?.materials.find((item) => item.id === id)?.kind === "pdf" ? "pdfPage" : "paragraph", String(sourceParagraph)); }
    else { url.searchParams.delete("material"); }
    if (id && !new URLSearchParams(window.location.search).has("material")) window.history.pushState({ ...window.history.state, learningSourcePage: pageId }, "", url);
    else window.history.replaceState(window.history.state, "", url);
  };
  const beginCitation = async (resolve: ResolveCitation) => {
    const token = ++sourceEpoch.current;
    citationResolver.current = resolve;
    setClosingSource(false); setMaterialDialogOpen(false); setActive(null); setSource(null); setRegions([]);
    setCitationError(""); setSourceError(""); setAccessLost(false); setResolving(true);
    try {
      const { source: location } = await resolve();
      if (!alive.current || sourceEpoch.current !== token) return;
      viewSource(location.materialId, location.paragraph.parsed?.physicalPage ?? location.paragraph.number, location.paragraph.parsed);
    } catch (reason) {
      if (!alive.current || sourceEpoch.current !== token) return;
      setResolving(false); setCitationError(learningErrorMessage(reason));
      setAccessLost(reason instanceof LearningApiError && [401,403,404,410].includes(reason.status));
    }
  };
  const jump = (number: number) => {
    setParagraph(number);
    const url = new URL(window.location.href); url.searchParams.set("paragraph", String(number));
    window.history.replaceState(window.history.state, "", url);
    document.getElementById(`learning-paragraph-${number}`)?.focus();
  };
  const mutate = async (work: () => Promise<void>) => {
    if (mutating.current) return;
    mutating.current = true; setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (reason) { setError(learningErrorMessage(reason)); }
    finally { mutating.current = false; setBusy(false); }
  };
  const selectionChanged = page && page.materials.some((item) => item.selected !== selected.includes(item.id));
  const hasProcessingDetails = page?.materials.some(item => item.kind === "pdf" || item.kind === "audio");
  useLearningUnsaved(Boolean(selectionChanged));
  const activePdf = page?.materials.find((item) => item.id === active && item.kind === "pdf" && item.pdf);
  const tasks = <nav className={styles.taskNav} aria-label="学习任务">
        {[['read', '阅读框架'], ['quiz', '练习'], ['agent', '复习向导']].map(([id, label]) => <button key={id} type="button" aria-pressed={area === id} onClick={() => changeArea(id)}>{label}</button>)}
        <button className={styles.materialsEntry} type="button" aria-pressed={area === "materials"} onClick={() => changeArea("materials")}>材料</button>
      </nav>;
  const taskSlot = typeof document === "undefined" ? null : document.getElementById("learning-task-bar");
  return <LearningCitation.Provider value={beginCitation}>
    {error ? <ProductState tone="error" title={error} action={<div className={styles.row}>
      <button type="button" disabled={busy} onClick={() => setAttempt((value) => value + 1)}>重新载入</button>
      <Link href="/date-companion">返回登录</Link>
    </div>} /> : null}
    {!page ? (!error ? <LearningSurfaceLoading title="正在读取学习页…" /> : null) : <>
      {area === "materials" ? <header className={`${styles.pageHeader} ${book.heading}`} data-atlas="materials">
        <div className={book.headingTitle}><h1>材料</h1><span>{page.title}</span></div>
        <div className={book.headingActions}>
          <button type="button" className={book.quiet} aria-haspopup="dialog" aria-label={`材料进度 · ${preparationStatus}`} onClick={openProgress}>材料进度{preparationStatus === "处理中" || preparationStatus === "需要处理" ? ` · ${preparationStatus}` : ""}</button>
          <button type="button" className={`${styles.primary} ${book.addButton}`} aria-haspopup="dialog" onClick={openAdd}>添加材料</button>
        </div>
      </header> : <header className={styles.pageHeader} data-atlas={area}>
        <div hidden={area === "agent"}><h1>{page.title}</h1><p className={styles.muted}>{page.materialCount} 份材料 · 选定 {selected.length} 份用于学习
          {page.materials.some(item => item.kind === "audio") ? ` · 录音转写 ${page.materials.filter(item => item.audio?.transcription === "completed").length}/${page.materials.filter(item => item.kind === "audio").length} 份完成${page.materials.some(item => item.audio?.transcription === "processing") ? "，处理中" : ""}` : ""}</p></div>
        <div className={styles.pageActions}>
          <button className={styles.materialProgressEntry} type="button" aria-haspopup="dialog" aria-expanded={materialDialogOpen} onClick={openProgress}>材料进度<span aria-live="polite">{preparationStatus}</span></button>
          <details className={styles.pageMore}><summary>学习页管理</summary><button className={styles.danger} disabled={busy} onClick={() => setConfirmation({ kind: "page" })} type="button">删除学习页</button></details>
        </div>
      </header>}
      {taskSlot ? createPortal(tasks, taskSlot) : tasks}

      <LearningPreparation pageId={pageId} receipt={preparationReceipt} refreshKey={preparationEpoch} onUpdated={preparationUpdated} onActive={setPreparationActive} onStatus={setPreparationStatus}
        onMaterials={() => { setMaterialDialogOpen(false); changeArea("materials"); }} onRead={() => {
          setMaterialDialogOpen(false); setFrameworkEpoch(value => value + 1); changeArea("read");
          requestAnimationFrame(() => readingSurface.current?.focus({ preventScroll: true }));
        }} onQuiz={() => { setMaterialDialogOpen(false); changeArea("quiz"); }}
        saveSelection={saveSelection} disabled={busy} onBusy={value => { mutating.current = value; setBusy(value); }}
        renderContent={progress => <LearningMaterialInput pageId={pageId} disabled={busy} onSaved={publish} hidden={area !== "materials"}
          showInput={materialDialogMode === "add"} showDetails={materialDialogMode === "details"} dialogOpen={materialDialogOpen} onDialogChange={setMaterialDialogOpen} progress={progress}
          onAdd={openAdd} onMaterials={() => { setMaterialDialogOpen(false); changeArea("materials"); }}
          onPreparation={run => {
            if (run) { receivePreparation(run); setMaterialDialogMode("progress"); }
            setPreparationEpoch(value => value + 1);
          }} onBusy={value => { mutating.current = value; setBusy(value); }}
          advancedLabel={hasProcessingDetails ? "按材料查看处理详情" : "学习页管理"}
          advanced={(hasProcessingDetails || area === "materials") && <>
            <LearningAudio page={page} selected={selected} disabled={busy || preparationActive} onUpdated={publish} saveSelection={saveSelection} />
            {page.materials.filter(m => m.kind === "pdf").map(material => <LearningPdfStudy key={material.id} page={page} material={material} disabled={busy || preparationActive} onUpdated={publish} onSource={viewSource} />)}
            {area === "materials" ? <button type="button" className={styles.danger} disabled={busy} onClick={() => { setMaterialDialogOpen(false); setConfirmation({ kind: "page" }); }}>删除学习页</button> : null}
          </>} />} />
      <div hidden={area !== "read"} ref={readingSurface} role="region" aria-label="阅读框架正文" tabIndex={-1}>
      <LearningFramework courseTitle={page.title} onPractice={() => changeArea("quiz")} pageId={pageId} materials={page.materials} selected={selected} disabled={busy || preparationActive} onSource={viewSource}
        readingActive={area === "read"} refreshKey={frameworkEpoch} preparationActive={preparationActive} onPrepare={prepareSelected} saveSelection={saveSelection} />
      </div>
      <div hidden={area !== "quiz"}>
      {visitedQuiz ? <LearningQuiz courseTitle={page.title} pageId={pageId} materials={page.materials} selected={selected} disabled={busy} onSource={viewSource}
        saveSelection={saveSelection} onReturnToAgent={() => changeArea("agent")} /> : null}
      </div>
      <div hidden={area !== "agent"}>
      {visitedAgent ? <LearningAgentPanel courseTitle={page.title} pageId={pageId} materials={page.materials} selected={selected} disabled={busy || preparationActive} active={area === "agent"}
        saveSelection={saveSelection} onSource={viewSource} /> : null}
      </div>
      {area === "materials" ? <>
        <LearningMaterials page={page} selected={selected} busy={busy} preparing={preparationActive} saving={selectionSaving}
          selectionError={selectionError} onProgress={() => { setMaterialDialogMode("details"); setMaterialDialogOpen(true); }} onSource={viewSource}
          onDelete={item => setConfirmation({ kind: "material", id: item.id, title: item.title })}
          onRetry={() => void retrySelection()}
          onSelect={(id, checked) => {
            const next = checked ? [...selectedRef.current, id] : selectedRef.current.filter(other => id !== other);
            selectedRef.current = next; selectionDirty.current = true; selectionVersion.current++;
            setSelected(next); setNotice(""); void saveSelection().catch(() => {});
          }}
          onOrganize={() => void mutate(prepareSelected)} />
        {notice ? <p role="status">{notice}</p> : null}
      </> : null}
      <div aria-hidden={closingSource || undefined} inert={closingSource || undefined} className={styles.sourceDrawer} data-source-sheet="" data-expanded={expandedSource} data-closing={closingSource}>
      <ProductDialog interactive={!closingSource} open={Boolean(active || resolving || citationError)} title="材料原文" onClose={closeSource}>
      {active || resolving || citationError ? <section aria-label="材料原文" className={styles.sourceReading}>
        <div className={styles.sectionHeader}><button type="button" onClick={() => setExpandedSource(value => !value)}>{expandedSource ? "恢复侧栏宽度" : "展开阅读"}</button><button type="button" onClick={closeSource}>关闭原文</button></div>
        {citationError || sourceError ? <ProductState tone="error" title={citationError || sourceError} action={!accessLost ? <button onClick={() => { if (citationError && citationResolver.current) void beginCitation(citationResolver.current); else setSourceRead(n => n+1); }}>重试读取来源</button> : undefined} /> : activePdf ? <LearningPdfViewer key={`${activePdf.id}-${paragraph}`} pageId={pageId} material={activePdf} initialPage={paragraph} regions={regions} /> : !source ? <ProductState tone="loading" title="正在读取原文…" /> : <>
          <h3>{source.material.title}</h3>
          <p className={styles.muted}>{source.material.kind === "audio" ? "以下为 ASR 转写，可能包含错词；时间位置来自 ASR，不代表内容正确。原音保留，但本版不回听。" : "以下是材料原文，未经 AI 改写。段落按空行划分；段内换行保留。"}</p>
          <div className={styles.row}>
            <button type="button" aria-pressed={raw} onClick={() => setRaw((value) => !value)}>{raw ? "按段落查看" : "查看连续原文"}</button>
            {!raw ? <form className={styles.row} onSubmit={(event) => {
              event.preventDefault(); const value = new FormData(event.currentTarget).get("paragraph"); jump(Number(value));
            }}><label className={styles.jumpLabel}>定位段落<input name="paragraph" type="number" min={1} max={source.paragraphs.length} defaultValue={Math.min(paragraph, source.paragraphs.length)} key={`${source.material.id}-${paragraph}`} required /></label>
              <span>共 {source.paragraphs.length} 段</span><button type="submit">定位</button></form> : null}
          </div>
          {paragraph > source.paragraphs.length ? <p role="alert">该段落不存在，请选择有效段落。</p> : null}
          {raw ? <pre className={styles.original}>{source.text}</pre> : <div className={styles.paragraphs}>
            {source.paragraphs.map((item) => <div id={`learning-paragraph-${item.number}`} key={item.number} tabIndex={-1} data-current={item.number === paragraph}>
              <ProductEvidence label={`第 ${item.number} 段${item.startSeconds === undefined ? "" : ` · ${item.startSeconds.toFixed(1)}–${item.endSeconds?.toFixed(1)} 秒`}`} meta={<button type="button" onClick={() => jump(item.number)} aria-label={`定位第 ${item.number} 段`}>定位此段</button>}>
                <span className={styles.original}>{item.text}</span>
              </ProductEvidence>
            </div>)}
          </div>}
        </>}
      </section> : null}</ProductDialog></div>
      <ProductDialog open={confirmation !== null} title={confirmation?.kind === "page" ? `删除「${page.title}」？` : `删除「${confirmation?.title ?? "这份材料"}」？`} onClose={closeDialog}
        footer={<div className={styles.row}>
          <button type="button" disabled={busy} onClick={closeDialog}>取消</button>
          <button type="button" className={styles.danger} disabled={busy} onClick={() => void mutate(async () => {
            if (!confirmation) return;
            if (confirmation.kind === "page") {
              setActive(null); setSource(null); await learningApi.deletePage(pageId); removed.current = true; clearLearningReadingState(readingKey); setPage(null); router.replace("/learning");
            } else {
              if (active === confirmation.id) viewSource(null);
              const result = await learningApi.deleteMaterial(pageId, confirmation.id); publish(result.page); setNotice("材料原文已删除，已从本次范围移除。");
            }
            setConfirmation(null);
          })}>{busy ? "正在删除…" : confirmation?.kind === "page" ? "删除学习页" : "删除这份材料"}</button>
        </div>}>
        {confirmation?.kind === "page" ? <p>将永久删除这个学习页的全部材料、框架、笔记、对话和练习记录，无法恢复。</p> : <p>将删除这份材料及其解析内容，但保留已有学习成果和作答记录。相关原文将无法回看，已有成果中可能仍包含材料摘录。</p>}
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      </ProductDialog>
    </>}
  </LearningCitation.Provider>;
}
