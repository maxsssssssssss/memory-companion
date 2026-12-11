"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LearningAgentReviewSummary } from "@/lib/domain/learning-agent";
import type { LearningMaterial } from "@/lib/domain/learning";
import type { FrameworkChapter } from "@/lib/domain/learning-framework";
import { LearningApiError, learningApi, LEARNING_INVALIDATION_CHANNEL } from "@/lib/client/learning-api";
import { learningAgentApi, learningAgentErrorMessage, type LearningAgentTaskView, type LearningAgentControl, type LearningAgentMutation, type LearningAgentAdjustment, type StartLearningAgent } from "@/lib/client/learning-agent-api";
import type { QuizAttemptView } from "@/lib/domain/learning-quiz";
import { LearningQuiz } from "./learning-quiz";
import { LearningAgentAdjustmentForm } from "./learning-agent-adjustment";
import { LearningAgentCompletion } from "./learning-agent-completion";
import { ReviewCardMark, ReviewDeck, ReviewWaiting } from "./learning-review-deck";
import skin from "./learning-review.module.css";
import styles from "./learning.module.css";

const statusLabels: Record<LearningAgentTaskView["status"], string> = {
  ready: "准备执行", running: "正在复习", waiting: "等待你的反馈", paused: "已暂停", cancelled: "用户已取消",
  ended: "本次任务已结束", budget_exhausted: "本轮复习已结束", needs_attention: "结果需要核对",
};
const actionLabels: Record<string, string> = {
  "learning.read_scope": "查看授权范围", "learning.read_navigation": "查看框架与历史", "learning.read_source": "回到材料原文",
  "learning.create_quiz": "准备复习题组", "learning.read_answers": "读取已保存作答", "learning.explain": "生成本轮讲解",
  "learning.request_feedback": "等待用户反馈", "learning.finish": "结束本次任务",
  "learning.append_note": "追加个人笔记（需确认）",
  "learning.establish_review_plan": "整理本轮目标", "learning.associate_evidence": "核对本轮表现",
};
const terminal = new Set(["cancelled", "ended", "budget_exhausted"]);
const progressSignature = (task: LearningAgentTaskView) => JSON.stringify([task.version ?? 1, task.status, task.wait, task.approval?.status, task.actions.map(action => [action.id, action.status]), task.usage?.calls]);
const knownRequestFailure = (reason: unknown) => reason instanceof LearningApiError && (reason.status < 500 || ["agent_not_configured", "agent_decision_not_configured", "learning_generation_not_configured"].includes(reason.code));

function ReviewSummary({ summary, quizLinks, disabled, onReview, onSource }: {
  summary: LearningAgentReviewSummary; quizLinks: NonNullable<LearningAgentTaskView["quizLinks"]>; disabled: boolean;
  onReview: (ref: LearningAgentReviewSummary["topics"][number]["questionRefs"][number]) => void;
  onSource: (id: string, paragraph: number, parsed?: import("@/lib/domain/learning-pdf-study").ParsedTextBinding) => void;
}) {
  const showStats = summary.kind === "partial" || summary.stats.wrong > 0 || summary.stats.hinted > 0 || summary.stats.revealed > 0 || summary.stats.skipped > 0;
  return <section className={styles.agentReviewSummary} aria-label={summary.kind === "completed" ? "本轮复习总结" : "本轮进度回顾"}>
    <h4>{summary.kind === "completed" ? "本轮复习总结" : "本轮进度回顾"}</h4>
    <p className={styles.agentSummaryHeadline}>{summary.headline}</p>
    {showStats && summary.stats.total > 0 ? <div className={styles.agentSummaryMeta}>
      <p>已记录 {summary.stats.groups} 组练习 · 已作答 {summary.stats.answered}/{summary.stats.total} 题</p>
      <p>答对 {summary.stats.correct} 题（其中 {summary.stats.unassistedCorrect} 题未使用提示或提前看答案） · 答错 {summary.stats.wrong} 题</p>
      {summary.stats.hinted || summary.stats.revealed || summary.stats.skipped || summary.stats.unanswered ? <p>使用提示 {summary.stats.hinted} 题 · 看答案 {summary.stats.revealed} 题 · 跳过 {summary.stats.skipped} 题 · 未完成 {summary.stats.unanswered} 题</p> : null}
    </div> : null}
    {summary.topics.length ? <section className={styles.agentSummaryTopics} aria-label="专项讲解">
      {summary.topics.map(topic => <section key={topic.id} className={styles.agentSummaryTopic} aria-label={topic.title}>
        <h5>{topic.title}</h5><p className={styles.original}>{topic.explanation}</p>
        <div className={styles.sources}>{topic.questionRefs.map(ref => {
          const group = quizLinks.findIndex(link => link.quizId === ref.quizId && link.attemptId === ref.attemptId);
          return <button type="button" key={ref.attemptId + ":" + ref.index} disabled={disabled || group < 0} onClick={() => onReview(ref)}>{group < 0 ? "原题组不可用" : "查看错题 · 题组 " + (group + 1) + " 第 " + (ref.index + 1) + " 题"}</button>;
        })}{topic.sources.map((source, index) => <button type="button" key={source.materialId + ":" + source.paragraph + ":" + index} onClick={() => onSource(source.materialId, source.parsed?.physicalPage ?? source.paragraph, source.parsed)}>查看原文 · {topic.title}{topic.sources.length > 1 ? " " + (index + 1) : ""}</button>)}</div>
      </section>)}
    </section> : null}
    {summary.reminders.length ? <div className={styles.agentSummaryReminders}><h5>记住这几点</h5><ul>{summary.reminders.slice(0, 3).map((reminder, index) => <li key={index}>{reminder}</li>)}</ul></div> : null}
    {summary.notices.length ? <div className={styles.agentSummaryNotices}>{summary.notices.map((notice, index) => <p key={index}>{notice}</p>)}</div> : null}
  </section>;
}

export function LearningAgentPanel({ courseTitle, pageId, materials, selected, disabled, active = true, saveSelection, onSource }: {
  courseTitle?: string; pageId: string; materials: LearningMaterial[]; selected: string[]; disabled: boolean; active?: boolean;
  saveSelection: () => Promise<void>; onSource: (id: string, paragraph: number, parsed?: import("@/lib/domain/learning-pdf-study").ParsedTextBinding) => void;
}) {
  const [tasks, setTasks] = useState<LearningAgentTaskView[]>([]), [chosenId, setChosenId] = useState<string | null>(null);
  const [chapters, setChapters] = useState<FrameworkChapter[]>([]);
  const [loaded, setLoaded] = useState(false), [creating, setCreating] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [goal, setGoal] = useState(""), [scopeMode, setScopeMode] = useState("materials");
  const [chapterIds, setChapterIds] = useState<string[]>([]), [nodeIds, setNodeIds] = useState<string[]>([]);
  const [includeHistory, setHistory] = useState(false), [includeNotes, setNotes] = useState(false), [includeSupplements, setSupplements] = useState(false);
  const [materialScope, setMaterialScope] = useState<string[] | null>(null);
  const reviewMaterials = (materialScope ?? selected).filter(id => materials.some(material => material.id === id));
  const startingTask = useRef<string | null>(null);
  const [pinnedQuiz, setPinnedQuiz] = useState<string | null>(null);
  const lastReadable = useRef<LearningAgentTaskView | null>(null);
  const [feedback, setFeedback] = useState("");
  const [quizFeedback, setQuizFeedback] = useState("");
  const [quizSyncError, setQuizSyncError] = useState("");
  const [inlineQuiz, setInlineQuiz] = useState<{ taskId: string; version: number; quizId: string; review?: { index: number; requestId: string } } | null>(null);
  const quizSection = useRef<HTMLElement | null>(null);
  const syncReceipts = useRef(new Map<string, string>());
  const [editing, setEditing] = useState<string | null>(null);
  const [pendingAdvance, setPendingAdvance] = useState<{ id: string; signature: string } | null>(null);
  const alive = useRef(true), locked = useRef(false), sequence = useRef(0), initialized = useRef(false);
  const pendingStart = useRef<StartLearningAgent | null>(null), pendingControl = useRef<LearningAgentMutation | null>(null);
  const latestTask = tasks.find(item => item.id === chosenId) ?? tasks[0] ?? null;
  const processing = latestTask?.status === "ready" || latestTask?.status === "running";
  const lastRead = lastReadable.current;
  const task = processing && lastRead && lastRead.id === latestTask?.id && lastRead.version === latestTask.version
    && lastRead.status === "waiting" && !latestTask.recovery ? lastRead : latestTask;
  useEffect(() => {
    if (!processing) { lastReadable.current = latestTask; startingTask.current = null; }
  }, [processing, latestTask]);
  const currentTask = useRef(latestTask); currentTask.current = latestTask;
  const pinQuiz = (id: string | null) => {
    setPinnedQuiz(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("reviewQuiz", id); else url.searchParams.delete("reviewQuiz");
    window.history.replaceState(window.history.state, "", url);
  };
  const endReason = task?.endReason?.trim();
  const selectTask = (id: string) => {
    setChosenId(id); setCreating(false); setFeedback("");
    if (id !== task?.id) { pinQuiz(null); setQuizFeedback(""); setQuizSyncError(""); }
    const url = new URL(window.location.href); url.searchParams.delete("review"); url.searchParams.set("agent", id); window.history.replaceState(window.history.state, "", url);
  };
  const load = useCallback(async () => {
    const version = ++sequence.current;
    try {
      const [result, framework] = await Promise.all([learningAgentApi.list(pageId), learningApi.framework(pageId)]);
      if (!alive.current || sequence.current !== version) return;
      setTasks(result.tasks); setChapters(framework.framework.chapters); setLoaded(true); setError("");
      setPendingAdvance(previous => {
        if (!previous) return null;
        const updated = result.tasks.find(item => item.id === previous.id);
        return !updated || progressSignature(updated) !== previous.signature ? null : previous;
      });
      if (!initialized.current) {
        const requested = new URLSearchParams(window.location.search).get("agent");
        setChosenId(result.tasks.some(item => item.id === requested) ? requested : result.tasks[0]?.id ?? null);
        setCreating(!result.tasks.length || new URLSearchParams(window.location.search).get("review") === "new");
        setPinnedQuiz(new URLSearchParams(window.location.search).get("reviewQuiz")); initialized.current = true;
      }
    } catch (reason) {
      if (!alive.current || sequence.current !== version) return;
      setError(learningAgentErrorMessage(reason)); setLoaded(true);
      if (reason instanceof LearningApiError && [401, 404, 410].includes(reason.status)) {
        setTasks([]); setChapters([]); setGoal(""); setFeedback(""); setChapterIds([]); setNodeIds([]);
        setHistory(false); setNotes(false); setSupplements(false); pendingStart.current = null; pendingControl.current = null;
        setPendingAdvance(null); setEditing(null); pinQuiz(null); lastReadable.current = null; startingTask.current = null;
      }
    }
  }, [pageId]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; sequence.current++; }; }, []);
  useEffect(() => {
    if (!active) return;
    void load();
    const refresh = () => { if (!locked.current) void load(); };
    window.addEventListener("focus", refresh);
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(LEARNING_INVALIDATION_CHANNEL);
    if (channel) channel.onmessage = event => { if (event.data?.pageId === pageId) refresh(); };
    return () => { window.removeEventListener("focus", refresh); channel?.close(); };
  }, [active, load, pageId, materials]);
  const computing = Boolean(pendingAdvance) || tasks.some(item => item.status === "ready" || item.status === "running");
  useEffect(() => {
    if (!active || !computing) return;
    const timer = setInterval(() => { if (!document.hidden && !locked.current) void load(); }, 1500);
    return () => clearInterval(timer);
  }, [active, computing, load]);
  const publish = (value: LearningAgentTaskView) => {
    sequence.current++;
    setTasks(previous => [value, ...previous.filter(item => item.id !== value.id)]); selectTask(value.id);
  };
  async function work(fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true; sequence.current++; setBusy(true); setError("");
    try { await fn(); } catch (reason) { if (alive.current) setError(learningAgentErrorMessage(reason)); }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  }
  const start = () => work(async () => {
    const input = pendingStart.current ?? { id: crypto.randomUUID(), goal: goal.trim(), scope: {
      materialIds: scopeMode === "materials" ? [...reviewMaterials] : [], chapterIds: scopeMode === "chapters" ? [...chapterIds] : [], nodeIds: scopeMode === "nodes" ? [...nodeIds] : [],
      includeHistory, includeNotes, includeSupplements,
    } };
    if (!pendingStart.current && scopeMode === "materials") await saveSelection();
    pendingStart.current = input; startingTask.current = input.id;
    try { const result = await learningAgentApi.start(pageId, input); pendingStart.current = null; if (alive.current) publish(result.task); }
    catch (reason) { if (knownRequestFailure(reason)) pendingStart.current = null; throw reason; }
  });
  async function submitControl(value: LearningAgentMutation) {
    const input = pendingControl.current ?? value;
    pendingControl.current = input;
    try {
      const result = await learningAgentApi.control(pageId, input); pendingControl.current = null;
      if (alive.current) {
        publish(result.task); setFeedback("");
        if (input.action === "dispute_quiz") setQuizFeedback("");
        if (input.action === "sync_quiz") setQuizSyncError("");
        if (input.action === "adjust") setEditing(null);
        setPendingAdvance(result.scheduled ? { id: result.task.id, signature: progressSignature(result.task) } : null);
      }
    }
    catch (reason) { if (input.action === "sync_quiz") setQuizSyncError("作答已保存，自动衔接尚未确认。可以核对衔接状态，无需重新作答。"); if (knownRequestFailure(reason)) pendingControl.current = null; throw reason; }
  }
  const mutateTask = (value: LearningAgentMutation) => work(() => submitControl(value));
  const control = (action: LearningAgentControl["action"], attemptId?: string, dispute = false, message = feedback.trim()) => {
    if (!task) return Promise.resolve();
    return mutateTask({ id: task.id, action, expectedVersion: task.version ?? 1, eventId: crypto.randomUUID(), ...(attemptId ? { attemptId } : {}), ...(action === "feedback" && (!attemptId || dispute) ? { feedback: message } : {}) });
  };
  const adjust = (value: LearningAgentAdjustment) => { if (task) void mutateTask({ id: task.id, action: "adjust", eventId: crypto.randomUUID(), ...value }); };
  const approvalDecision = (decision: "approve" | "reject") => {
    if (task?.approval) void mutateTask({ id: task.id, action: "approval", eventId: crypto.randomUUID(), expectedVersion: task.version ?? 1, approvalId: task.approval.id, fingerprint: task.approval.fingerprint, decision });
  };
  const recover = (mode: "inspect" | "retry") => { if (task) void mutateTask({ id: task.id, action: "recover", eventId: crypto.randomUUID(), expectedVersion: task.version ?? 1, mode }); };
  const end = () => { if (task) void mutateTask({ id: task.id, action: "end", eventId: crypto.randomUUID(), expectedVersion: task.version ?? 1 }); };
  const explanationFeedback = (explanationId: string, outcome: "resolved" | "needs_clarification") => {
    if (task) void mutateTask({ id: task.id, action: "explanation_feedback", expectedVersion: task.version ?? 1,
      eventId: crypto.randomUUID(), explanationId, outcome, ...(feedback.trim() ? { message: feedback.trim() } : {}) });
  };
  const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id];
  const hasScope = scopeMode === "materials" ? reviewMaterials.length > 0 : scopeMode === "chapters" ? chapterIds.length > 0 : nodeIds.length > 0;
  const quizLinks = task?.quizLinks ?? [];
  const latestDelivery = task?.quizDeliveries?.at(-1)?.delivery;
  const waitingQuiz = task?.wait?.kind === "quiz_submission";
  const attemptId = waitingQuiz ? task.wait?.refId : undefined;
  const approvalWaiting = task?.approval?.status === "pending" && task.approval.taskVersion === (task.version ?? 1);
  const sourceAssociationBlocked = Boolean(task?.completion?.technicalBlocker
    && task.completion.taskVersion === (task.version ?? 1) && task.completion.outcome !== "stale");
  const explanationToConfirm = task?.completion?.plan?.kind === "explanation"
    && task.completion.taskVersion === (task.version ?? 1) && task.completion.outcome !== "stale"
    && task.status === "waiting" && task.wait?.kind === "feedback"
    ? task.explanations?.[task.explanations.length - 1] : undefined;
  const explanationHasKnownIssue = explanationToConfirm?.contentIssue?.status === "known_issue"
    || Boolean(explanationToConfirm && task?.completion?.contentIssues?.some(issue => issue.explanationId === explanationToConfirm.id));
  const explanationMissing = task?.completion?.plan?.kind === "explanation"
    && task.completion.taskVersion === (task.version ?? 1) && task.completion.outcome !== "stale"
    && !task.explanations?.length && task.completion.objectives.some(objective => objective.explanationState === "missing");
  const interactionLocked = busy || (processing && task !== latestTask) || Boolean(pendingControl.current) || Boolean(task && pendingAdvance?.id === task.id);
  const scopeDescription = (value: LearningAgentTaskView["scope"]) => [
    ...value.materialIds.map(id => materials.find(item => item.id === id)?.title ?? "已不可用的材料"),
    ...value.chapterIds.map(id => chapters.find(item => item.id === id)?.title ?? "已不可用的章节"),
    ...value.nodeIds.map(id => chapters.flatMap(item => item.nodes).find(item => item.id === id)?.title ?? "已不可用的知识点"),
  ].join("、");
  const showNextStep = Boolean(task?.wait && !terminal.has(task.status) && !editing && !task.recovery && !approvalWaiting);
  const shownQuiz = task && inlineQuiz?.taskId === task.id && inlineQuiz.version === (task.version ?? 1)
    ? quizLinks.find(link => link.quizId === inlineQuiz.quizId) : undefined;
  useEffect(() => {
    if (!task || shownQuiz || !quizLinks.length) return;
    const preferred = quizLinks.find(link => link.quizId === pinnedQuiz) ?? quizLinks.find(link => link.attemptId === task.wait?.refId)
      ?? [...quizLinks].reverse().find(link => !link.historical) ?? quizLinks[quizLinks.length - 1];
    setInlineQuiz({ taskId: task.id, version: task.version ?? 1, quizId: preferred.quizId });
  }, [task, shownQuiz, quizLinks, pinnedQuiz]);
  const savedAttempt = useCallback((attempt: QuizAttemptView) => {
    const latest = currentTask.current;
    if (!task || !latest || latest.id !== task.id || (latest.version ?? 1) !== (task.version ?? 1)
      || !latest.quizLinks?.some(link => link.quizId === attempt.quizId && link.attemptId === attempt.id)) return;
    if (attempt.completed && latest.wait?.refId === attempt.id && latest.status === "waiting") pinQuiz(attempt.quizId);
    // A saved attempt is newer than any list already in flight.
    sequence.current++;
    setTasks(previous => previous.map(value => value.id === latest.id && (value.version ?? 1) === (latest.version ?? 1)
      ? { ...value, quizLinks: value.quizLinks?.map(link => link.quizId === attempt.quizId ? { ...link, completed: attempt.completed } : link) } : value));
  }, [task?.id, task?.version]);
  const completedWait = quizLinks.find(link => link.attemptId === attemptId && link.completed && !link.disputed);
  useEffect(() => {
    if (!active || creating || editing || !task || task.status !== "waiting" || !completedWait?.attemptId
      || !waitingQuiz || busy || locked.current || pendingControl.current || pendingAdvance?.id === task.id) return;
    const key = JSON.stringify([task.id, task.version ?? 1, completedWait.attemptId]);
    if (syncReceipts.current.has(key)) return;
    const eventId = crypto.randomUUID(); syncReceipts.current.set(key, eventId);
    void work(() => submitControl({ id: task.id, action: "sync_quiz", expectedVersion: task.version ?? 1,
      eventId, attemptId: completedWait.attemptId! }));
  }, [active, creating, editing, task, completedWait, waitingQuiz, busy, pendingAdvance]);
  const retryQuizSync = () => {
    if (!task || !completedWait?.attemptId) return;
    const key = JSON.stringify([task.id, task.version ?? 1, completedWait.attemptId]);
    const eventId = syncReceipts.current.get(key) ?? crypto.randomUUID(); syncReceipts.current.set(key, eventId);
    void mutateTask({ id: task.id, action: "sync_quiz", expectedVersion: task.version ?? 1, eventId, attemptId: completedWait.attemptId });
  };
  const disputeQuiz = () => {
    if (!task || !shownQuiz?.attemptId || !quizFeedback.trim()) return;
    void mutateTask({ id: task.id, action: "dispute_quiz", expectedVersion: task.version ?? 1,
      eventId: crypto.randomUUID(), attemptId: shownQuiz.attemptId, feedback: quizFeedback.trim() });
  };
  const reviewQuestion = (ref: LearningAgentReviewSummary["topics"][number]["questionRefs"][number]) => {
    if (!task || !quizLinks.some(link => link.quizId === ref.quizId && link.attemptId === ref.attemptId)) return;
    pinQuiz(ref.quizId); setInlineQuiz({ taskId: task.id, version: task.version ?? 1, quizId: ref.quizId, review: { index: ref.index, requestId: crypto.randomUUID() } });
    setQuizFeedback("");
  };
  useEffect(() => {
    if (inlineQuiz?.review && quizSection.current) quizSection.current.focus({ preventScroll: true });
  }, [inlineQuiz?.review?.requestId]);
  const quizControls = task && quizLinks.length > 1 ? <div className={styles.row}>{quizLinks.map((link, index) => <button
    type="button" key={link.quizId} disabled={Boolean(editing)} aria-pressed={shownQuiz?.quizId === link.quizId}
    className={waitingQuiz && link.attemptId === attemptId && shownQuiz?.quizId !== link.quizId ? styles.primary : undefined}
    onClick={() => { pinQuiz(link.quizId); setInlineQuiz({ taskId: task.id, version: task.version ?? 1, quizId: link.quizId }); setQuizFeedback(""); }}>{link.historical ? "查看历史作答" : "查看题组"} {index + 1}</button>)}</div> : null;
  const startForm = creating || !task || (startingTask.current === latestTask?.id && processing);
  const opening = Boolean(startingTask.current && processing);
  const isEnd = Boolean(task && terminal.has(task.status));
  const reviewing = Boolean(shownQuiz && (pinnedQuiz === shownQuiz.quizId || (waitingQuiz && task?.status === "waiting" && !sourceAssociationBlocked)));
  const invalidScope = task?.recovery?.kind === "source_invalid" || task?.recovery?.kind === "version_changed";
  const holdingFeedback = Boolean(shownQuiz?.completed && pinnedQuiz === shownQuiz.quizId && !invalidScope);
  const activeQuiz = Boolean(reviewing && !editing && !startForm && (holdingFeedback || (!approvalWaiting && !task?.recovery)));
  const explanation = task?.explanations?.at(-1);
  const canLeaveQuiz = Boolean(task && shownQuiz && !processing && !pendingAdvance && !busy &&
    (isEnd || approvalWaiting || task.recovery || !waitingQuiz || attemptId !== shownQuiz.attemptId));
  const leaveQuiz = () => {
    if (!canLeaveQuiz || !task) return;
    pinQuiz(null);
    const next = quizLinks.find(link => link.attemptId === attemptId);
    if (next) setInlineQuiz({ taskId: task.id, version: task.version ?? 1, quizId: next.quizId });
  };
  const onExplanation = Boolean(!startForm && !editing && !isEnd && !activeQuiz && !task?.recovery && !approvalWaiting && !sourceAssociationBlocked && !waitingQuiz);
  const archivedExplanations = (task?.explanations ?? []).filter(item => !onExplanation || item.id !== explanation?.id);
  const olderIssue = archivedExplanations.some(item => item.contentIssue?.status === "known_issue" || task?.completion?.contentIssues?.some(issue => issue.explanationId === item.id));
  const stepId = startForm ? "start" : !task ? "load" : task.id + ":" + (task.version ?? 1) + ":" +
    (editing ? "adjust" : task.recovery && !isEnd ? "recover:" + task.recovery.kind : approvalWaiting ? "note:" + task.approval!.id :
      isEnd ? "summary" : sourceAssociationBlocked ? "scope" : task.wait ? task.wait.kind + ":" + (task.wait.refId ?? explanation?.id ?? task.wait.message) : task.status);

  const startCard = <fieldset className={skin.start} disabled={disabled || busy || opening || Boolean(pendingStart.current)}>
    <label className={skin.field}><span data-review-title="" tabIndex={-1}>复习目标</span>
      <textarea maxLength={1000} rows={1} value={goal} placeholder="例如：考考我对这两份材料的理解" onChange={event => setGoal(event.target.value)} /></label>
    <fieldset className={skin.checks}><legend>{scopeMode === "materials" ? "选择复习材料" : scopeMode === "chapters" ? "选择复习章节" : "选择知识点"}</legend>
      {scopeMode === "materials" ? materials.map(item => <label className={skin.check} key={item.id}><input type="checkbox" checked={reviewMaterials.includes(item.id)}
        onChange={() => setMaterialScope(toggle(reviewMaterials, item.id))} />{item.title}</label>) : chapters.map(chapter => <div key={chapter.id}>
        {scopeMode === "chapters" ? <label className={skin.check}><input type="checkbox" checked={chapterIds.includes(chapter.id)} onChange={() => setChapterIds(toggle(chapterIds, chapter.id))} />{chapter.title}</label>
          : <><strong>{chapter.title}</strong>{chapter.nodes.map(node => <label className={skin.check} key={node.id}><input type="checkbox" checked={nodeIds.includes(node.id)} onChange={() => setNodeIds(toggle(nodeIds, node.id))} />{node.title}</label>)}</>}
      </div>)}
      {!hasScope ? <p className={skin.note}>{scopeMode === "materials" ? materials.length ? "请至少勾选一份材料。" : "请先到材料页添加第一份材料。" : "请选择已有章节或知识点，或改用材料范围。"}</p> : null}
    </fieldset>
    <details className={skin.more}><summary>范围与授权</summary>
      <label>复习范围<select value={scopeMode} onChange={e => setScopeMode(e.target.value)}><option value="materials">材料</option><option value="chapters">章节</option><option value="nodes">知识点</option></select></label>
      <p>{scopeMode === "materials" ? "读取勾选材料的可用正文。PDF 沿用已授权的解析页与区域。" : "仅读取所选章节或知识点绑定的原文段落。"}</p>
      <label className={skin.check}><input type="checkbox" checked={includeHistory} onChange={e => setHistory(e.target.checked)} />允许读取本范围的相关作答历史</label>
      <label className={skin.check}><input type="checkbox" checked={includeNotes} onChange={e => setNotes(e.target.checked)} />纳入本范围的个人笔记</label>
      <label className={skin.check}><input type="checkbox" checked={includeSupplements} onChange={e => setSupplements(e.target.checked)} />允许本范围的材料外补充解释</label>
      {includeSupplements ? <p>可读取范围内已保存的补充，并在讲解中标出材料外内容。讲解随本轮保存，笔记需另行确认。</p> : null}
    </details>
    <div className={skin.tail}><button type="button" className={skin.mainButton} data-turn="next" disabled={!goal.trim() || !hasScope} onClick={() => void start()}>{opening || busy ? "正在准备复习…" : "开始复习"}</button></div>
  </fieldset>;
  const assessment = task?.completion ? <LearningAgentCompletion completion={task.completion} taskVersion={task.version ?? 1} ended={isEnd}
    quizLinks={quizLinks} materials={materials} disabled={Boolean(editing)} onReview={ref => reviewQuestion({ quizId: ref.quizId, attemptId: ref.attemptId, index: ref.questionIndex })} onSource={onSource} /> : null;
  const taskSummary = task ? <>
      {task.reviewSummary ? <ReviewSummary summary={task.reviewSummary} quizLinks={quizLinks} disabled={Boolean(editing)} onReview={reviewQuestion} onSource={onSource} /> : null}
      {assessment && isEnd && task.reviewSummary && task.completion?.outcome !== "stale" && task.completion?.taskVersion === (task.version ?? 1)
        ? <details className={skin.more}><summary>目标判断与依据</summary>{assessment}</details> : assessment}
  </> : null;
  const nextStep = task ? <>
      {showNextStep ? <section className={skin.nextStep} aria-label="接下来">
        {sourceAssociationBlocked ? <h4>先核对本轮复习</h4> : null}
        <p>{sourceAssociationBlocked ? "请使用“调整本轮复习”核对目标与材料，或先结束本轮。无需为解决来源关联问题继续答题；已有题组与作答保持原样，讲解也会保留。调整后将重新读取原文并核对关联。" : task.wait!.message}</p>
        {sourceAssociationBlocked ? <button type="button" disabled={interactionLocked} onClick={end}>结束本轮复习</button> : null}
        {!sourceAssociationBlocked && waitingQuiz && shownQuiz?.attemptId !== attemptId ? <p className={styles.muted}>下一组练习已准备好，可在本轮练习中切换查看。</p> : null}
      {task.status === "waiting" && !sourceAssociationBlocked && !waitingQuiz && !approvalWaiting && task.wait?.kind !== "confirmation" && !editing ? <div><details className={skin.more}><summary>补充反馈</summary><label>你的反馈<textarea rows={2} maxLength={1000} value={feedback} disabled={busy || Boolean(pendingControl.current) || pendingAdvance?.id === task.id} onChange={event => setFeedback(event.target.value)} placeholder="例如：这段讲解有帮助，我想练习一下；或说明仍不明白的地方。" /></label></details>
        {explanationMissing && !explanationToConfirm ? <p className={styles.muted}>本轮还没有相关讲解。你可以先补充困惑或需要核对的材料。</p> : null}
        {explanationToConfirm ? <><p className={styles.muted}>{explanationHasKnownIssue ? "这段讲解需要重新核对。你可以说明问题，已有讲解会保留。" : "针对最近一次讲解，请明确告诉我们疑问是否已解决。只记录这次反馈，不把它当作学习检查通过。"}</p>
          <div className={styles.row}>{!explanationHasKnownIssue && !explanationMissing ? <button type="button" data-turn="next" className={skin.mainButton} disabled={interactionLocked} onClick={() => explanationFeedback(explanationToConfirm.id, "resolved")}>疑问已解决</button> : null}
          <button type="button" data-turn="next" disabled={interactionLocked} onClick={() => explanationFeedback(explanationToConfirm.id, "needs_clarification")}>仍需说明</button>
          <button type="button" disabled={interactionLocked || !feedback.trim()} onClick={() => void control("feedback")}>提交其他反馈</button></div></>
          : <button type="button" data-turn="next" className={skin.mainButton} disabled={interactionLocked} onClick={() => void control("feedback", undefined, false, feedback.trim() || "继续复习")}>{busy || processing ? "正在提交…" : feedback.trim() ? "提交反馈并继续" : "继续"}</button>}</div> : null}

      </section> : null}
  </> : null;
  const receipt = task ? <>
      {task.status === "budget_exhausted" ? <p className={styles.agentNotice}>{endReason && endReason !== "本任务预算耗尽，已停止；等待用户的时间不计入计算预算。"
        ? endReason : "本轮复习因执行限制停止，旧记录未保存具体原因。已有内容已保留，你可以开始新的复习。"}</p>
        : task.status === "paused" && task.endReason === "用户已拒绝这项提案；原行动不会作为生成失败重试。" ? <p className={styles.agentNotice}>你已拒绝这项笔记建议，可以调整复习或结束本轮。</p>
        : task.endReason && !(task.status === "needs_attention" && task.recovery) ? <p className={styles.agentNotice}>{task.endReason}</p> : null}
  </> : null;
  return <section className={skin.guide} aria-label="复习向导">
    <header className={skin.heading}>{courseTitle ? <p className={skin.course}>课程　{courseTitle}</p> : null}<h1>复习卡匣</h1></header>
    <ReviewDeck identity={pageId + ":" + (loaded && !task && !creating ? "empty" : "session")} failed={Boolean(error)}>
      {!activeQuiz && loaded && (startForm || editing || isEnd || sourceAssociationBlocked || approvalWaiting || task?.recovery || !waitingQuiz || !quizLinks.length) ? <ReviewCardMark id={stepId} /> : null}
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      {!loaded ? <p role="status">正在读取复习任务…</p> : startForm ? <>
        {startCard}
        {pendingStart.current && !busy ? <button type="button" onClick={() => void start()}>核对本次任务是否已开始</button> : null}

      </> : task ? <>
      {editing === task.id ? <LearningAgentAdjustmentForm key={task.id} task={task} materials={materials} chapters={chapters} disabled={interactionLocked} onSubmit={adjust} onRefresh={() => void load()} onClose={() => setEditing(null)} /> : null}
      {!editing ? <>
      {latestDelivery && latestDelivery.published < latestDelivery.requested ? <section className={styles.agentNotice} aria-label={latestDelivery.published ? "部分练习已准备好" : "这次练习未准备好"}>
        <h4>{latestDelivery.published ? `已准备好 ${latestDelivery.published} 道练习`
          : latestDelivery.rejected.some(reason => reason.code === "unknown") ? "这次题目的生成结果尚未确认" : "这次未能准备好可靠的题目"}</h4>
        <p>{latestDelivery.message}</p>
        <p className={styles.muted}>{latestDelivery.nextStep}</p>
      </section> : null}
      {!activeQuiz && task.recovery && !terminal.has(task.status) ? <section aria-label="处理任务中断" className={styles.agentRecovery}>
        <h4>{({ unknown: "结果未知，先核对原操作", known_failed: "上次操作明确失败", not_started: "上次操作尚未开始", succeeded: "原操作已有结果", source_invalid: "来源已变化，需要重新确认", version_changed: "复习内容已更新", interrupted: "执行已中断", feedback_received: "已记录题目疑问" })[task.recovery.kind]}</h4>
        <p>{task.recovery.kind === "version_changed" ? "复习内容或待确认的笔记已变化，请刷新后重新确认。" : task.recovery.message}</p>
        <div className={styles.row}>
          {task.recovery.allowedControls.includes("inspect") ? <button type="button" disabled={interactionLocked || Boolean(editing)} onClick={() => recover("inspect")}>核对原操作结果</button> : null}
          {task.recovery.allowedControls.includes("retry") && task.recovery.kind !== "unknown" ? <button type="button" disabled={interactionLocked || Boolean(editing)} onClick={() => recover("retry")}>{task.recovery.kind === "known_failed" ? "重试明确失败的操作" : task.recovery.kind === "not_started" ? "执行尚未开始的操作" : "继续已核对的操作"}</button> : null}
          {task.recovery.allowedControls.includes("adjust") ? <button type="button" disabled={interactionLocked || Boolean(editing)} onClick={() => setEditing(task.id)}>重新确认本轮范围</button> : null}
          <button type="button" disabled={interactionLocked || Boolean(editing)} onClick={end}>结束并交回本轮复习</button>
        </div>
        {task.recovery.kind === "unknown" ? <p className={styles.muted}>暂时无法确认是否完成。请先检查已有结果，以免重复生成。</p> : null}
      </section> : null}
      {!activeQuiz && approvalWaiting ? <section aria-label="待确认笔记" className={styles.agentApproval}><h4>{task.approval!.title}</h4><p>{task.approval!.summary}</p>
        <p>追加目标：{task.approval!.target}</p><p className={styles.muted}>下面是将准确追加的内容；不会覆盖原笔记。普通读取与练习不需要这项确认。</p>
        <div className={styles.frameworkNote}><p className={styles.original}>{task.approval!.content}</p></div>
        <p>材料外补充：{task.approval!.includesSupplement ? "包含，已明确标注" : "不包含"}。</p>
        {task.approval!.sources?.length ? <div className={styles.sources}>{task.approval!.sources.map((source, index) => <button key={index} type="button" onClick={() => onSource(source.materialId, source.parsed?.physicalPage ?? source.paragraph, source.parsed)}>查看笔记引用原文 {index + 1}</button>)}</div> : null}
        <div className={styles.row}><button type="button" className={styles.primary} disabled={interactionLocked || Boolean(editing) || task.status !== "waiting"} onClick={() => approvalDecision("approve")}>批准追加到个人笔记</button>
          <button type="button" disabled={interactionLocked || Boolean(editing) || task.status !== "waiting"} onClick={() => approvalDecision("reject")}>拒绝这项笔记提议</button></div>
        <p className={styles.muted}>只会保存你确认的这份内容。关闭页面不会保存；调整范围或来源变化后，需要重新确认。</p>
      </section> : null}
      {activeQuiz && shownQuiz ? <section ref={quizSection} tabIndex={-1} aria-label={shownQuiz.historical ? "相关历史作答" : "本轮练习"}>
        {shownQuiz.historical ? <p className={skin.note}>相关历史作答 · 原题、作答与成绩保持不变。</p> : null}
        <LearningQuiz key={task.id + ":" + (task.version ?? 1) + ":" + shownQuiz.quizId} pageId={pageId} materials={materials} selected={selected}
          disabled={disabled} saveSelection={saveSelection} onSource={onSource} embedded openQuizId={shownQuiz.quizId}
          openReview={inlineQuiz?.review} onAttemptSaved={savedAttempt} onContinueReview={leaveQuiz} reviewNextReady={canLeaveQuiz} />
        {shownQuiz.completed && processing ? <p role="status">作答已保存，复习向导正在根据这次结果准备下一步。解析会继续保留。</p> : null}
        {quizSyncError ? <p role="alert">{quizSyncError}</p> : null}
        {quizSyncError && completedWait && !pendingControl.current ? <button type="button" disabled={busy} onClick={retryQuizSync}>核对作答衔接</button> : null}
      </section> : (!task.recovery && !approvalWaiting) || isEnd ? <>
        {isEnd ? <div className={skin.result}><h3 data-review-title="">{task.goal}</h3>{taskSummary}{receipt}</div>
          : sourceAssociationBlocked ? <>{taskSummary}{nextStep}</>
          : waitingQuiz && task.status === "waiting" ? quizLinks.length ? <ReviewWaiting /> : <><h3 data-review-title="">{task.goal}</h3><p>当前题组暂不可用。可以刷新任务，或调整本轮复习范围。</p></>
          : <><h3 data-review-title="">{task.goal}</h3>
            {explanation ? <><p className={skin.bodyText}>{explanation.text}</p>
              {explanationHasKnownIssue || explanation.contentIssue?.status === "known_issue" ? <p role="alert">这段讲解存在内容矛盾，请核对原文或要求重新讲解。</p> : null}
              {olderIssue ? <p className={skin.note} role="alert">较早的讲解有内容矛盾，可在本轮记录中核对。</p> : null}
              {explanation.sources?.map((source,i) => <button className={skin.quiet} key={source.materialId + ":" + i} type="button" onClick={() => onSource(source.materialId, source.parsed?.physicalPage ?? source.paragraph, source.parsed)}>查看引用原文 {i+1}</button>)}</> : null}
            {nextStep}{receipt}
            {!task.wait && !task.endReason && task.status !== "paused" && !processing ? <p role="status">{task.currentAction ? actionLabels[task.currentAction] ?? "正在准备下一步…" : statusLabels[task.status]}</p> : null}</>}
      </> : null}
      </> : null}
      {pendingControl.current && !busy ? <button type="button" onClick={() => void work(() => submitControl(pendingControl.current!))}>核对本次任务操作</button> : null}
      {latestTask && (processing || latestTask.status === "paused" || latestTask.status === "cancelled") ? <p role="status" className={skin.note}>{statusLabels[latestTask.status]}</p> : null}
      {pendingAdvance?.id === task.id ? <p role="status" className={skin.note}>反馈已受理，正在读取任务进度…</p> : null}
      </> : null}
    </ReviewDeck>
    <div className={skin.tools}>
      {task && startForm && !opening ? <button type="button" disabled={busy || Boolean(pendingStart.current)} onClick={() => selectTask(task.id)}>返回当前任务</button> : null}
      {task && !startForm ? <details><summary>本轮记录与管理</summary>
      {tasks.length > 1 ? <label className={styles.agentTaskPicker}>已保存任务<select value={task.id} disabled={interactionLocked || Boolean(editing)} onChange={event => selectTask(event.target.value)}>{tasks.map(item => <option key={item.id} value={item.id}>{item.goal} · {statusLabels[item.status]}</option>)}</select></label> : null}
        {activeQuiz ? <h3>{task.goal}</h3> : null}<p>复习范围：{scopeDescription(task.scope)}</p>
        <p>相关历史：{task.scope.includeHistory ? "允许" : "不读取"} · 个人笔记：{task.scope.includeNotes ? "已纳入" : "未纳入"} · 材料外补充：{task.scope.includeSupplements ? "已纳入" : "未纳入"}</p>
        {!isEnd && !sourceAssociationBlocked ? taskSummary : null}
        {archivedExplanations.length ? <details><summary>讲解记录 · {archivedExplanations.length}</summary>
          {archivedExplanations.map((item,index) => <section key={item.id}><h4>本轮讲解 {index+1}</h4>
            {item.contentIssue?.status === "known_issue" || task.completion?.contentIssues?.some(issue => issue.explanationId === item.id) ? <p>这段讲解存在内容矛盾，请核对引用原文。</p> : null}<p className={styles.original}>{item.text}</p>
            {item.sources?.map((source,i) => <button type="button" key={i} onClick={() => onSource(source.materialId, source.parsed?.physicalPage ?? source.paragraph, source.parsed)}>讲解原文 {i+1}</button>)}</section>)}</details> : null}
        {activeQuiz && canLeaveQuiz ? <button type="button" onClick={leaveQuiz}>返回当前步骤</button> : null}
        {quizControls}
        {!activeQuiz && quizLinks.length === 1 ? <button type="button" disabled={Boolean(editing)} onClick={() => pinQuiz(quizLinks[0].quizId)}>回看本轮作答</button> : null}
        {activeQuiz && waitingQuiz ? nextStep : null}
        {shownQuiz ? <>
        {shownQuiz.disputed ? <p className={styles.agentNotice}>这组题已标记为有疑问，不再用它的成绩判断薄弱点。已有作答保持原样。</p>
          : shownQuiz.attemptId && !shownQuiz.historical && task.status !== "cancelled" ? <details className={styles.agentDispute}><summary>这组题有疑问</summary><div className={styles.agentDisputeBody}>
            <label>说明题目疑问<textarea rows={2} maxLength={1000} value={quizFeedback} disabled={busy || Boolean(pendingControl.current) || Boolean(editing)} onChange={event => setQuizFeedback(event.target.value)} placeholder="说明有疑问的题目或依据，先停止用这组题判断薄弱点。" /></label>
            <button type="button" disabled={busy || !quizFeedback.trim() || Boolean(pendingControl.current) || Boolean(editing)} onClick={disputeQuiz}>提交疑问并暂停</button>
            <p className={styles.muted}>提交后暂停后续复习，并标记这组题不用于诊断。已有答案与成绩保持原样。</p>
          </div></details> : null}
        </> : null}
        {activeQuiz && isEnd ? receipt : null}
        <p>题目与讲解请结合原文判断，复习结束不代表已经掌握。</p>
      {!terminal.has(task.status) ? <div className={styles.agentTaskControls}>
        {!editing ? <button type="button" disabled={interactionLocked} onClick={() => setEditing(task.id)}>调整本轮复习</button> : null}
        <div className={styles.row}>
        {task.status === "paused" || task.status === "ready" ? <button type="button" disabled={interactionLocked || Boolean(editing)} onClick={() => void control("resume")}>继续任务</button> : task.status !== "needs_attention" ? <button type="button" disabled={busy || Boolean(pendingControl.current) || Boolean(editing)} onClick={() => void control("pause")}>暂停任务</button> : null}
        <button type="button" className={styles.danger} disabled={busy || Boolean(pendingControl.current) || Boolean(editing)} onClick={() => void control("cancel")}>取消任务</button>
        </div>
      </div> : null}
      </details> : null}
      <button type="button" disabled={busy} onClick={() => void load()}>刷新任务</button>
      {task && !startForm ? <button type="button" disabled={interactionLocked || Boolean(editing)} onClick={() => { setCreating(true); pinQuiz(null); setGoal(""); setMaterialScope(null); setHistory(false); setNotes(false); setSupplements(false); setError(""); }}>开始另一项复习</button> : null}
    </div>
  </section>;
}
