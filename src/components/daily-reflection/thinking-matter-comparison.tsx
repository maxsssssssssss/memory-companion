"use client";

import { storeDailyReading } from "@/lib/client/draft-revocation";
import { type FormEvent, type RefObject, useEffect, useState } from "react";
import type { ThinkingMatterComparisonInput, ThinkingMatterMutation, ThinkingMatterView } from "@/lib/domain/reflection-thinking-matter";

import styles from "./daily-reflection.module.css";
import look from "./thinking-progress-drawer.module.css";

function operationKey() { return `thinking-${crypto.randomUUID()}`; }
function formatUpdated(value: string) { return new Date(value).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }); }

type OptionDraft = {
  id?: string; name: string; content: string;
  reasons: string; limits: string; costs: string; unknowns: string;
};
const emptyOption = (): OptionDraft => ({ name: "", content: "", reasons: "", limits: "", costs: "", unknowns: "" });
function lines(value: string) { return [...new Set(value.split(/\r?\n/u).map(line => line.trim()).filter(Boolean))]; }

type Editor = { version: number; question?: string; dimensions?: string; added: number; changes: Record<string, Partial<Omit<OptionDraft, "id">>> };
type Draft = { editor?: Editor; reason?: string };
export type ThinkingComparisonDraftMemory = { account: string; matter: string; draft: Draft };
function readDraft(key?: string): Draft {
  if (!key) return {};
  try { return JSON.parse(sessionStorage.getItem(key) ?? "{}") ?? {}; } catch { return {}; }
}

export function ThinkingComparison({ view, busy, onMutate, accountKey, memory }: {
  memory: RefObject<ThinkingComparisonDraftMemory | null>;
  view: ThinkingMatterView; busy: boolean; accountKey?: string; onMutate(input: ThinkingMatterMutation): Promise<boolean>;
}) {
  const { matter, events } = view;
  const comparison = matter.comparison;
  const choice = matter.userChoice;
  const key = accountKey ? `reflection:think:comparison:${encodeURIComponent(accountKey)}:${encodeURIComponent(matter.id)}` : undefined;
  const [draft, setDraft] = useState<Draft>(() => memory.current?.account === matter.accountId && memory.current.matter === matter.id
    ? memory.current.draft : readDraft(key));
  const editor = draft.editor;
  const editing = Boolean(editor);
  const editVersion = editor?.version ?? matter.version;
  const reason = draft.reason ?? choice.reason;
  const question = editor?.question ?? comparison?.question ?? matter.question;
  const dimensions = editor?.dimensions ?? comparison?.dimensions.join("\n") ?? "";
  const canonical = comparison?.options.map(option => ({ id: option.id, name: option.name, content: option.content, reasons: option.reasons.join("\n"),
    limits: option.limits.join("\n"), costs: option.costs.join("\n"), unknowns: option.unknowns.join("\n") })) ?? [emptyOption(), emptyOption()];
  const options = [...canonical, ...Array.from({ length: Math.min(12, editor?.added ?? 0) }, emptyOption)]
    .map((option, index) => ({ ...option, ...editor?.changes?.[option.id ?? `new-${index}`] }));
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    memory.current = { account: matter.accountId, matter: matter.id, draft };
    if (!key) return;
    try {
      if (draft.editor || draft.reason !== undefined) storeDailyReading(key, JSON.stringify(draft));
      else sessionStorage.removeItem(key);
    } catch { /* The current form remains editable with storage disabled. */ }
  }, [draft, key, matter.accountId, matter.id, memory]);
  const nameFor = (id: string | null) => comparison?.options.find(option => option.id === id)?.name ?? "此前方案";
  const changes = events.filter(event => ["choice_changed", "comparison_edited", "corrected"].includes(event.kind));
  function describeChoice(value: unknown) {
    if (!value || typeof value !== "object") return null;
    const saved = value as Record<string, unknown>;
    if (saved.status === "undecided") return "暂不决定";
    if ((saved.status === "leaning" || saved.status === "selected") && typeof saved.optionId === "string") return `${saved.status === "leaning" ? "倾向" : "选择"}${nameFor(saved.optionId)}`;
    return null;
  }

  function startEdit() {
    setDraft(current => ({ ...current, editor: current.editor ?? { version: matter.version, added: 0, changes: {} } }));
    setFormError(null);
  }

  function patchEditor(change: Partial<Editor>) {
    setDraft(current => current.editor ? { ...current, editor: { ...current.editor, ...change } } : current);
  }
  function closeEditor() { setDraft(current => ({ ...current, editor: undefined })); }

  function updateOption(index: number, field: keyof Omit<OptionDraft, "id">, value: string) {
    const id = options[index].id ?? `new-${index}`;
    if (editor) patchEditor({ changes: { ...editor.changes, [id]: { ...editor.changes[id], [field]: value } } });
  }

  async function saveComparison(event: FormEvent) {
    event.preventDefault();
    if (editVersion !== matter.version) return;
    if (!question.trim() || options.some(option => !option.name.trim())) { setFormError("请写下比较的问题和每个方案的名称。"); return; }
    if (lines(dimensions).length > 16 || options.some(option => [option.reasons, option.limits, option.costs, option.unknowns].some(value => lines(value).length > 12))) {
      setFormError("关注点最多 16 项；每个方案每栏最多保留 12 条要点。"); return;
    }
    const input: ThinkingMatterComparisonInput = { question, dimensions: lines(dimensions),
      options: options.map(option => ({ ...(option.id ? { id: option.id } : {}), name: option.name, content: option.content,
        reasons: lines(option.reasons), limits: lines(option.limits), costs: lines(option.costs), unknowns: lines(option.unknowns) })),
      recommendation: comparison?.recommendation ? { optionId: comparison.recommendation.optionId, text: comparison.recommendation.text } : null,
    };
    if (await onMutate({ operationKey: operationKey(), expectedVersion: editVersion, kind: "comparison", comparison: input,
      questionEdited: question.trim() !== comparison?.question })) closeEditor();
  }

  async function recordChoice(status: "undecided" | "leaning" | "selected", optionId: string | null, rejectedIds = choice.rejectedIds) {
    if (await onMutate({ operationKey: operationKey(), expectedVersion: matter.version, kind: "choice", status, optionId, reason, rejectedIds })) {
      setDraft(current => current.reason === reason ? { ...current, reason: undefined } : current);
    }
  }

  function unavailableOption(sourceId: string) {
    const state = events.find(event => event.id === sourceId)?.data.interpretationStatus;
    return state === "corrected" || state === "unavailable" ? state : null;
  }

  const choiceHistory = changes.length ? <details data-section="choices" className={styles.thinkingMatterHistoryDetails}><summary>查看取舍变化记录</summary><ol>{changes.map(event => <li key={event.id}><time dateTime={event.createdAt}>{formatUpdated(event.createdAt)}</time>
    {event.kind === "choice_changed" && describeChoice(event.data.choice) ? <p>{describeChoice(event.data.previousChoice) ?? "此前尚未记录"} → {describeChoice(event.data.choice)}</p> : null}
    <p>{event.text}</p>{typeof event.data.reason === "string" && event.data.reason && !event.text.includes(event.data.reason) ? <p>原因：{event.data.reason}</p> : null}</li>)}</ol></details> : null;

  return <section aria-label="方案比较" tabIndex={-1} data-progress="comparison" className={look.comparison}>
    <h3>方案比较</h3>
    {comparison ? <>
      {comparison.question !== matter.question && <p>{comparison.question}</p>}
      <div className={look.options}>{comparison.options.map(option => {
        const unavailable = unavailableOption(option.sourceEventId);
        const selected = choice.status === "selected" && choice.optionId === option.id;
        return <article aria-label={`方案：${option.name}`} key={option.id} className={look.option}
          data-selected={selected} data-think-receipt={selected ? "choice" : undefined}>
          <h4>{option.name}</h4>
          {option.content && <p>{option.content}</p>}
          {unavailable && <p className={styles.thinkingSourceUnavailable}>{unavailable === "corrected" ? "此前解释已被修正，暂不可选择。" : "来源已失效，暂不可选择。"}可以根据你现在的表达重新记录比较。</p>}
          <button className={look.choiceAction} aria-label={`选择：${option.name}`} aria-pressed={selected}
            disabled={Boolean(unavailable)} aria-disabled={busy || Boolean(unavailable) || selected}
            onClick={() => {
              if (!selected && !busy && !unavailable) void recordChoice("selected", option.id, choice.rejectedIds.filter(id => id !== option.id));
            }} type="button">{selected ? "已选择" : choice.status === "selected" ? "改选这个方案 →" : "选择这个方案 →"}</button>
          {!selected && choice.optionId === option.id && choice.status === "leaning" && <small>目前倾向</small>}
          {choice.rejectedIds.includes(option.id) && <small>暂不考虑</small>}
        </article>;
      })}</div>
      <details className={look.moreOptions} data-section="comparison-details">
        <summary>比较细节与取舍</summary>
        {comparison.dimensions.length > 0 && <p>这次关注：{comparison.dimensions.join(" · ")}</p>}
        {comparison.recommendation && <aside aria-label="助手的建议">
          <strong>助手的建议{comparison.recommendation.optionId ? `：${nameFor(comparison.recommendation.optionId)}` : ""}</strong>
          <p>{comparison.recommendation.text}</p>
        </aside>}
        <p data-think-receipt={choice.status !== "selected" ? "choice" : undefined}>你的选择：{choice.status === "undecided" ? "暂不决定" : `${choice.status === "leaning" ? "更倾向" : "已选择"}${nameFor(choice.optionId)}`}{choice.reason ? `；原因：${choice.reason}` : ""}</p>
        {choice.rejectedIds.length > 0 && <p>暂不考虑：{choice.rejectedIds.map(id => nameFor(id)).join("、")}</p>}
        <label className={styles.thinkingChoiceReason}>取舍原因（可不填）<textarea disabled={busy} maxLength={8000} onChange={event => setDraft({ ...draft, reason: event.target.value })} rows={2} value={reason} /></label>
        {comparison.options.map(option => {
          const unavailable = unavailableOption(option.sourceEventId);
          return <div key={option.id} className={look.optionDetails}>
            <h4>{option.name}</h4>
            <dl>{([["reasons", "可以考虑的理由"], ["limits", "适用前提与局限"], ["costs", "需要付出的代价"], ["unknowns", "还不知道的事"]] as const).map(([field, label]) => option[field].length ? <div key={field}><dt>{label}</dt><dd><ul>{option[field].map((point, index) => <li key={index}>{point}</li>)}</ul></dd></div> : null)}</dl>
            <div className={styles.thinkingMatterActions}>
              <button className={styles.secondaryButton} aria-label={`倾向：${option.name}`} aria-pressed={choice.status === "leaning" && choice.optionId === option.id} disabled={busy || Boolean(unavailable)} onClick={() => void recordChoice("leaning", option.id, choice.rejectedIds.filter(id => id !== option.id))} type="button">倾向这个方案</button>
              <button className={styles.secondaryButton} aria-label={`暂不考虑：${option.name}`} aria-pressed={choice.rejectedIds.includes(option.id)} disabled={busy || Boolean(unavailable)} onClick={() => void recordChoice(choice.optionId === option.id ? "undecided" : choice.status, choice.optionId === option.id ? null : choice.optionId, [...new Set([...choice.rejectedIds, option.id])])} type="button">暂不考虑</button>
            </div>
          </div>;
        })}
        <div className={styles.thinkingMatterActions}>
          <button className={styles.secondaryButton} disabled={busy} onClick={() => void recordChoice("undecided", null)} type="button">暂不决定</button>
          <button className={styles.secondaryButton} disabled={busy} onClick={startEdit} type="button">编辑方案比较</button>
        </div>
        {choiceHistory}
      </details>
    </> : <button data-subtle-action="" disabled={busy} onClick={startEdit} type="button">编辑方案比较</button>}

    {!comparison && choiceHistory}
    {editing ? <form className={styles.thinkingComparisonEditor} onSubmit={event => void saveComparison(event)}>
      <label>比较问题<input disabled={busy} maxLength={8000} onChange={event => patchEditor({ question: event.target.value })} value={question} /></label>
      <label>比较关注点（每行一个）<textarea disabled={busy} maxLength={4000} onChange={event => patchEditor({ dimensions: event.target.value })} rows={3} value={dimensions} /></label>
      {options.map((option, index) => <fieldset key={option.id ?? `new-${index}`}><legend>方案 {index + 1}</legend>
        <label>名称<input aria-label={`方案 ${index + 1} 名称`} disabled={busy} maxLength={240} onChange={event => updateOption(index, "name", event.target.value)} value={option.name} /></label>
        <label>内容<textarea aria-label={`方案 ${index + 1} 内容`} disabled={busy} maxLength={4000} onChange={event => updateOption(index, "content", event.target.value)} rows={3} value={option.content} /></label>
        <small id={`think-option-format-${index}`}>以下各项每行一条</small>
        {([ ["reasons", "理由"], ["limits", "前提与局限"], ["costs", "代价"], ["unknowns", "未知信息"] ] as const).map(([field, label]) => <label key={field}>{label}<textarea aria-label={`方案 ${index + 1} ${label}`} aria-describedby={`think-option-format-${index}`} disabled={busy} maxLength={14400} onChange={event => updateOption(index, field, event.target.value)} rows={2} value={option[field]} /></label>)}
      </fieldset>)}
      {formError ? <p className={styles.inlineError} role="alert">{formError}</p> : null}
      {editVersion !== matter.version ? <p className={styles.thinkingMatterNotice} role="status">比较已更新，当前草稿已保留。请取消编辑，再核对最新方案。</p> : null}
      <div className={styles.thinkingMatterActions}><button className={styles.secondaryButton} disabled={busy || options.length >= 12} onClick={() => patchEditor({ added: (editor?.added ?? 0) + 1 })} type="button">新增方案</button>
        <button className={styles.primaryButton} disabled={busy || editVersion !== matter.version} type="submit">保存方案比较</button><button className={styles.secondaryButton} disabled={busy} onClick={closeEditor} type="button">取消编辑比较</button></div>
    </form> : null}

  </section>;
}
