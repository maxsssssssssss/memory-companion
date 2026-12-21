"use client";

import { useInitialEntryRead } from "@/components/product-system/entry-navigation";
import Link from "next/link";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useLayoutEffect, useState } from "react";

import { ProductState } from "@/components/product-system/product-primitives";
import { WorkReviewApiError, type WorkReviewApi, type WorkTodo } from "@/lib/client/work-review-api";

import { WorkReviewContext } from "./work-review-shell";
import { asWorkReviewV2Api, DISABLED_WORK_REVIEW_CAPABILITIES } from "./work-review-v2";
import { WorkProjectBadges } from "./work-project-picker";
import { WorkTodoDetail } from "./work-todo-detail";
import { WorkTodoDialog, type WorkTodoDialogSubmission } from "./work-todo-dialog";
import { type WorkTodoRowAction } from "./work-todo-list";
import { ArchiveFolder, ArchiveIcon } from "./work-archive";
import a from "./work-archive.module.css";
import { formatWorkTodoDate, useWorkTodoEdit, WorkTodoEditError, useWorkTodoOperationKeys, workReviewLocalDay } from "./work-todo-utils";

function todayError(error: unknown) {
  return error instanceof WorkReviewApiError || error instanceof WorkTodoEditError ? error.message : "暂时无法读取今天的待办，请稍后重试。";
}

function fullDayLabel(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "full" }).format(new Date(year, month - 1, day));
}

const TodayRow = memo(function TodayRow({ todo, planned, busy, onOpen, onAction, recent, dateLabel }: Readonly<{
  dateLabel: string | undefined;
  todo: WorkTodo; planned: boolean; busy: boolean; recent: boolean;
  onOpen: (id: string) => void; onAction: (todo: WorkTodo, action: WorkTodoRowAction) => Promise<void>;
}>) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const run = (action: WorkTodoRowAction) => {
    if (expanded) setExpanded(false);
    void onAction(todo, action);
  };
  return <li className={a.row + (recent ? " " + a.receipt : "")} data-task={todo.id} aria-busy={busy}>
    {planned && <label className={a.check}><input type="checkbox" aria-label={"完成：" + todo.title} checked={false} disabled={busy} onChange={() => run("complete")} /></label>}
    <div>
      <button className={a.taskTitle} data-task-title={todo.id} type="button" onClick={() => onOpen(todo.id)}>{todo.title}</button>
      <div className={a.info}>
        {busy && planned && <span role="status">正在处理…</span>}
        {todo.isImportant && <strong>重要</strong>}
        {todo.kind !== "self" && <span>等待 · {todo.ownerLabel || "负责人待确认"}</span>}
        {todo.currentDueDate && <time dateTime={todo.currentDueDate}>{dateLabel}</time>}
        {todo.origin === "meeting_finding" && <span>来源会议</span>}
        {todo.origin === "detached_meeting_finding" && <span>原来源会议已删除</span>}
        <WorkProjectBadges projects={todo.projects ?? []} />
      </div>
    </div>
    {planned ? <div className={a.more}
      onBlur={e => { if (expanded && !e.currentTarget.contains(e.relatedTarget)) setExpanded(false); }}
      onKeyDown={e => {
        if (expanded && e.key === "Escape") {
          e.preventDefault();
          setExpanded(false);
          trigger.current?.focus({ preventScroll: true });
        }
      }}>
      <button ref={trigger} type="button" className={a.moreTrigger} aria-label={todo.title + "的更多操作"}
        aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>···</button>
      {expanded && <div className={a.menu}>
        <button type="button" disabled={busy} onClick={() => run("important")}>{todo.isImportant ? "取消重要" : "标记重要"}</button>
        <button type="button" disabled={busy} onClick={() => run("remove-my-day")}>移出今天</button>
      </div>}
    </div> : <button className={a.secondary} disabled={busy} onClick={() => run("my-day")} type="button">{busy ? "正在加入…" : "加入今天"}</button>}
  </li>;
});

function TodayHeader({ today, uploadEnabled, onCreate }: Readonly<{
  today: string;
  uploadEnabled: boolean;
  onCreate?: () => void;
}>) {
  return (
    <header className={a.todayHead}>
      <div className={a.headingRow}><h1>今天</h1><time dateTime={today}>{fullDayLabel(today)}</time></div>
      <div className={a.actions}>
        {onCreate && <button className={a.primary} onClick={onCreate} type="button"><ArchiveIcon name="plus" />新建待办</button>}
        {uploadEnabled && <Link className={a.link} href="/work-review/meetings?upload=1"><ArchiveIcon name="upload" />上传会议录音</Link>}
      </div>
    </header>
  );
}

export function WorkReviewToday({ api: apiOverride }: Readonly<{ api?: WorkReviewApi }> = {}) {
  const context = useContext(WorkReviewContext);
  const api = apiOverride ?? context?.api;
  if (!api) throw new Error("WorkReviewToday requires an API");
  const capabilities = context?.capabilities ?? DISABLED_WORK_REVIEW_CAPABILITIES;
  const projectsEnabled = capabilities.projects && Boolean(asWorkReviewV2Api(api));
  const today = useMemo(() => workReviewLocalDay(), []);
  const uploadEnabled = context?.featureFlags.uploadEnabled !== false;

  return (
    <main className={a.page}>
      {context?.featureFlags.todoEnabled === false ? (
        <>
          <TodayHeader today={today} uploadEnabled={uploadEnabled} />
          <ArchiveFolder id="today-list-title" title="今天安排">
            <p className={a.empty}>待办功能当前未开放。</p>
          </ArchiveFolder>
        </>
      ) : (
        <TodaySchedule api={api} projectsEnabled={projectsEnabled} today={today} uploadEnabled={uploadEnabled} />
      )}
    </main>
  );
}

function TodaySchedule({ api, projectsEnabled, today, uploadEnabled }: Readonly<{
  api: WorkReviewApi;
  projectsEnabled: boolean;
  today: string;
  uploadEnabled: boolean;
}>) {
  const [records, setRecords] = useState<{ today: WorkTodo[]; dueToday: WorkTodo[]; overdue: WorkTodo[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useInitialEntryRead(records === null && !loadError);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busyTodoId, setBusyTodoId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: "create" } | { mode: "edit"; todo: WorkTodo } | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [selectedTodoId, setSelectedTodoId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [recent, setRecent] = useState<string | null>(null);
  const lock = useRef(false);
  const restore = useRef<{ id: string; next?: string } | null>(null);
  useLayoutEffect(() => {
    if (!records || !restore.current) return;
    const { id, next } = restore.current;
    const target = Array.from(document.querySelectorAll<HTMLElement>("[data-task-title]")).find(el => el.dataset.taskTitle === id)
      ?? Array.from(document.querySelectorAll<HTMLElement>("[data-task-title]")).find(el => el.dataset.taskTitle === next)
      ?? document.getElementById("today-list-title");
    if (target) target.focus({ preventScroll: true });
    restore.current = null;
  }, [records]);
  const operationKeys = useWorkTodoOperationKeys();
  const saveEdit = useWorkTodoEdit(api, dialog?.mode === "edit" ? dialog.todo : null);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    void Promise.all([
      api.listTodos("today", today, controller.signal),
      api.listTodos("planned", today, controller.signal)
    ]).then(([todayTodos, planned]) => {
      if (controller.signal.aborted) return;
      const notToday = planned.filter((todo) => todo.status === "open" && todo.myDayDate !== today);
      setRecords({
        today: todayTodos,
        dueToday: notToday.filter((todo) => todo.currentDueDate === today),
        overdue: notToday.filter((todo) => Boolean(todo.currentDueDate && todo.currentDueDate < today))
      });
    }).catch((error: unknown) => {
      if (controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
      setLoadError(todayError(error));
    });
    return () => controller.abort();
  }, [api, loadAttempt, today]);

  const refresh = useCallback(() => setLoadAttempt((value) => value + 1), []);
  const mutate = useCallback(async (todo: WorkTodo, action: WorkTodoRowAction) => {
    if (lock.current) return;
    lock.current = true;
    setBusyTodoId(todo.id);
    setStatusNotice(null);
    const logicalKey = `${action}:${todo.id}:${todo.version}`;
    try {
      const operationKey = operationKeys.keyFor(logicalKey, `today-${action}`);
      let updated: WorkTodo;
      if (action === "complete") updated = await api.completeTodo(todo.id, { expectedVersion: todo.version, operationKey });
      else if (action === "reopen") updated = await api.reopenTodo(todo.id, { expectedVersion: todo.version, operationKey });
      else if (action === "my-day") updated = await api.setTodoMyDay(todo.id, { day: today, expectedVersion: todo.version, operationKey });
      else if (action === "remove-my-day") updated = await api.removeTodoMyDay(todo.id, { expectedVersion: todo.version, operationKey });
      else updated = await api.updateTodo(todo.id, { expectedVersion: todo.version, operationKey, isImportant: !todo.isImportant });
      operationKeys.settle(logicalKey);
      const previousGroup = records && [records.today, records.dueToday, records.overdue].find(group => group.some(item => item.id === todo.id));
      const oldIndex = previousGroup?.findIndex(item => item.id === todo.id) ?? -1;
      const neighbor = previousGroup?.[oldIndex + 1] ?? previousGroup?.[oldIndex - 1];
      restore.current = { id: todo.id, next: neighbor?.id };
      const latest = { ...updated, projects: updated.projects ?? todo.projects };
      const isOpen = latest.status === "open";
      const inToday = latest.myDayDate === today;
      const applyReceipt = (list: WorkTodo[], belongs: boolean) => {
        if (!belongs) return list.filter(item => item.id !== todo.id);
        return list.some(item => item.id === todo.id)
          ? list.map(item => item.id === todo.id ? latest : item)
          : [...list, latest];
      };
      setRecords(previous => previous && ({
        today: applyReceipt(previous.today, isOpen && inToday),
        dueToday: applyReceipt(previous.dueToday, isOpen && !inToday && latest.currentDueDate === today),
        overdue: applyReceipt(previous.overdue, isOpen && !inToday && Boolean(latest.currentDueDate && latest.currentDueDate < today))
      }));
      setRecent(todo.id);
      setStatusNotice(action === "my-day" ? "已加入今天" : action === "remove-my-day" ? "已移出今天" : action === "complete" ? "待办已完成" : "待办已更新");
      if (action === "complete" && todo.sourceFindingKind === "commitment") {
        setStatusNotice("已更新你的待办状态；会议记录中的原始承诺没有改变。");
      }
      refresh();
    } catch (error) {
      operationKeys.settle(logicalKey, error);
      setLoadError(todayError(error));
    } finally {
      lock.current = false;
      setBusyTodoId(null);
    }
  }, [api, operationKeys, records, refresh, today]);

  // Due dates repeat across both folders. Keep formatted labels local to this read.
  const dateLabels = useMemo(() => {
    const labels = new Map<string, string>();
    if (records) {
      for (const group of [records.today, records.dueToday, records.overdue]) {
        for (const { currentDueDate: day } of group) {
          if (day && !labels.has(day)) labels.set(day, formatWorkTodoDate(day));
        }
      }
    }
    return labels;
  }, [records]);

  function rows(todos: WorkTodo[], planned: boolean) {
    return <ul className={a.rows}>{todos.map(todo => <TodayRow key={todo.id} todo={todo} planned={planned}
      dateLabel={todo.currentDueDate ? dateLabels.get(todo.currentDueDate) : undefined}
      busy={busyTodoId === todo.id} recent={recent === todo.id} onOpen={setSelectedTodoId} onAction={mutate} />)}</ul>;
  }
  return (
    <>
      <TodayHeader today={today} uploadEnabled={uploadEnabled} onCreate={() => { setDialogError(null); setDialog({ mode:"create" }); }} />
      {loadError && <ProductState action={<button className={a.secondary} onClick={refresh} type="button">重新加载</button>} description={loadError} title="暂时无法更新今天安排" tone="error" />}
      <div className={a.columns} data-archive-ready={records && !loadError ? "" : undefined}>
        <ArchiveFolder id="today-list-title" title="今天安排">
          {records ? records.today.length ? rows(records.today,true) : <p className={a.empty}>今天还没有安排待办</p> : !loadError && <p role="status">正在读取今天安排…</p>}
        </ArchiveFolder>
        <ArchiveFolder id="unplanned-title" title="尚未加入今天">
          {records && [{ title:"今天到期", todos:records.dueToday },{ title:"逾期", todos:records.overdue }].map((g,i) => <section className={a.group} data-late={i === 1} key={g.title}>
            <h3>{g.title}<small>{g.todos.length}</small></h3>
            {g.todos.length ? rows(g.todos,false) : <p className={a.empty}>暂无事项</p>}
          </section>)}
          <Link className={a.all} href="/work-review/todos">查看全部待办 <ArchiveIcon name="arrow" /></Link>
        </ArchiveFolder>
      </div>
      <div aria-live="polite" className={a.notice}>{statusNotice}</div>
      <WorkTodoDialog
        api={api}
        addToTodayDefault
        error={dialogError}
        mode={dialog?.mode ?? "create"}
        onClose={() => setDialog(null)}
        onSubmit={async (input: WorkTodoDialogSubmission) => {
          setDialogError(null);
          try {
            if (dialog?.mode === "edit") {
              await saveEdit({
                title: input.title,
                kind: input.kind,
                ownerLabel: input.ownerLabel,
                currentDueDate: input.currentDueDate,
                notes: input.notes,
                isImportant: input.isImportant,
                myDayDate: input.myDayDate,
                projectIds: input.projectIds
              });
            } else {
              await api.createTodo({
                title: input.title,
                kind: input.kind,
                ownerLabel: input.ownerLabel,
                currentDueDate: input.currentDueDate,
                notes: input.notes,
                isImportant: input.isImportant,
                myDayDate: input.myDayDate,
                projectIds: input.projectIds,
                operationKey: input.operationKey
              });
            }
            setDialog(null);
            refresh();
          } catch (error) {
            setDialogError(todayError(error));
            throw error;
          }
        }}
        open={Boolean(dialog)}
        projectsEnabled={projectsEnabled}
        today={today}
        todo={dialog?.mode === "edit" ? dialog.todo : null}
      />
      <WorkTodoDetail
        api={api}
        onChanged={refresh}
        onClose={() => setSelectedTodoId(null)}
        onEdit={(todo) => { setSelectedTodoId(null); setDialogError(null); setDialog({ mode: "edit", todo }); }}
        open={Boolean(selectedTodoId)}
        todoId={selectedTodoId}
      />
    </>
  );
}
