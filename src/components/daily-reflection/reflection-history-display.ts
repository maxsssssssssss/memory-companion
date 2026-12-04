import type { DailyReflectionHistoryItem } from "@/lib/domain/daily-reflection-api";

import { formatRecordingDuration } from "./reflection-capture-utils";
import { reflectionUploadLabel } from "./reflection-upload-status";

const STATUS_LABELS: Record<DailyReflectionHistoryItem["status"], string> = {
  created: "尚未确认保存", uploading: "上传尚未确认", transcribing: "正在转写", extracting: "正在整理",
  review_pending: "等待确认", failed: "整理失败", completed: "已完成", cancelled: "已取消",
  confirmation_ready: "正在保存确认", admitting: "正在保存确认", admission_failed: "确认保存失败"
};

export function reflectionHistoryLabel(item: DailyReflectionHistoryItem, awaitingReview = STATUS_LABELS.review_pending) {
  return reflectionUploadLabel(item.uploadState, item.uploadFailure, item.status)
    ?? (item.status === "review_pending" ? awaitingReview : STATUS_LABELS[item.status]);
}

export function reflectionHistoryIdentity(item: DailyReflectionHistoryItem) {
  const fileName = item.recordingName?.split(/[\\/]/u).at(-1)?.trim();
  const stem = fileName?.replace(/\.[^.]+$/u, "").normalize("NFKC").trim();
  const name = stem && !/^(?:daily-reflection-\d{4}-\d{2}-\d{2}|recording|audio|录音|新录音|音频)$/iu.test(stem)
    ? fileName : undefined;
  const caption = name ?? (item.recordingDate ? `${item.recordingDate} 的复盘` : "复盘记录");
  const date = name ? item.recordingDate : null;
  const source = item.sourceOrigin === "user_reflection" ? "独自复盘"
    : item.sourceOrigin === "direct_conversation" ? "真实交流" : null;
  const duration = item.durationSeconds === undefined ? null : `时长 ${formatRecordingDuration(item.durationSeconds * 1_000)}`;
  const labelKey = JSON.stringify([caption, date, source, duration]);
  return { caption, date, source, duration, labelKey, isUnnamedWithoutDate: !name && !item.recordingDate };
}
