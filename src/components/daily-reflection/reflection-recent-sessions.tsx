"use client";

import Link from "next/link";
import { useEffect } from "react";
import { DAILY_REFLECTION_RETURN_TIME_ZONE } from "@/lib/domain/daily-reflection-return";
import { useReflectionApp } from "./reflection-app-shell";
import { reflectionHistoryIdentity, reflectionHistoryLabel } from "./reflection-history-display";
import { activeUploadFailure } from "./reflection-upload-status";
import { reflectionUploadFailureMessage } from "@/lib/client/daily-reflection-api";
import { reflectionSessionPath } from "./reflection-product";
import readingStyles from "./reflection-reading-shell.module.css";

const CREATED_AT_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: DAILY_REFLECTION_RETURN_TIME_ZONE,
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});

export function ReflectionRecentSessions() {
  const { session } = useReflectionApp();
  const refresh = session.refreshHistory;
  useEffect(() => { void refresh(); }, [refresh]);
  const recovery = session.recordingRecovery;
  const rows = session.history.map((item) => ({ item, context: reflectionHistoryIdentity(item) }));
  const labelCounts = new Map<string, number>();
  for (const { context } of rows) {
    labelCounts.set(context.labelKey, (labelCounts.get(context.labelKey) ?? 0) + 1);
  }

  return <main className={readingStyles.readingPage}>
    <Link className={readingStyles.back} href="/reflection">← 返回今天</Link>
    <div className={readingStyles.taskActions}>
      <h1>最近复盘</h1>
      <button type="button" disabled={session.historyState === "loading"}
        onClick={() => void refresh()}>刷新记录</button>
    </div>
    {recovery && recovery.phase !== "saved" && !recovery.reflectionId
        ? <Link className={readingStyles.back} href="/reflection?capture=resume">{recovery.phase === "draft" ? "继续待整理录音" : "核对录音上传"}</Link> : null}
    {session.historyState === "error" ? <p role="alert">暂时无法读取记录，请刷新重试。</p> : null}
    {session.historyState === "loading" ? <p role="status">正在读取最近复盘…</p> : null}
    {session.historyState === "ready" && !session.history.length ? <p>还没有已接收的复盘。未完成上传会显示在这里。</p> : null}
    <ul className={readingStyles.recent}>
      {rows.map(({ item, context }) => {
        const showCreated = context.isUnnamedWithoutDate || (labelCounts.get(context.labelKey) ?? 0) > 1;
        return <li key={item.id}>
          <Link href={reflectionSessionPath(item.id)}>
            <div className={readingStyles.recentIdentity}>
              <strong>{context.caption}</strong>
              {context.date || context.source || context.duration || showCreated ? <div className={readingStyles.recentMeta}>
                {context.date ? <time dateTime={context.date}>{context.date}</time> : null}
                {context.source ? <span>{context.source}</span> : null}
                {context.duration ? <span>{context.duration}</span> : null}
                {showCreated ? <time dateTime={item.createdAt}>创建于 {CREATED_AT_FORMAT.format(new Date(item.createdAt))}</time> : null}
              </div> : null}
            </div>
            <span>{reflectionHistoryLabel(item, "整理完成")}</span>
            {activeUploadFailure(item.uploadState, item.uploadFailure) ? <small>{reflectionUploadFailureMessage(item.uploadFailure!)} 排查代码：{item.uploadFailure!.code}</small> : null}
          </Link>
        </li>;
      })}
    </ul>
    {session.history.length === 24 ? <p>这里显示最近 24 条复盘。</p> : null}
  </main>;
}
