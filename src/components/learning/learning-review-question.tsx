"use client";

import { Fragment, useId, useLayoutEffect, useRef } from "react";
import type { QuizActionInput, QuizAttemptView } from "@/lib/domain/learning-quiz";
import { LearningText } from "./learning-text";
import { ReviewCardMark } from "./learning-review-deck";
import skin from "./learning-review.module.css";

type Props = {
  attempt: QuizAttemptView; index: number; disabled: boolean; busy: boolean; uncertain: boolean;
  shown: boolean; pendingChoice?: string | null; sourceText: string; onSource: (index: number) => void;
  act: (action: QuizActionInput["action"], optionId?: string) => void;
  turn: (next: number) => void; finish: () => void; nextStep?: () => void; nextReady?: boolean; results: () => void;
};

export function ReviewQuestion({ attempt, index, disabled, busy, uncertain, shown, pendingChoice, sourceText, onSource, act, turn, finish, nextStep, nextReady, results }: Props) {
  const title = useId();
  const q = attempt.questions[index], progress = q.progress;
  const locked = busy || uncertain || disabled;
  const done = attempt.completed || progress.submitted || progress.skipped || progress.revealed;
  const selected = q.options.find(o => o.id === (pendingChoice ?? progress.optionId));
  const feedback = shown ? q.feedback : null;
  const feedbackNode = useRef<HTMLElement>(null);
  const previousFace = useRef<{ id: string; hadFeedback: boolean } | null>(null);
  const face = attempt.id + ":" + q.index;
  const hasFeedback = Boolean(feedback);
  useLayoutEffect(() => {
    const node = feedbackNode.current, previous = previousFace.current;
    if (node && previous?.id === face && !previous.hadFeedback && hasFeedback) node.dataset.reveal = "true";
    previousFace.current = { id: face, hadFeedback: hasFeedback };
    return () => { node?.removeAttribute("data-reveal"); };
  }, [face, hasFeedback]);
  const confirmTrigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const trigger = confirmTrigger.current;
    if (!shown || !trigger) return;
    confirmTrigger.current = null;
    if (document.activeElement === document.body || document.activeElement === trigger) feedbackNode.current?.focus({ preventScroll: true });
  }, [shown]);
  const answer = feedback && q.options.find(option => option.id === feedback.correctOptionId);
  const reason = feedback?.reasons.find(item => item.id === selected?.id)?.reason;
  const response = feedback && <section className={skin.feedback} aria-label="本题解析" ref={feedbackNode} tabIndex={-1}>
    <div className={skin.feedbackClip}><div className={skin.feedbackInner}><strong>{progress.skipped ? "已跳过" : progress.revealed ? "已查看答案" : feedback.correct ? "答对了" : "本题未答对"}{selected ? " · 你的选择 " + (selected.label ?? selected.id) : ""}{answer ? " · 正确答案 " + (answer.label ?? answer.id) : ""}</strong>
      <p><LearningText>{feedback.explanation}</LearningText></p>
      {selected && !feedback.correct && reason && reason !== feedback.explanation ? <p><LearningText>{reason}</LearningText></p> : null}
    </div></div></section>;
  const last = index + 1 === attempt.questions.length;
  return <article aria-label="当前作答">
    <ReviewCardMark id={attempt.id + ":" + q.index} />
    <p className={skin.status}><span>{attempt.title}</span> · 第 {index + 1} 题 / 共 {attempt.questions.length} 题</p>
    <h3 className={skin.stem} id={title} data-review-title="" tabIndex={-1}><LearningText>{q.stem}</LearningText></h3>
    <div role="radiogroup" aria-labelledby={title} className={skin.options}>{q.options.map(option => <Fragment key={option.id}>
      <label className={skin.option} data-selected={selected?.id === option.id}>
        <input type="radio" name={"review-" + attempt.id + "-" + index} aria-label={(option.label ?? option.id) + ". " + option.text}
          disabled={locked || done} checked={selected?.id === option.id} onChange={() => act("choose", option.id)} />
        <span><LearningText>{option.text}</LearningText></span>
      </label>{selected?.id === option.id ? response : null}
    </Fragment>)}</div>
    {!selected ? response : null}
    {progress.hinted ? <p className={skin.note}>本题提示　{q.hint ?? "本题没有额外提示。"}</p> : null}
    {sourceText ? <p className={skin.bodyText}>{sourceText}</p> : null}
    {feedback && feedback.reasons.length > 0 ? <details className={skin.more}><summary>各选项说明</summary>{feedback.reasons.map(item => <p key={item.id}>{q.options.find(o => o.id === item.id)?.label ?? item.id} · {item.reason}</p>)}</details> : null}
    {!done ? <div className={skin.choiceTools}>
      <button className={skin.quiet} disabled={locked || progress.hinted} onClick={() => act("hint")}>提示</button>
      <button className={skin.quiet} disabled={locked} onClick={() => act("skip")}>跳过本题</button>
      {attempt.mode === "practice" ? <button className={skin.quiet} disabled={locked} onClick={() => act("reveal")}>看答案</button> : null}
    </div> : null}
    <div className={skin.actions}>
      {feedback?.sources.map((source, i) => <button key={i} className={skin.quiet} disabled={source.state !== "available" || busy} onClick={() => onSource(i)}>
        {source.state === "material_deleted" ? "来源已删除" : source.state !== "available" ? "来源已变化" : source.kind === "material" ? "查看原文" : source.kind === "note" ? "查看笔记依据" : "查看补充依据"}{feedback.sources.length > 1 ? " " + (i + 1) : ""}
      </button>)}
      {index > 0 ? <button data-turn="back" className={skin.quiet} disabled={locked} onClick={() => turn(index - 1)}>上一题</button> : null}
      {attempt.mode === "practice" && !done ? <button className={skin.mainButton} disabled={locked || !selected} onClick={event => {
        confirmTrigger.current = event.detail === 0 ? event.currentTarget : null; act("submit");
      }}>{busy ? "正在保存…" : "确认答案"}</button>
        : !last ? <button className={skin.mainButton} data-turn="next" disabled={locked || (!done && !selected)} onClick={() => turn(index + 1)}>{shown ? "继续复习" : "下一题"}</button>
        : !attempt.completed ? <button className={skin.mainButton} disabled={locked} onClick={finish}>{busy ? "正在交卷…" : "交卷并查看结果"}</button>
        : <button className={skin.mainButton} data-turn="next" disabled={locked || (nextStep && !nextReady)} onClick={nextStep ?? results}>{nextStep ? nextReady ? "继续复习" : "正在准备下一步…" : "查看本次结果"}</button>}
    </div>
    <span role="status" className={skin.sr}>{busy ? "正在保存" : uncertain ? "保存尚未确认" : shown ? "反馈已显示" : selected ? "选择已保存" : ""}</span>
  </article>;
}
