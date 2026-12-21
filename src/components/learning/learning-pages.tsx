"use client";

import { useInitialEntryRead } from "@/components/product-system/entry-navigation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LearningPageSummary } from "@/lib/domain/learning";
import { learningApi, learningErrorMessage } from "@/lib/client/learning-api";
import { ProductDialog, ProductState } from "@/components/product-system/product-primitives";
import styles from "./learning.module.css";
import book from "./learning-library.module.css";
import { useLearningUnsaved } from "./use-learning-unsaved";
import { clearLearningReadingState, LearningReadingAccount, learningReadingKey } from "./learning-reading-state";

export function LearningPages() {
  const router = useRouter();
  const accountId = useContext(LearningReadingAccount);
  const [pages, setPages] = useState<LearningPageSummary[] | null>(null);
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState(false);
  const [createError, setCreateError] = useState("");
  const [error, setError] = useState("");
  useInitialEntryRead(pages === null && !error);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const [deleting, setDeleting] = useState<LearningPageSummary | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLTextAreaElement>(null);
  const restoreNewFocus = useRef(false);
  const titlePage = creating || pages?.length === 0;
  useLayoutEffect(() => {
    if (creating) nameInput.current?.focus();
    else if (restoreNewFocus.current) { restoreNewFocus.current = false; newButton.current?.focus(); }
  }, [creating]);
  useLearningUnsaved(Boolean(title.trim()));
  const submission = useRef<{ id: string; title: string } | null>(null);
  const inFlight = useRef(false);
  const closeDelete = useCallback(() => { if (!inFlight.current) setDeleting(null); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void learningApi.list(controller.signal).then((result) => { if (!controller.signal.aborted) setPages(result.pages); })
      .catch((reason) => { if (!controller.signal.aborted) setError(learningErrorMessage(reason)); });
    return () => controller.abort();
  }, [attempt]);
  return <>
    <header className={`${styles.pageHeader} ${book.heading}`} data-atlas="library">
      <h1>{titlePage ? "新建学习页" : "我的学习页"}</h1>
      {pages?.length && !creating ? <div className={book.headingActions}>
        <button type="button" className={book.quiet} aria-label="管理学习页" aria-pressed={managing} onClick={() => setManaging(value => !value)}>{managing ? "完成" : "管理"}</button>
        <button ref={newButton} className={`${styles.primary} ${book.addButton}`} onClick={() => setCreating(true)}>新建学习页</button>
      </div> : null}
    </header>
    {titlePage ? <form data-book-shelf={!pages?.length && !title && !error ? "" : undefined} className={book.titleLeaf} noValidate onSubmit={async (event) => {
      event.preventDefault();
      if (inFlight.current) return;
      if (!title.trim()) { setTitleError(true); nameInput.current?.focus(); return; }
      setTitleError(false);
      inFlight.current = true; setBusy(true); setCreateError("");
      try {
        if (!submission.current || submission.current.title !== title.trim()) submission.current = { id: crypto.randomUUID(), title: title.trim() };
        const result = await learningApi.create(submission.current.id, submission.current.title);
        setTitle("");
        router.push(`/learning/${result.page.id}?view=materials`);
      } catch (reason) { setCreateError(learningErrorMessage(reason)); }
      finally { inFlight.current = false; setBusy(false); }
    }}>
      <div className={book.leafPaper}>
        <label htmlFor="learning-page-title">学习页名称</label>
        <div className={book.titleLine}>
          <span aria-hidden="true">{title || "写下课程名称"}{" "}</span>
          <textarea id="learning-page-title" ref={nameInput} rows={1} required maxLength={160} value={title}
          aria-invalid={titleError || undefined} aria-describedby={titleError ? "learning-page-name-error" : undefined}
          onChange={(event) => { setTitle(event.target.value.replace(/[\r\n]+/g, " ")); if (event.target.value.trim()) setTitleError(false); }}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
          enterKeyHint="done" placeholder="写下课程名称" disabled={busy} />
        </div>
        {titleError ? <p id="learning-page-name-error" role="alert" className={styles.error}>请先给学习页起个名字。</p> : null}
        {createError ? <p role="alert" className={styles.error}>{createError}</p> : null}
        <div className={book.leafActions}>
          <button className={styles.primary} type="submit" disabled={busy}>{busy ? "正在创建…" : "创建学习页"}<span aria-hidden="true"> →</span></button>
          {pages?.length ? <button className={book.textAction} type="button" disabled={busy} onClick={() => { restoreNewFocus.current = true; setTitleError(false); setCreateError(""); setCreating(false); }}>取消</button> : null}
        </div>
      </div>
    </form> : null}
    {error ? <ProductState tone="error" title={error} action={<button type="button" onClick={() => { setError(""); setAttempt((n) => n + 1); }}>重新载入</button>} /> : null}
    <section aria-label="已保存的学习页" hidden={creating}>
      {pages === null ? !error && <ProductState tone="loading" title="正在读取…" /> : pages.length === 0 ?
        <p className={styles.srOnly}>还没有学习页</p> :
        <ul data-book-shelf={creating || managing || error ? undefined : ""} className={book.shelf}>{pages.map((page, index) => <li key={page.id} className={index === 0 ? book.cover : book.volume}>
          <Link href={`/learning/${page.id}${page.materialCount ? "" : "?view=materials"}`} className={book.bookLink}>
            <h2>{page.title}</h2><span className={book.count}>{page.materialCount} 份材料</span>
            <span className={index === 0 ? book.continue : book.enter}>{index === 0 ? (page.materialCount ? "继续学习" : "添加第一份材料") : !page.materialCount ? <span>添加第一份材料</span> : null}
              <svg aria-hidden="true" width="22" height="18" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="1.4"><path d={index === 0 ? "M2 10h18M14 4l6 6-6 6" : "m9 3 7 7-7 7"}/></svg>
            </span>
          </Link>
          {managing ? <button type="button" className={book.deleteBook} disabled={busy} aria-label={`删除学习页 ${page.title}`} onClick={() => { setDeleting(page); setError(""); }}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>
          </button> : null}
        </li>)}</ul>}
    </section>
    <ProductDialog open={Boolean(deleting)} title={`删除「${deleting?.title ?? ""}」？`} onClose={closeDelete}
      footer={<div className={styles.row}><button type="button" disabled={busy} onClick={closeDelete}>取消</button><button type="button" className={styles.danger} disabled={busy} onClick={async () => {
        if (!deleting || inFlight.current) return;
        inFlight.current = true; setBusy(true); setError("");
        try { await learningApi.deletePage(deleting.id); if (accountId) clearLearningReadingState(learningReadingKey(accountId, deleting.id)); setPages(old => old?.filter(p => p.id !== deleting.id) ?? null); setDeleting(null); newButton.current?.focus(); }
        catch (reason) { setError(learningErrorMessage(reason)); }
        finally { inFlight.current = false; setBusy(false); }
      }}>{busy ? "正在删除…" : "删除学习页"}</button></div>}>
      <p>将永久删除这个学习页的全部材料、框架、笔记、对话和练习记录，无法恢复。</p>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    </ProductDialog>
  </>;
}
