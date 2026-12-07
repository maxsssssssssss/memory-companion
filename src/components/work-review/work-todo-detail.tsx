"use client";

import { useContext, useEffect, useRef, useState } from "react";

import { ProductState } from "@/components/product-system/product-primitives";
import { ArchiveInteractive, ArchivePresence, ArchiveDialog as ProductDialog } from "./work-archive";
import {
  isDefinitiveWorkReviewApiError,
  WorkReviewApiError,
  type WorkReviewApi,
  type WorkTodo,
  type WorkTodoDetailResponse
} from "@/lib/client/work-review-api";

import { WorkTodoSource } from "./work-todo-source";
import d from "./work-directory.module.css";
import { WorkProjectBadges } from "./work-project-picker";
import workStyles from "./work-review.module.css";
import styles from "./work-todo.module.css";
import {
  formatWorkTodoDate,
  formatWorkTodoSourceDateTime,
  workTodoOperationKey
} from "./work-todo-utils";

function detailError(error: unknown) {
  return error instanceof WorkReviewApiError ? error.message : "暂时无法读取这条待办，请稍后重试。";
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

type DetailProps = Readonly<{
  api: WorkReviewApi;
  onChanged: () => void;
  onClose: () => void;
  onEdit?: (todo: WorkTodo) => void;
  open: boolean;
  todoId: string | null;
}>;
export function WorkTodoDetail(props: DetailProps) {
  return <ArchivePresence open={props.open && Boolean(props.todoId)}><TodoDetail key={props.todoId} {...props} open /></ArchivePresence>;
}
function TodoDetail({
  api,
  onChanged,
  onClose,
  onEdit,
  open,
  todoId
}: DetailProps) {
  const [detail, setDetail] = useState<WorkTodoDetailResponse | null>(null);
  const interactive = useContext(ArchiveInteractive);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<"detail" | "delete">("detail");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const deleting = useRef(false);
  const deleteKeyRef = useRef(workTodoOperationKey("delete-todo"));

  useEffect(() => {
    if (!open || !todoId || !interactive) return;
    const controller = new AbortController();
    setDetail(null);
    setMode("detail");
    setError(null);
    deleteKeyRef.current = workTodoOperationKey("delete-todo");
    void api.getTodo(todoId, controller.signal).then((next) => {
      if (!controller.signal.aborted) setDetail(next);
    }).catch((loadError: unknown) => {
      if (controller.signal.aborted || loadError instanceof DOMException && loadError.name === "AbortError") return;
      setError(detailError(loadError));
    });
    return () => controller.abort();
  }, [api, attempt, interactive, open, todoId]);

  const footer = mode === "delete" ? (
    <div className={styles.dialogActions}>
      <button className={workStyles.secondaryButton} disabled={busy} onClick={() => setMode("detail")} type="button">返回</button>
      <button
        className={workStyles.dangerButton}
        disabled={busy || !detail}
        onClick={() => {
          if (!detail || deleting.current) return;
          deleting.current = true;
          setBusy(true);
          setError(null);
          void api.deleteTodo(detail.todo.id, {
            expectedVersion: detail.todo.version,
            operationKey: deleteKeyRef.current
          }).then(() => {
            onChanged();
            onClose();
          }).catch(async (deleteError: unknown) => {
            if (!isDefinitiveWorkReviewApiError(deleteError) || deleteError instanceof WorkReviewApiError && deleteError.status === 409) {
              try {
                const latest = await api.getTodo(detail.todo.id);
                setDetail(latest);
                if (latest.todo.version !== detail.todo.version) deleteKeyRef.current = workTodoOperationKey("delete-todo");
              } catch (readError) {
                if (readError instanceof WorkReviewApiError && readError.status === 404) { onChanged(); onClose(); return; }
              }
            }
            setError(detailError(deleteError));
          }).finally(() => {deleting.current = false; setBusy(false);});
        }}
        type="button"
      >{busy ? "正在删除…" : "确认删除待办"}</button>
    </div>
  ) : (
    <div className={styles.dialogActions}>
      <button className={workStyles.dangerButton} disabled={!detail} onClick={() => setMode("delete")} type="button">删除</button>
      {onEdit ? <button className={workStyles.secondaryButton} disabled={!detail} onClick={() => detail && onEdit(detail.todo)} type="button">编辑</button> : null}
      <button className={workStyles.primaryButton} onClick={onClose} type="button">关闭</button>
    </div>
  );

  return (
    <div className={d.sheet}><ProductDialog footer={footer} onClose={() => { if (!busy) onClose(); }} open={open} title={mode === "delete" ? "删除待办" : "待办详情"}>
      {error ? <p className={workStyles.formError} role="alert">{error}</p> : null}
      {mode === "delete" ? (
        <div className={styles.deleteTodoCopy}>
          <p>删除只会移除这条待办，不会删除来源会议、会议结果或会议转写。</p>
          <strong>{detail?.todo.title}</strong>
        </div>
      ) : detail ? (
        <div className={styles.todoDetail} data-todo-detail>
          <header><h3>{detail.todo.title}</h3><span data-status={detail.todo.status}>{detail.todo.status === "completed" ? "已完成" : "进行中"}</span></header>
          <WorkProjectBadges projects={detail.todo.projects ?? []} />
          <dl className={styles.detailGrid}>
            <div><dt>类型</dt><dd>{detail.todo.kind === "self" ? "我的待办" : "等待他人"}</dd></div>
            <div><dt>负责人</dt><dd>{detail.todo.kind === "self" ? "我" : detail.todo.ownerLabel ?? "负责人尚未确认"}</dd></div>
            <div><dt>当前计划日期</dt><dd>{detail.todo.currentDueDate ? formatWorkTodoDate(detail.todo.currentDueDate) : "未设置"}</dd></div>
            <div><dt>今天</dt><dd>{detail.todo.myDayDate ? `已安排在 ${detail.todo.myDayDate}` : "未加入"}</dd></div>
            <div><dt>重要</dt><dd>{detail.todo.isImportant ? "是" : "否"}</dd></div>
            <div><dt>创建时间</dt><dd>{formatDateTime(detail.todo.createdAt)}</dd></div>
            {detail.todo.completedAt ? <div><dt>完成时间</dt><dd>{formatDateTime(detail.todo.completedAt)}</dd></div> : null}
          </dl>
          {detail.todo.notes ? <section className={styles.todoNotes}><h4>备注</h4><p>{detail.todo.notes}</p></section> : null}
          {detail.source.state === "detached" ? <p className={styles.detachedSource}>原来源会议已删除</p> : null}
          {detail.source.state === "missing" ? <p className={styles.detachedSource}>来源会议当前不可用</p> : null}
          {detail.source.meeting ? (
            <section className={styles.todoSourceSummary} data-source-summary>
              <h4>来源会议</h4>
              <p>{detail.source.meeting.title} · {detail.source.meeting.meetingDate}</p>
              {detail.todo.sourceOriginalDueExpression || detail.todo.sourceOriginalDueAt ? (
                <p>会议原始日期：{detail.todo.sourceOriginalDueExpression ?? (
                  detail.todo.sourceOriginalDueAt ? formatWorkTodoSourceDateTime(detail.todo.sourceOriginalDueAt) : null
                )}</p>
              ) : null}
              <WorkTodoSource api={api} todo={detail.todo} changed={detail.source.sourceChanged} />
            </section>
          ) : null}
        </div>
      ) : <ProductState action={error ? <button className={workStyles.secondaryButton} onClick={() => setAttempt(n => n+1)}>重新读取</button> : undefined} description={error ?? undefined} title={error ? "待办详情没有加载完成" : "正在读取待办详情…"} tone={error ? "error" : "loading"} />}
    </ProductDialog></div>
  );
}
