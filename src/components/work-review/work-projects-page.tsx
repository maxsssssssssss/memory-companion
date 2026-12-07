"use client";

import Link from "next/link";
import {
  type FormEvent,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";

import {
  ProductState
} from "@/components/product-system/product-primitives";
import {
  isDefinitiveWorkReviewApiError,
  WorkReviewApiError,
  type WorkReviewApi,
  type WorkReviewV2CoreApi
} from "@/lib/client/work-review-api";

import { ArchiveDialog, ArchiveIcon, ArchivePresence, ArchiveTabs } from "./work-archive";
import a from "./work-archive.module.css";
import styles from "./work-project.module.css";
import workStyles from "./work-review.module.css";
import { WorkReviewContext } from "./work-review-shell";
import { asWorkReviewV2Api, workReviewOperationKey } from "./work-review-v2";

type WorkProjectRecord = Awaited<ReturnType<WorkReviewV2CoreApi["listProjects"]>>[number];

function sortProjects(records: readonly WorkProjectRecord[]) {
  return [...records].sort((left, right) => (
    left.name.localeCompare(right.name, "zh-CN", { sensitivity: "base" })
  ));
}

function projectError(error: unknown, fallback: string) {
  if (error instanceof WorkReviewApiError && error.status === 409) {
    return "这个项目已在其他页面更新。请重新载入项目后再操作。";
  }
  return error instanceof WorkReviewApiError ? error.message : fallback;
}

function ProjectEditorDialog({
  error,
  mode,
  onClose,
  onSubmit,
  open,
  project
}: Readonly<{
  error: string | null;
  mode: "create" | "edit";
  onClose: () => void;
  onSubmit: (value: { name: string; description: string | null }) => Promise<void>;
  open: boolean;
  project: WorkProjectRecord | null;
}>) {
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submitting = useRef(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setLocalError("请填写项目名称。");
      return;
    }
    submitting.current = true;
    setSaving(true);
    setLocalError(null);
    try {
      await onSubmit({ name: cleanName, description: description.trim() || null });
    } catch {
      // The page owns server-safe error copy and idempotent retry behavior.
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <ArchiveDialog
      footer={(
        <div className={styles.dialogActions}>
          <button className={workStyles.secondaryButton} disabled={saving} onClick={onClose} type="button">取消</button>
          <button className={workStyles.primaryButton} disabled={saving} form="work-project-editor" type="submit">
            {saving ? "正在保存…" : mode === "edit" ? "保存修改" : "创建项目"}
          </button>
        </div>
      )}
      onClose={() => { if (!submitting.current) onClose(); }}
      open={open}
      title={mode === "edit" ? "编辑项目" : "新建项目"}
    >
      <form aria-busy={saving} className={styles.projectForm} id="work-project-editor" onSubmit={submit}>
        <label>
          <span>项目名称 <small>{name.length}/120</small></span>
          <input
            autoComplete="off"
            disabled={saving}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        </label>
        <label>
          <span>说明 <small>可选 · {description.length}/2000</small></span>
          <textarea
            disabled={saving}
            maxLength={2_000}
            onChange={(event) => setDescription(event.target.value)}
            rows={5}
            value={description}
          />
        </label>
        {localError || error ? <p className={workStyles.formError} role="alert">{localError ?? error}</p> : null}
      </form>
    </ArchiveDialog>
  );
}

export function WorkProjectsPage({ api: apiOverride }: Readonly<{
  api?: WorkReviewApi;
}> = {}) {
  const context = useContext(WorkReviewContext);
  const api = apiOverride ?? context?.api;
  if (!api) throw new Error("WorkProjectsPage requires an API");
  const v2Api = useMemo(() => asWorkReviewV2Api(api), [api]);
  const [state, setState] = useState<"loading" | "ready" | "disabled" | "error">("loading");
  const [tab, setTab] = useState("active");
  const [menu, setMenu] = useState<string | null>(null);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  function closeMenu() {
    setMenu(null);
    menuTrigger.current?.focus({preventScroll:true});
  }
  const [projects, setProjects] = useState<WorkProjectRecord[]>([]);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [dialog, setDialog] = useState<
    | { mode: "create"; project: null }
    | { mode: "edit"; project: WorkProjectRecord }
    | null
  >(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [statusDialog, setStatusDialog] = useState<{
    project: WorkProjectRecord;
    status: "active" | "archived" | "deleted";
  } | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSaving, setStatusSaving] = useState(false);
  const statusSavingRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const operationKeysRef = useRef(new Map<string, string>());

  const keyFor = (logicalKey: string, prefix: string) => {
    const current = operationKeysRef.current.get(logicalKey);
    if (current) return current;
    const next = workReviewOperationKey(prefix);
    operationKeysRef.current.set(logicalKey, next);
    return next;
  };
  const settle = (logicalKey: string, error?: unknown) => {
    if (!error || isDefinitiveWorkReviewApiError(error)) operationKeysRef.current.delete(logicalKey);
  };

  useEffect(() => {
    if (!v2Api) {
      setState("error");
      return;
    }
    const controller = new AbortController();
    setState("loading");
    setNotice(null);
    void v2Api.getCapabilities(controller.signal).then(async (capabilities) => {
      if (controller.signal.aborted) return;
      if (!capabilities.projects) {
        setState("disabled");
        return;
      }
      const records = await v2Api.listProjects("all", controller.signal);
      if (controller.signal.aborted) return;
      const targetId=new URLSearchParams(window.location.search).get("manage");
      const target=records.find(project=>project.id===targetId);
      if(target && loadAttempt===0){setTab(target.status);setMenu(target.id);}
      setProjects(sortProjects(records));
      setState("ready");
    }).catch((error: unknown) => {
      if (controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
      setState("error");
    });
    return () => controller.abort();
  }, [loadAttempt, v2Api]);

  const activeProjects = projects.filter((project) => project.status === "active");
  const archivedProjects = projects.filter((project) => project.status === "archived");
  const replaceProject = (next: WorkProjectRecord) => {
    setProjects((current) => sortProjects([
      ...current.filter((project) => project.id !== next.id),
      next
    ]));
  };

  if (state === "loading") {
    return <main className={workStyles.page}><ProductState title="正在读取项目…" tone="loading" /></main>;
  }
  if (state === "disabled") {
    return (
      <main className={workStyles.page}>
        <ProductState
          action={<Link className={workStyles.secondaryButton} href="/work-review/meetings">返回会议</Link>}
          description="会议和待办仍可继续使用；项目字段当前不会显示。"
          title="项目整理暂未开放"
          tone="status"
        />
      </main>
    );
  }
  if (state === "error" || !v2Api) {
    return (
      <main className={workStyles.page}>
        <ProductState
          action={v2Api ? <button className={workStyles.secondaryButton} onClick={() => setLoadAttempt((value) => value + 1)} type="button">重新加载</button> : undefined}
          description={v2Api ? "项目没有加载完成，请检查网络后重试。" : "当前客户端还没有完整的项目合同；现有会议和待办不会受影响。"}
          title="暂时无法进入项目管理"
          tone="error"
        />
      </main>
    );
  }

  const renderProjectRow = (project: WorkProjectRecord) => {
    const href = "/work-review/projects/" + encodeURIComponent(project.id);
    const active = project.status === "active";
    const changeStatus = (status: "active" | "archived" | "deleted") => {
      closeMenu();
      setStatusError(null);
      setStatusDialog({project, status});
    };
    return <li className={styles.folder} key={project.id}>
      <div className={a.cover}><article className={a.paper}>
        <div className={styles.cardHead}>
          <h2>{project.name}</h2>
          <div className={a.more} onBlur={e => {
            if (menu === project.id && !e.currentTarget.contains(e.relatedTarget)) setMenu(null);
          }} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); closeMenu(); } }}>
            <button className={styles.more} type="button" aria-label={project.name + "的更多操作"} aria-expanded={menu === project.id}
              onClick={e => {menuTrigger.current=e.currentTarget; setMenu(menu === project.id ? null : project.id);}}>···</button>
            {menu === project.id && <div className={a.menu}>
              {active && <button type="button" onClick={() => {closeMenu(); setEditorError(null); setDialog({mode:"edit",project});}}>编辑</button>}
              <button type="button" onClick={() => changeStatus(active ? "archived" : "active")}>{active ? "归档" : "恢复"}</button>
              {!active && v2Api.deleteProject && <button type="button" onClick={() => changeStatus("deleted")}>删除</button>}
            </div>}
          </div>
        </div>
        {project.description && <p className={styles.description}>{project.description}</p>}
        {context?.featureFlags.todoEnabled !== false && <footer className={styles.cardFoot}>
          <Link className={styles.view} href={href}>查看项目 <span aria-hidden="true">→</span></Link>
          <Link className={a.secondary} href={href + "#work-preparation"}>{active?"准备下次会议":"查看会议准备"}</Link>
        </footer>}
      </article></div>
    </li>;
  };
  const list = (rows: WorkProjectRecord[], isActive: boolean) => rows.length
    ? <ul className={styles.grid}>{rows.map(renderProjectRow)}</ul>
    : <p className={styles.empty}>{isActive ? "还没有使用中的项目" : "还没有归档项目"}</p>;

  return (
    <main className={a.page}>
      <header className={a.todayHead}>
        <h1>项目</h1>
        <button className={a.primary} onClick={() => { setEditorError(null); setDialog({mode:"create",project:null}); }} type="button"><ArchiveIcon name="plus"/>新建项目</button>
      </header>
      {notice && <p role="status" className={a.notice}>{notice}</p>}
      <div className={styles.directory}>
        <ArchiveTabs ariaLabel="项目状态" separateFolders value={tab} onChange={next => {setTab(next);setMenu(null);}}
          items={[{id:"active",label:"使用中 " + activeProjects.length,panel:list(activeProjects,true)},
            {id:"archived",label:"已归档 " + archivedProjects.length,panel:list(archivedProjects,false)}]} />
      </div>
      <ArchivePresence open={Boolean(dialog)}>{dialog && <ProjectEditorDialog
        error={editorError}
        mode={dialog?.mode ?? "create"}
        onClose={() => setDialog(null)}
        onSubmit={async ({ name, description }) => {
          const project = dialog?.project ?? null;
          const logicalKey = `${dialog?.mode ?? "create"}:${project?.id ?? "new"}:${project?.version ?? 0}:${name}:${description ?? ""}`;
          const operationKey = keyFor(logicalKey, dialog?.mode === "edit" ? "edit-project" : "create-project");
          setEditorError(null);
          try {
            const next = dialog?.mode === "edit" && project
              ? await v2Api.updateProject(project.id, {
                description,
                expectedVersion: project.version,
                name,
                operationKey
              })
              : await v2Api.createProject({ description, name, operationKey });
            settle(logicalKey);
            replaceProject(next);
            setDialog(null);
            setNotice(dialog?.mode === "edit" ? "项目修改已保存。" : "项目已创建。");
          } catch (error) {
            settle(logicalKey, error);
            setEditorError(projectError(error, "暂时无法保存项目，请稍后重试。"));
            throw error;
          }
        }}
        open
        project={dialog?.project ?? null}
      />}</ArchivePresence>
      <ArchivePresence open={Boolean(statusDialog)}>{statusDialog && <ArchiveDialog
        footer={(
          <div className={styles.dialogActions}>
            <button className={workStyles.secondaryButton} disabled={statusSaving} onClick={() => setStatusDialog(null)} type="button">取消</button>
            <button
              className={statusDialog?.status === "active" ? workStyles.primaryButton : workStyles.dangerButton}
              disabled={statusSaving}
              onClick={() => {
                if (!statusDialog || statusSavingRef.current) return;
                const { project, status } = statusDialog;
                if (status === "deleted" && !v2Api.deleteProject) return;
                const logicalKey = `status:${project.id}:${project.version}:${status}`;
                statusSavingRef.current = true;
                setStatusSaving(true);
                setStatusError(null);
                const mutation = status === "deleted"
                  ? v2Api.deleteProject!(project.id, { expectedVersion: project.version })
                  : v2Api.updateProject(project.id, {
                    expectedVersion: project.version,
                    operationKey: keyFor(logicalKey, status === "archived" ? "archive-project" : "restore-project"),
                    status
                  });
                void mutation.then((next) => {
                  settle(logicalKey);
                  if (status === "deleted") {
                    setProjects((current) => current.filter((value) => value.id !== project.id));
                  } else if (next) {
                    replaceProject(next);
                  }
                  setStatusDialog(null);
                  setNotice(status === "deleted"
                    ? "项目已删除；会议、待办和已有周回顾仍然保留。"
                    : status === "archived"
                    ? "项目已归档；历史会议和待办关联仍然保留。"
                    : "项目已恢复，可以用于新的会议和待办。"
                  );
                }).catch((error: unknown) => {
                  settle(logicalKey, error);
                  setStatusError(projectError(error, status === "deleted" ? "暂时无法删除项目，请稍后重试。" : status === "archived" ? "暂时无法归档项目。" : "暂时无法恢复项目。"));
                }).finally(() => {
                  statusSavingRef.current = false;
                  setStatusSaving(false);
                });
              }}
              type="button"
            >{statusSaving ? "正在处理…" : statusDialog?.status === "deleted" ? "确认删除" : statusDialog?.status === "archived" ? "确认归档" : "确认恢复"}</button>
          </div>
        )}
        onClose={() => { if (!statusSavingRef.current) setStatusDialog(null); }}
        open
        title={statusDialog?.status === "deleted" ? "删除这个项目吗？" : statusDialog?.status === "archived" ? "归档这个项目吗？" : "恢复这个项目吗？"}
      >
        <div className={styles.statusCopy}>
          <strong>{statusDialog?.project.name}</strong>
          <p>{statusDialog?.status === "deleted"
            ? "删除后无法恢复。项目与会议、待办的关联将被解除，会议、待办和已有周回顾仍然保留。"
            : statusDialog?.status === "archived"
            ? "归档后，它不会出现在新的关联选项中；已有会议和待办关联不会被移除。"
            : "恢复后，它会重新出现在新的会议和待办关联选项中。"
          }</p>
          {statusError ? <p className={workStyles.formError} role="alert">{statusError}</p> : null}
          {statusError ? <button className={workStyles.secondaryButton} disabled={statusSaving} onClick={() => {
            setStatusDialog(null);
            setLoadAttempt((value) => value + 1);
          }} type="button">重新载入项目</button> : null}
        </div>
      </ArchiveDialog>}</ArchivePresence>
    </main>
  );
}
