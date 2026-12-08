"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { ProductState } from "@/components/product-system/product-primitives";
import {
  WORK_REVIEW_AUDIO_ACCEPT,
  isDefinitiveWorkReviewApiError,
  WorkReviewApiError,
  type WorkReviewCapacityLimits,
  type WorkReviewApi,
  type WorkReviewCapabilities
} from "@/lib/client/work-review-api";
import type { WorkProjectScopeFilter } from "@/lib/domain/work-project";

import { WorkProjectBadges, WorkProjectPicker } from "./work-project-picker";
import { WorkReviewContext, type WorkReviewFeatureFlags } from "./work-review-shell";
import { meetingStatusLabel, WorkMeetingStatus } from "./work-review-shared";
import a from "./work-archive.module.css";
import s from "./work-directory.module.css";
import { ArchiveDialog, ArchiveFolder, ArchiveIcon, ArchivePresence } from "./work-archive";
import { ProjectTools, useDirectoryRead } from "./work-directory";
import styles from "./work-review.module.css";
import { asWorkReviewV2Api, DISABLED_WORK_REVIEW_CAPABILITIES } from "./work-review-v2";

function today() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function formatByteLimit(bytes: number) {
  const mebibytes = bytes / (1024 * 1024);
  if (Number.isInteger(mebibytes)) return `${mebibytes.toLocaleString("zh-CN")} MB`;
  return `${bytes.toLocaleString("zh-CN")} 字节`;
}

function formatDurationLimit(seconds: number) {
  if (seconds % 3_600 === 0) return `${seconds / 3_600} 小时`;
  if (seconds % 60 === 0) return `${seconds / 60} 分钟`;
  return `${seconds} 秒`;
}

function operationKey() {
  return globalThis.crypto?.randomUUID?.() ?? `work-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const PENDING_UPLOAD_STORAGE_KEY = "daily-brief.work-review.pending-upload.v1";

function uploadFileIdentity(file: File) {
  return `${file.size}:${file.lastModified}:${file.type}`;
}

function pendingUploadOperationKey(file: File, fallback?: string) {
  const identity = uploadFileIdentity(file);
  try {
    const current = globalThis.sessionStorage?.getItem(PENDING_UPLOAD_STORAGE_KEY);
    if (current) {
      const parsed = JSON.parse(current) as { identity?: unknown; idempotencyKey?: unknown };
      if (parsed.identity === identity && typeof parsed.idempotencyKey === "string" && parsed.idempotencyKey) {
        return parsed.idempotencyKey;
      }
    }
    const idempotencyKey = fallback ?? operationKey();
    globalThis.sessionStorage?.setItem(PENDING_UPLOAD_STORAGE_KEY, JSON.stringify({ identity, idempotencyKey }));
    return idempotencyKey;
  } catch {
    return fallback ?? operationKey();
  }
}

function clearPendingUploadOperation(idempotencyKey: string) {
  try {
    const current = globalThis.sessionStorage?.getItem(PENDING_UPLOAD_STORAGE_KEY);
    if (!current) return;
    const parsed = JSON.parse(current) as { idempotencyKey?: unknown };
    if (parsed.idempotencyKey === idempotencyKey) {
      globalThis.sessionStorage?.removeItem(PENDING_UPLOAD_STORAGE_KEY);
    }
  } catch {
    globalThis.sessionStorage?.removeItem(PENDING_UPLOAD_STORAGE_KEY);
  }
}

export function WorkReviewHome({
  api: apiOverride,
  initialUpload = false,
  capabilities: capabilitiesOverride,
  featureFlags: flagsOverride
}: Readonly<{
  api?: WorkReviewApi;
  initialUpload?: boolean;
  capabilities?: WorkReviewCapabilities;
  featureFlags?: WorkReviewFeatureFlags;
}> = {}) {
  const context = useContext(WorkReviewContext);
  const api = apiOverride ?? context?.api;
  const featureFlags = flagsOverride ?? context?.featureFlags;
  if (!api || !featureFlags) throw new Error("WorkReviewHome requires an API and feature flags");
  const capabilities = capabilitiesOverride ?? context?.capabilities ?? DISABLED_WORK_REVIEW_CAPABILITIES;
  const v2Api = asWorkReviewV2Api(api);
  const projectsEnabled = capabilities.projects && Boolean(v2Api);

  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const idempotencyKeyRef = useRef(operationKey());
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [meetingDate, setMeetingDate] = useState(today);
  const [uploading, setUploading] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [capacityLimits, setCapacityLimits] = useState<WorkReviewCapacityLimits | null>(null);
  const [capacityState, setCapacityState] = useState<"loading" | "ready" | "error">("loading");
  const [capacityAttempt, setCapacityAttempt] = useState(0);
  const [returnPoint] = useState(() => {
    const saved = context?.meetingReturn?.current;
    return saved && saved.account === context?.user.id ? saved : null;
  });
  const restored = useRef(false);
  const [projectScope, setProjectScope] = useState<WorkProjectScopeFilter>(returnPoint?.scope ?? {kind:"all"});
  const [uploadOpen, setUploadOpen] = useState(initialUpload);
  const submitting = useRef(false);
  const [uploadProjectIds, setUploadProjectIds] = useState<string[]>([]);

  const readMeetings = useCallback((signal: AbortSignal) => projectsEnabled && v2Api
    ? v2Api.listMeetingsByProject(projectScope, signal) : api.listMeetings(signal), [api, projectsEnabled, projectScope, v2Api]);
  const {data: meetings, error: loadError} = useDirectoryRead(JSON.stringify([projectsEnabled, projectScope]), readMeetings, loadAttempt, context?.capabilitiesStatus !== "loading");
  const remember = (rowId: string) => {
    if (context?.meetingReturn) context.meetingReturn.current = {scope: projectScope, rowId, scrollY: window.scrollY, account: context.user.id};
  };
  useLayoutEffect(() => {
    if (!returnPoint || restored.current || !meetings || context?.capabilitiesStatus === "loading") return;
    restored.current = true;
    if (context?.meetingReturn) context.meetingReturn.current = null;
    window.scrollTo(0, returnPoint.scrollY);
    (document.getElementById("directory-" + returnPoint.rowId) ?? document.getElementById("work-review-recent-title"))?.focus({preventScroll:true});
  }, [context, meetings, returnPoint]);

  useEffect(() => {
    const controller = new AbortController();
    setCapacityLimits(null);
    setCapacityState("loading");
    void api.getRuntimeConfig(controller.signal).then((limits) => {
      if (controller.signal.aborted) return;
      setCapacityLimits(limits);
      setCapacityState("ready");
    }).catch((error: unknown) => {
      if (controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
      setCapacityState("error");
    });
    return () => controller.abort();
  }, [api, capacityAttempt]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file || !featureFlags.uploadEnabled || submitting.current) {
      if (!file) setUploadError("请选择一段已有的会议录音。");
      return;
    }
    if (capacityLimits && file.size > capacityLimits.maxUploadBytes) {
      setUploadError(`这段录音超过当前 ${formatByteLimit(capacityLimits.maxUploadBytes)} 的文件大小上限，请选择更小的文件。`);
      return;
    }
    idempotencyKeyRef.current = pendingUploadOperationKey(file, idempotencyKeyRef.current);
    submitting.current = true;
    setUploading(true);
    setUploadError(null);
    try {
      const receipt = await api.uploadMeeting({
        file,
        idempotencyKey: idempotencyKeyRef.current,
        meetingDate,
        projectIds: projectsEnabled ? uploadProjectIds : undefined,
        title: title.trim() || undefined
      });
      clearPendingUploadOperation(idempotencyKeyRef.current);
      setUncertain(false);
      remember(receipt.meetingId);
      router.push(`/work-review/meetings/${encodeURIComponent(receipt.meetingId)}`);
    } catch (error) {
      setUncertain(!isDefinitiveWorkReviewApiError(error));
      if (isDefinitiveWorkReviewApiError(error)) {
        clearPendingUploadOperation(idempotencyKeyRef.current);
        idempotencyKeyRef.current = operationKey();
      }
      setUploadError(error instanceof WorkReviewApiError && error.code === "file_too_large" && capacityLimits
        ? `这段录音超过当前 ${formatByteLimit(capacityLimits.maxUploadBytes)} 的文件大小上限，请选择更小的文件。`
        : error instanceof WorkReviewApiError
          ? error.message
          : "暂时无法上传这段录音，请稍后重试。");
    } finally {
      submitting.current = false;
      setUploading(false);
    }
  };

  const months = new Map<string, NonNullable<typeof meetings>>();
  for (const meeting of meetings ?? []) {
    const key = meeting.meetingDate.slice(0,7);
    const group = months.get(key);
    if (group) group.push(meeting); else months.set(key, [meeting]);
  }
  const close = () => { if (!submitting.current) setUploadOpen(false); };
  return <main className={a.page}>
    <header className={a.todayHead}><h1>会议</h1>
      <button className={a.primary} disabled={!featureFlags.uploadEnabled} onClick={() => setUploadOpen(true)} type="button"><ArchiveIcon name="upload" />上传会议录音</button>
    </header>
    {!featureFlags.uploadEnabled && <p role="status" className={a.empty}>工作复盘页面已开放，但会议录音上传暂不可用。</p>}
    <div className={s.directory}><ArchiveFolder title="最近会议" id="work-review-recent-title">
      {projectsEnabled && v2Api ? <ProjectTools api={v2Api} scope={projectScope} onChange={setProjectScope}/> : capabilities.projects ? <p role="status">项目能力暂时无法在当前页面使用。</p> : null}
      {loadError && <p role="alert">{loadError} <button className={a.secondary} onClick={() => setLoadAttempt(n => n+1)}>重新加载</button></p>}
      {meetings === null ? !loadError && <p className={a.empty} role="status">正在读取最近会议…</p> : meetings.length === 0 ?
        <ProductState title={projectScope.kind === "all" ? "还没有会议记录" : "此范围暂无会议"} tone="empty"/> :
        [...months].map(([month, items]) => <section key={month} className={s.month} aria-label={month}>
          <h3><time dateTime={month}>{month.replace("-", " · ")}</time></h3>
          <ul>{items.map(meeting => {
            const pending = meetingStatusLabel(meeting) === "待确认";
            return <li key={meeting.id}><Link id={"directory-" + meeting.id} className={s.meeting} data-pending={pending || undefined}
              href={`/work-review/meetings/${encodeURIComponent(meeting.id)}`} onClick={event => {if (!event.ctrlKey && !event.metaKey) remember(meeting.id);}}>
              <time dateTime={meeting.meetingDate}>{meeting.meetingDate.slice(5).replace("-", ".")}</time>
              <div className={s.subject}><h4>{meeting.title}</h4>
                {projectsEnabled && <div className={s.projects}><ArchiveIcon name="folder"/>{meeting.projects?.length ? <WorkProjectBadges projects={meeting.projects}/> : "未分类"}</div>}
              </div>
              <div className={s.state}><WorkMeetingStatus meeting={meeting}/>{pending && meeting.pendingCandidateCount != null && <span>· {meeting.pendingCandidateCount} 条</span>}</div>
              <span className={s.arrow}>{pending && "继续核对"}<span aria-hidden="true">→</span></span>
            </Link></li>;
          })}</ul>
        </section>)}
    </ArchiveFolder></div>
    <ArchivePresence open={uploadOpen && featureFlags.uploadEnabled}><div className={s.sheet}><ArchiveDialog open onClose={close} title="上传会议录音"
      footer={<div className={a.actions}><button className={a.secondary} disabled={uploading} onClick={close}>取消</button><button className={a.primary} disabled={uploading} form="directory-upload" type="submit">{uploading ? "正在上传会议录音…" : "上传并开始整理"}</button></div>}>
        <form aria-busy={uploading} id="directory-upload" className={styles.uploadForm} onSubmit={submit}>
          <label>
            <span>会议名称 <small>可选</small></span>
            <input
              autoComplete="off"
              disabled={uploading || uncertain || !featureFlags.uploadEnabled}
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：第一版发布范围确认"
              value={title}
            />
          </label>
          <label>
            <span>会议日期</span>
            <input
              disabled={uploading || uncertain || !featureFlags.uploadEnabled}
              onChange={(event) => setMeetingDate(event.target.value)}
              required
              type="date"
              value={meetingDate}
            />
          </label>
          {projectsEnabled ? (
            <div className={styles.uploadProjectField}>
              <WorkProjectPicker
                api={api}
                disabled={uploading || uncertain}
                label="所属项目（可选）"
                onChange={setUploadProjectIds}
                selectedIds={uploadProjectIds}
              />
            </div>
          ) : null}
          <label className={styles.fileField}>
            <span>会议录音</span>
            <input
              accept={WORK_REVIEW_AUDIO_ACCEPT}
              aria-label="会议录音"
              disabled={uploading || uncertain || !featureFlags.uploadEnabled}
              onChange={(event) => {
                const selected = event.currentTarget.files?.[0] ?? null;
                setFile(selected);
                setUploadError(selected && capacityLimits && selected.size > capacityLimits.maxUploadBytes
                  ? `这段录音超过当前 ${formatByteLimit(capacityLimits.maxUploadBytes)} 的文件大小上限，请选择更小的文件。`
                  : null);
                idempotencyKeyRef.current = selected ? pendingUploadOperationKey(selected) : operationKey();
              }}
              ref={fileInputRef}
              required={!file}
              type="file"
            />
            <small>{file ? file.name : WORK_REVIEW_AUDIO_ACCEPT.split(",").filter(value => value.startsWith(".")).map(value => value.slice(1).toUpperCase()).join("、")}</small>
          </label>
          {capacityState === "ready" && capacityLimits ? (
            <p className={styles.capacityNotice}>
              当前上限：文件不超过 <b>{formatByteLimit(capacityLimits.maxUploadBytes)}</b>，录音不超过 <b>{formatDurationLimit(capacityLimits.maxAudioDurationSeconds)}</b>。时长会在转写前核验，超限不会执行部分转写。
            </p>
          ) : capacityState === "error" ? (
            <div className={styles.capacityFailure} role="status">
              <p>暂时无法读取当前上传限制；服务端仍会在处理前严格校验。</p>
              <button className={styles.secondaryButton} onClick={() => setCapacityAttempt((value) => value + 1)} type="button">
                重新读取限制
              </button>
            </div>
          ) : (
            <p className={styles.capacityNotice} role="status">正在读取当前上传限制…</p>
          )}
          <p className={styles.permissionNotice}>
            请确保你有权上传和处理这段会议录音，并已取得必要的录音或处理许可。
          </p>
          {!featureFlags.uploadEnabled ? (
            <p className={styles.inlineNotice} role="status">工作复盘页面已开放，但会议录音上传暂不可用。</p>
          ) : null}
          {uploadError ? <p className={styles.formError} role="alert">{uploadError}{uncertain && " 结果待核对，重试将沿用本次提交。"}</p> : null}
        </form>
    </ArchiveDialog></div></ArchivePresence>
  </main>;
}
