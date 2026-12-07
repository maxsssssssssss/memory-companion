"use client";

import { useCallback, useContext, useLayoutEffect, useRef, useState } from "react";

import { ProductState } from "@/components/product-system/product-primitives";
import {
  isDefinitiveWorkReviewApiError,
  WorkReviewApiError,
  type WorkReviewApi,
  type WorkTodo,
  type WorkTodoView
} from "@/lib/client/work-review-api";
import type { WorkProjectScopeFilter } from "@/lib/domain/work-project";

import { WorkProjectBadges } from "./work-project-picker";
import { WorkReviewContext } from "./work-review-shell";
import { asWorkReviewV2Api, DISABLED_WORK_REVIEW_CAPABILITIES } from "./work-review-v2";
import { WorkTodoDetail } from "./work-todo-detail";
import { WorkTodoDialog, type WorkTodoDialogSubmission } from "./work-todo-dialog";
import { ArchiveIcon, ArchiveTabs } from "./work-archive";
import { ProjectTools, useDirectoryRead } from "./work-directory";
import a from "./work-archive.module.css";
import d from "./work-directory.module.css";
import {
  formatWorkTodoDate,
  useWorkTodoEdit,
  WorkTodoEditError,
  useWorkTodoOperationKeys,
  workReviewLocalDay
} from "./work-todo-utils";

export type WorkTodoRowAction = "complete" | "reopen" | "important" | "my-day" | "remove-my-day";

function TodoRow({todo, today, busy, receipt, failure, onOpen, onAction}: {
  todo: WorkTodo; today: string; busy: boolean; receipt?: WorkTodoRowAction; failure?: string;
  onOpen: (id:string) => void; onAction: (todo: WorkTodo, action: WorkTodoRowAction) => void;
}) {
  const completed = todo.status === "completed";
  const inDay = todo.myDayDate === today;
  const overdue = !completed && Boolean(todo.currentDueDate && todo.currentDueDate < today);
  const menu = useRef<HTMLDetailsElement>(null);
  const closeMenu = () => { if (menu.current) {menu.current.open = false; menu.current.querySelector("summary")?.focus({preventScroll:true});} };
  return <li className={d.todo} data-id={todo.id} data-receipt={receipt} aria-busy={busy}>
    <label className={d.check}><input type="checkbox" aria-label={`${completed ? "重新打开" : "完成"}：${todo.title}`}
      checked={receipt === "complete" || (completed && receipt !== "reopen")} aria-disabled={busy} onChange={() => {if (!busy) onAction(todo, completed ? "reopen" : "complete");}}/></label>
    <div className={d.subject}><h3><button type="button" data-title onClick={() => onOpen(todo.id)}>{todo.title}</button>
      {todo.isImportant && <span className={d.star} aria-label="重要" role="img">★</span>}</h3>
      <div className={d.meta}>
        {todo.projects?.length ? <span className={d.projects}><ArchiveIcon name="folder"/><WorkProjectBadges projects={todo.projects}/></span> : null}
        {todo.currentDueDate && <time data-overdue={overdue || undefined} dateTime={todo.currentDueDate}>{overdue ? "逾期 " : "截止 "}{formatWorkTodoDate(todo.currentDueDate)}</time>}
        {todo.kind === "waiting_for_other" && <span>等待 · {todo.ownerLabel ?? "负责人尚未确认"}</span>}
        {todo.origin === "meeting_finding" && <span>会议来源</span>}
        {todo.origin === "detached_meeting_finding" && <span>原来源会议已删除</span>}
      </div>
    </div>
    {!completed && <div className={d.rowActions}>
      <button className={inDay ? a.link : a.secondary} type="button" aria-disabled={busy} data-day
        onClick={() => {if (!busy) onAction(todo, inDay ? "remove-my-day" : "my-day");}}>{busy && !receipt ? "处理中…" : inDay ? "移出今天" : "加入今天"}</button>
      <details className={a.more} ref={menu} onKeyDown={e => {if (e.key === "Escape") {e.preventDefault();closeMenu();}}}
        onBlur={e => {if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;}}>
        <summary aria-label={`更多操作：${todo.title}`}>···</summary><div className={a.menu}>
          <button type="button" onClick={() => {closeMenu(); onOpen(todo.id);}}>查看详情</button>
          <button type="button" disabled={busy} onClick={() => {closeMenu(); onAction(todo,"important");}}>{todo.isImportant ? "取消重要" : "标为重要"}</button>
        </div>
      </details>
    </div>}
    {failure && <p role="alert" className={d.rowError}>{failure}</p>}
  </li>;
}

const VIEW_ITEMS: readonly Readonly<{ id: Exclude<WorkTodoView, "today">; label: string }>[]= [
  { id: "all", label: "未完成" },
  { id: "planned", label: "计划中" },
  { id: "waiting", label: "等待他人" },
  { id: "completed", label: "已完成" }
];

function todoError(error: unknown) {
  return error instanceof WorkReviewApiError || error instanceof WorkTodoEditError ? error.message : "暂时无法完成待办操作，请稍后重试。";
}

export function WorkTodoListPage({ api: apiOverride }: Readonly<{ api?: WorkReviewApi }> = {}) {
  const context = useContext(WorkReviewContext);
  const api = apiOverride ?? context?.api;
  if (!api) throw new Error("WorkTodoListPage requires an API");
  const capabilities = context?.capabilities ?? DISABLED_WORK_REVIEW_CAPABILITIES;
  const v2Api = asWorkReviewV2Api(api);
  const projectsEnabled = capabilities.projects && Boolean(v2Api);
  const today = workReviewLocalDay();
  const [view, setView] = useState<Exclude<WorkTodoView, "today">>("all");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [dialog, setDialog] = useState<{mode:"create"} | {mode:"edit"; todo:WorkTodo} | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [selectedTodoId, setSelectedTodoId] = useState<string | null>(null);
  const [projectScope, setProjectScope] = useState<WorkProjectScopeFilter>({kind:"all"});
  const [notice, setNotice] = useState<{key:string; text:string; rowId?:string} | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const locks = useRef(new Set<string>());
  const [receipt, setReceipt] = useState<{id:string; action:WorkTodoRowAction} | null>(null);
  const page = useRef<HTMLElement>(null);
  const [loadingHeight, setLoadingHeight] = useState(0);
  const origin = useRef<string | null>(null);
  const originControl = useRef("[data-title]");
  const originIndex = useRef(0);
  const operationKeys = useWorkTodoOperationKeys();
  const saveEdit = useWorkTodoEdit(api, dialog?.mode === "edit" ? dialog.todo : null);
  const key = JSON.stringify([view, today, projectScope, projectsEnabled]);
  const read = useCallback((signal:AbortSignal) => projectsEnabled && v2Api
    ? v2Api.listTodosByProject(view, projectScope, today, signal) : api.listTodos(view,today,signal),
    [api, projectScope, projectsEnabled, today, v2Api, view]);
  const {data:todos, error, update, clear} = useDirectoryRead(key, read, loadAttempt, context?.capabilitiesStatus !== "loading");
  function measurePanel() {
    const panel = page.current?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
    setLoadingHeight(panel?.getBoundingClientRect().height ?? 0);
  }
  function changeView(next: typeof view) {
    if (next === view) return;
    measurePanel();
    clear();
    setView(next);
  }
  function changeProject(next: WorkProjectScopeFilter) {
    measurePanel();
    clear();
    setProjectScope(next);
  }
  const refresh = () => setLoadAttempt(n => n+1);
  const activeKey = useRef(key);
  useLayoutEffect(() => { activeKey.current = key; }, [key]);
  const rows = () => Array.from(page.current?.querySelectorAll<HTMLElement>("li[data-id]") ?? []);
  const restoreRow = () => requestAnimationFrame(() => {
    const visible = rows();
    const row = visible.find(el => el.dataset.id === origin.current) ?? (origin.current ? visible[Math.min(originIndex.current, visible.length-1)] : undefined);
    const item = row?.querySelector<HTMLElement>(originControl.current) ?? row?.querySelector<HTMLElement>("[data-title]");
    (item ?? page.current?.querySelector<HTMLElement>("[data-create]"))?.focus({preventScroll:true});
  });
  const before = useRef<{key:string; tops:Map<string,number>; focusId?:string; selector:string} | null>(null);
  const rowAnimations = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const stop = () => {rowAnimations.current.forEach(animation => animation.cancel()); rowAnimations.current = [];};
    reduce?.addEventListener("change", stop);
    return () => {reduce?.removeEventListener("change", stop); stop();};
  }, []);
  useLayoutEffect(() => {
    const previous = before.current; before.current = null;
    if (!previous || previous.key !== key) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    rowAnimations.current.forEach(animation => animation.cancel());
    rowAnimations.current = [];
    for (const row of rows()) {
      const old = previous.tops.get(row.dataset.id!);
      const top = row.getBoundingClientRect().top;
      const delta = old === undefined ? 0 : old - top;
      if (delta && !reduce?.matches && row.animate) rowAnimations.current.push(row.animate([
        {transform:`translateY(${Math.abs(delta) < window.innerHeight ? delta : 0}px)`,opacity:.65}, {transform:"none",opacity:1}
      ], {duration:200,easing:"cubic-bezier(.22,.72,.22,1)"}));
    }
    if (previous.focusId) (rows().find(row => row.dataset.id === previous.focusId)?.querySelector<HTMLElement>(previous.selector)
      ?? page.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus({preventScroll:true});
    // A background GET can return during the slide; it does not own its lifetime.
  }, [key, todos]);
  const mutate = async (todo:WorkTodo, action:WorkTodoRowAction) => {
    if (locks.current.has(todo.id)) return;
    locks.current.add(todo.id); setBusyIds(new Set(locks.current)); setNotice(null);
    const logical = `${action}:${todo.id}:${todo.version}`;
    const input = {expectedVersion:todo.version, operationKey:operationKeys.keyFor(logical,"todo-"+action)};
    const desired = (current:WorkTodo) => action === "complete" ? current.status === "completed" : action === "reopen" ? current.status === "open"
      : action === "important" ? current.isImportant !== todo.isImportant : current.myDayDate === (action === "my-day" ? today : null);
    try {
      let result:WorkTodo;
      try {
        if (action === "complete") result = await api.completeTodo(todo.id,input);
        else if (action === "reopen") result = await api.reopenTodo(todo.id,input);
        else if (action === "my-day") result = await api.setTodoMyDay(todo.id,{...input,day:today});
        else if (action === "remove-my-day") result = await api.removeTodoMyDay(todo.id,input);
        else result = await api.updateTodo(todo.id,{...input,isImportant:!todo.isImportant});
      } catch (failure) {
        if (isDefinitiveWorkReviewApiError(failure) && !(failure instanceof WorkReviewApiError && failure.status === 409)) throw failure;
        const current = (await api.getTodo(todo.id)).todo;
        if (!desired(current)) {refresh(); throw failure;}
        result = current;
      }
      operationKeys.settle(logical);
      if (activeKey.current !== key) {refresh(); return;}
      const leaving = action === "complete" || action === "reopen";
      setReceipt({id:todo.id,action});
      if (leaving && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) await new Promise(resolve => window.setTimeout(resolve,145));
      if (activeKey.current !== key) {refresh(); return;}
      const visible = rows(), index = visible.findIndex(el => el.dataset.id === todo.id);
      const focused = visible[index]?.contains(document.activeElement);
      before.current = {key, tops:new Map(visible.map(row => [row.dataset.id!,row.getBoundingClientRect().top])),
        focusId:focused ? (leaving ? (visible[index+1] ?? visible[index-1])?.dataset.id ?? "tab" : todo.id) : undefined,
        selector:leaving ? 'input[type="checkbox"]' : action === "important" ? "summary" : "[data-day]"};
      update(previous => leaving ? previous.filter(item => item.id !== todo.id) : previous.map(item => item.id === todo.id ? {...result, projects:result.projects ?? item.projects} : item));
      if (leaving) setNotice({key, text:action === "reopen" ? "待办已重新打开。" : todo.sourceFindingKind === "commitment" ? "待办已完成，会议中的原始承诺仍保留。" : "待办已完成。"});
      refresh();
    } catch (failure) {
      operationKeys.settle(logical, failure);
      setNotice({key, rowId:todo.id, text:todoError(failure)});
      if (failure instanceof WorkReviewApiError && [401,403,404,410].includes(failure.status)) refresh();
    } finally {
      locks.current.delete(todo.id); setBusyIds(new Set(locks.current)); setReceipt(current => current?.id === todo.id ? null : current);
    }
  };
  const groups = new Map<string, WorkTodo[]>();
  for (const todo of todos ?? []) {
    const group = view === "all" ? todo.myDayDate === today ? "今天" : "其他未完成" : view === "planned" ? todo.currentDueDate ?? "" : "";
    const items = groups.get(group); if (items) items.push(todo); else groups.set(group,[todo]);
  }
  const labels = view === "all" ? ["今天","其他未完成"].filter(label => groups.has(label)) : [...groups.keys()];
  const panel = <>
    {error && <p role="alert">{error} <button className={a.secondary} onClick={() => {
      measurePanel();
      page.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({preventScroll:true});
      refresh();
    }}>重新加载</button></p>}
    {todos === null ? !error && <p className={d.loading} style={{minHeight: loadingHeight || undefined}} role="status">正在读取待办…</p> :
      !todos.length ? <ProductState title={view === "completed" ? "还没有已完成的待办" : "这个视图还没有待办"} tone="empty"/> :
      labels.map(label => <section className={d.group} key={label}>{label && <h2>{view === "planned" ? formatWorkTodoDate(label) : label}</h2>}
        <ul>{groups.get(label)?.map(todo => <TodoRow key={todo.id} todo={todo} today={today} busy={busyIds.has(todo.id)} receipt={receipt?.id === todo.id ? receipt.action : undefined}
          failure={notice?.key === key && notice.rowId === todo.id ? notice.text : undefined}
          onAction={mutate} onOpen={id => {
            origin.current=id;
            originControl.current = document.activeElement?.tagName === "SUMMARY" ? "summary" : "[data-title]";
            originIndex.current = rows().findIndex(row => row.dataset.id === id);
            setSelectedTodoId(id);
          }}/>)}</ul></section>)}
  </>;
  return (
    <main className={a.page} ref={page}>
      <header className={a.todayHead}><h1>待办</h1><button data-create className={a.primary} onClick={() => {origin.current=null; setDialogError(null); setDialog({mode:"create"});}}><ArchiveIcon name="plus"/>新建待办</button></header>
      <ArchiveTabs ariaLabel="待办视图" value={view} onChange={next => changeView(next as typeof view)}
        toolbar={<>{projectsEnabled && v2Api && <ProjectTools api={v2Api} scope={projectScope} onChange={changeProject}/>}
        </>}
        items={VIEW_ITEMS.map(item => ({...item, panel:item.id === view ? panel : null}))}/>
      {notice?.key === key && !notice.rowId && <p className={d.notice} role="status">{notice.text}</p>}
      <WorkTodoDialog
        addToTodayDefault
        api={api}
        error={dialogError}
        mode={dialog?.mode ?? "create"}
        onClose={() => { setDialog(null); restoreRow(); }}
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
            restoreRow();
          } catch (error) {
            setDialogError(todoError(error));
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
        onClose={() => {setSelectedTodoId(null); restoreRow();}}
        onEdit={(todo) => { setSelectedTodoId(null); setDialogError(null); setDialog({ mode: "edit", todo }); }}
        open={Boolean(selectedTodoId)}
        todoId={selectedTodoId}
      />
    </main>
  );
}
