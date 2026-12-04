"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createDailyReflectionApi } from "@/lib/client/daily-reflection-api";
import type { DailyReflectionReturnItem, DailyReflectionWeeklyItem } from "@/lib/domain/daily-reflection-return";
import styles from "./reflection-thinking-workspace.module.css";

type Entry = DailyReflectionReturnItem | DailyReflectionWeeklyItem;
const api = createDailyReflectionApi();

function entryRequest() {
  const params = new URLSearchParams(window.location.search);
  const scope = params.get("returnScope");
  const date = params.get("returnDate");
  const id = params.get("returnEntry");
  if (!id || !date || !/^\d{4}-\d{2}-\d{2}$/u.test(date) || (scope !== "daily" && scope !== "weekly")) return null;
  const back = new URLSearchParams({ scope });
  for (const key of ["date", "endDate"]) {
    const value = params.get(key);
    if (value) back.set(key, value);
  }
  return { id, scope, date, backHref: `/reflection/reflect?${back}` } as const;
}

export function ThinkingReturnPreview({ onUseTopic, canUseTopic }: {
  onUseTopic(topic: string): void; canUseTopic: boolean;
}) {
  // Mounted only for an incoming return entry. Only identifiers travel in the URL.
  const [request] = useState(() => typeof window === "undefined" ? null : entryRequest());
  const [entry, setEntry] = useState<Entry>();
  const [state, setState] = useState<"loading" | "ready" | "gone" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!request) return;
    let active: AbortController | undefined;
    function read() {
      if (!request) return;
      active?.abort();
      const controller = new AbortController();
      active = controller;
      setState("loading");
      setEntry(undefined);
      const entries = request.scope === "daily"
        ? api.getDailyReturn({ date: request.date }, controller.signal).then(r => [...r.openLoops, ...r.reflectionPrompts, ...r.resurfacedMemories])
        : api.getWeeklyReflection({ endDate: request.date }, controller.signal).then(r => [...r.repeatedThemes, ...r.changedDecisions, ...r.openCommitments, ...r.emergingIdeas]);
      void entries.then(items => {
        if (controller.signal.aborted) return;
        const item = items.find(i => i.id === request.id && i.evidence.length && i.sourceCardIds.length && i.evidenceIds.length
          && i.epistemicStatuses.every(status => status === "explicit_user_statement" || status === "reported_event"));
        setEntry(item);
        setState(item ? "ready" : "gone");
      }).catch(() => { if (!controller.signal.aborted) setState("failed"); });
    }
    read();
    const revalidate = () => { if (document.visibilityState === "visible") read(); };
    document.addEventListener("visibilitychange", revalidate);
    return () => { active?.abort(); document.removeEventListener("visibilitychange", revalidate); };
  }, [request, attempt]);

  if (!request) return null;
  return <section className={styles.preview} aria-label="从回看带来的问题">
    <small>{request.scope === "daily" ? "来自今日回顾" : "来自近七天回顾"}</small>
    {entry && state === "ready" ? <>
      <h3>{entry.title}</h3>
      <p>{entry.body}</p>
      <details><summary>查看依据 · {entry.evidence.length} 段</summary>
        <ol>{entry.evidence.map(e => <li key={e.cardId + ":" + e.sourceSegmentId}>
          <time dateTime={e.recordingDate}>来源日期 {e.recordingDate}</time><blockquote>{e.snippet}</blockquote>
        </li>)}</ol>
      </details>
      <button disabled={!canUseTopic} onClick={() => onUseTopic(entry.title)} type="button">用作讨论问题</button>
    </> : <p role={state === "failed" ? "alert" : "status"}>{state === "loading" ? "正在核对回看条目…" : state === "gone" ? "这条回看依据已不可用。" : "暂时读不到这条回看依据。"}
      {state === "failed" && <button type="button" onClick={() => setAttempt(value => value + 1)}>重新读取</button>}</p>}
    <Link href={request.backHref} scroll={false}>返回回看</Link>
  </section>;
}
