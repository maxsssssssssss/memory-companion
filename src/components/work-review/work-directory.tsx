"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { WorkReviewApiError, type WorkReviewApi } from "@/lib/client/work-review-api";
import type { WorkProjectScopeFilter } from "@/lib/domain/work-project";
import { WorkProjectFilter } from "./work-project-picker";
import s from "./work-directory.module.css";

export function useDirectoryRead<T>(key: string, read: (signal: AbortSignal) => Promise<T>, attempt: number, enabled = true) {
  const [records, setRecords] = useState<{ key: string; value: T } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setFailure(null);
    void read(controller.signal).then(value => {
      if (!controller.signal.aborted) setRecords({key, value});
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (error instanceof WorkReviewApiError && [401, 403, 404, 410].includes(error.status)) setRecords(null);
      setFailure({key, message: error instanceof WorkReviewApiError ? error.message : "暂时无法读取，请重试。"});
    });
    return () => controller.abort();
  }, [attempt, enabled, key, read]);
  const update = (change: (previous: T) => T) => setRecords(previous => previous?.key === key ? {key, value: change(previous.value)} : previous);
  function clear() {
    setRecords(null);
    setFailure(null);
  }
  return { clear, update, data: enabled && records?.key === key ? records.value : null, error: enabled && failure?.key === key ? failure.message : null };
}

export function ProjectTools({api, scope, onChange}: {
  api: Required<Pick<WorkReviewApi, "listProjects">>; scope: WorkProjectScopeFilter; onChange: (scope: WorkProjectScopeFilter) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ list: Awaited<ReturnType<typeof api.listProjects>>; error?: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api.listProjects("all", controller.signal).then(list => {
      if (!controller.signal.aborted) setState({list});
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({list: [], error: error instanceof WorkReviewApiError ? error.message : "暂时无法读取项目。"});
    });
    return () => controller.abort();
  }, [api, attempt]);
  return <div className={s.tools}>
    {state?.error && <span role="alert">{state.error} <button type="button" onClick={() => setAttempt(n => n+1)}>重新读取项目</button></span>}
    <WorkProjectFilter disabled={!state || Boolean(state.error)} onChange={onChange} projects={state?.list ?? []} value={scope} />
    <Link href="/work-review/projects">管理项目</Link>
  </div>;
}
