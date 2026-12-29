"use client";

import { sessionGeneration } from "@/lib/client/session-change";
import { bookPersonHref } from "@/lib/domain/date-companion-book-navigation";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ProductState } from "@/components/product-system/product-primitives";
import type {
  DateCompanionMemoryBridgeState,
  DateCompanionMemoryMutationState,
  DateCompanionRelationshipType
} from "@/lib/domain/date-companion";

import { currentScrapbookPerson, personIdentities } from "./companion-person-scrapbook-model";
import type { useSettingsPath } from "./people-settings-path";
import "./people-settings.css";
import { Chevron, CompanionWithdrawal } from "./companion-withdrawal";
import type { WithdrawalImpact, WithdrawalReceipt } from "@/lib/client/date-companion-api";
import styles from "./date-companion.module.css";

type CompanionPeopleProps = {
  back?: ReturnType<typeof useSettingsPath>;
  active?: boolean;
  peerWithdrawalRevision?: number;
  titleForRecord?: (interactionId: string) => string | null;
  hrefFor?: (path: string) => string;
  state: DateCompanionMemoryBridgeState;
  mutationState: DateCompanionMemoryMutationState;
  onCreatePerson(displayName: string, intentKey?: string): Promise<void>;
  onSaveMapping(input: {
    selfPersonId: string;
    companionPersonId: string;
    relationshipType: DateCompanionRelationshipType;
  }): Promise<void>;
  onSetRetention(enabled: boolean): Promise<void>;
  onPreviewWithdrawal(signal: AbortSignal): Promise<WithdrawalImpact>;
  onPurge(version: string): Promise<WithdrawalReceipt>;
  onRetry(interactionId: string): Promise<void>;
  onRefresh(): Promise<void>;
};

const RELATIONSHIP_TYPES: Array<{ value: DateCompanionRelationshipType; label: string }> = [
  { value: "dating", label: "正在约会" },
  { value: "partner", label: "伴侣" },
  { value: "friend", label: "朋友" },
  { value: "other", label: "其他" }
];

const STATUS_COPY = {
  waiting_for_cleanup: "等待整理",
  pending: "等待整理",
  processing: "正在整理",
  completed: "已整理",
  retryable_failed: "整理未完成，可重试",
  needs_review: "需要重新确认人物或内容",
  cancelled: "未保留或已取消",
  not_queued: "尚未选择长期保留"
} as const;

const PERSON_DATE_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  day: "numeric",
  month: "numeric",
  timeZone: "Asia/Shanghai",
  year: "numeric"
});

function formatDate(value: string | null | undefined) {
  if (!value) return "确认时间未知";
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  const date = new Date(dateOnly ? `${value}T12:00:00+08:00` : value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  const parts = Object.fromEntries(PERSON_DATE_FORMATTER.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year} 年 ${parts.month} 月 ${parts.day} 日`;
}

type Ready = Extract<DateCompanionMemoryBridgeState, { status: "ready" }>;
type Operation = "mapping" | "create_person" | "retention" | "sync" | "refresh";

function PersonName({ name, suffix }: { name: string; suffix: string }) {
  return <bdi>{name}{suffix && <span className="ps-identity"> · {suffix}</span>}</bdi>;
}

function selection(state: Ready) {
  return {
    self: state.selfBinding?.status === "active" ? state.selfBinding.personId ?? "" : state.mapping?.selfPersonId ?? "",
    ta: state.mapping?.companionPersonId ?? "",
    type: state.mapping?.relationshipType ?? ""
  };
}

function currentAnchor() {
  return typeof window === "undefined" ? "" : location.hash.slice(1);
}

export function CompanionPeople(props: CompanionPeopleProps) {
  const { state, onRefresh } = props;
  return <section className="people-settings" data-person-folio="" id="trust-controls" tabIndex={-1}>
    {state.status === "ready" ? <Settings {...props} state={state} /> :
      <div className={styles.peopleBoundaryState}>
        {state.status === "error" ? <ProductState
          action={<button type="button" onClick={() => void onRefresh()}>重新读取</button>}
          description={state.message} title="人物暂时没有读取成功" tone="error" /> :
          <ProductState description="正在读取由你确认的人物。" title="正在找回人物" tone="loading" />}
      </div>}
  </section>;
}

function Settings({ state, mutationState, active = true, peerWithdrawalRevision = 0, back, titleForRecord, hrefFor = path => path,
  onSaveMapping, onCreatePerson, onSetRetention, onPreviewWithdrawal, onPurge, onRefresh, onRetry
}: CompanionPeopleProps & { state: Ready }) {
  const { mapping, setting } = state;
  const identity = useMemo(() => personIdentities(state.people), [state.people]);
  const current = active && currentScrapbookPerson(state);
  const self = current && state.people.find(p => p.id === mapping?.selfPersonId);
  const ta = current && state.people.find(p => p.id === current);
  const valid = Boolean(self && ta);
  // A different person's folio also opens these account settings. Never
  // offer a shortcut from that folio into the current pair's record list.
  const recordPerson = ta && (!back?.originPerson || back.originPerson === ta.id) ? ta : null;
  const scope = JSON.stringify([mapping?.id, mapping?.version, mapping?.selfPersonId, current, state.selfBinding?.version]);
  const [anchor, setAnchor] = useState(currentAnchor);
  const [adding, setAdding] = useState(anchor === "new-person-name" || !state.people.length);
  const [editing, setEditing] = useState(anchor === "people-mapping-title" || !valid);
  const [reviewPoint] = useState(() => {
    const mark = typeof history === "undefined" ? undefined : history.state?.peopleReview;
    return mark?.scope === scope && mark.generation === sessionGeneration() ? mark : null;
  });
  const [review, setReview] = useState(anchor === "sync-title" || !!reviewPoint);
  const retentionPress = useRef<{version:number; touch:boolean} | null | undefined>(undefined);
  const previousTouchVersion = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!reviewPoint) return;
    const row = Array.from(document.querySelectorAll<HTMLElement>("[data-review-row]"))
      .find(item => item.dataset.reviewRow === reviewPoint.id);
    const action = row?.querySelector("a") ?? row ?? document.getElementById("sync-title");
    if (!action) return;
    action.focus({preventScroll:true});
    window.scrollBy({top:action.getBoundingClientRect().top - reviewPoint.top, behavior:"instant"});
  }, [reviewPoint]);
  const [draft, setDraft] = useState(() => selection(state));
  const [name, setName] = useState("");
  const [pending, setPending] = useState<Operation>();
  const [feedback, setFeedback] = useState<{ area: Operation; error?: boolean; text: string }>();
  const [slow, setSlow] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const continueAdd = useRef<HTMLButtonElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const fromMapping = useRef(false);
  const afterAdd = useRef<"mapping" | "header" | null>(null);
  const toggle = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const sync = useRef<HTMLButtonElement>(null);
  const intentKey = useRef<string | undefined>(undefined);
  const focusNew = useRef(false);
  const composing = useRef(false);
  const pressed = useRef(false);
  const deferred = useRef<(() => void) | null>(null);
  const sending = useRef(false);
  const alive = useRef(false);
  const previousScope = useRef(scope);
  const previousSetting = useRef(setting.version);
  const busy = !!pending || mutationState.status === "saving";
  const mappingEntry = anchor === "people-mapping-title";
  const home = mappingEntry && !back?.paired;
  const clash = draft.self && draft.self === draft.ta;
  const selectable = (id: string) => state.people.some(p => p.id === id && p.explicitlyConfirmed && p.status === "confirmed");

  useLayoutEffect(() => {
    if (previousSetting.current !== setting.version) {
      previousSetting.current = setting.version;
      setFeedback(previous => previous?.area === "retention" ? undefined : previous);
    }
    if (previousScope.current !== scope) {
      previousScope.current = scope;
      setReview(false);
      setFeedback(undefined);
      setDraft(selection(state));
    }
  }, [state, scope, setting.version]);

  useLayoutEffect(() => {
    alive.current = true;
    let reflow = 0;
    const release = () => {
      pressed.current = false;
      // Pointerup precedes click. Finish any pending reflow after dispatch.
      if (deferred.current) reflow = requestAnimationFrame(() => {
        if (!alive.current || pressed.current) return;
        deferred.current?.();
        deferred.current = null;
      });
    };
    const reveal = () => {
      const target = currentAnchor();
      setAnchor(target);
      if (target === "new-person-name") setAdding(true);
      if (target === "people-mapping-title") setEditing(true);
      if (target === "sync-title") setReview(true);
      if (!["people-mapping-title", "new-person-name", "retention-title", "sync-title", "purge-title", "trust-controls"].includes(target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const node = document.getElementById(target);
        node?.focus({ preventScroll: true });
        if (target === "retention-title") node?.closest(".ps-retention")?.scrollIntoView({ block: "center", behavior: "instant" });
        else node?.scrollIntoView({ block: "nearest", behavior: "instant" });
      });
    };
    let frame = 0;
    if (!reviewPoint) reveal();
    window.addEventListener("hashchange", reveal);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      alive.current = false;
      cancelAnimationFrame(reflow);
      deferred.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", reveal);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
    };
  }, []);

  useLayoutEffect(() => {
    if (adding && focusNew.current) {
      focusNew.current = false;
      focusInput();
    }
    if (adding || busy || !afterAdd.current) return;
    const destination = afterAdd.current;
    afterAdd.current = null;
    if (document.activeElement !== document.body && !document.activeElement?.closest(".ps-add")) return;
    const target = destination === "mapping" && editing
      ? continueAdd.current ?? Array.from(fields.current?.querySelectorAll("select") ?? []).find(field => !field.value) ?? toggle.current
      : add.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [adding, busy, editing]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setSlow(true), 200);
    return () => window.clearTimeout(timer);
  }, [pending]);

  function focusInput() {
    input.current?.focus({ preventScroll: true });
    input.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  function openAdd(inMapping: boolean) {
    fromMapping.current = inMapping;
    if (adding) { focusInput(); return; }
    dismiss("create_person");
    focusNew.current = true;
    setAdding(true);
  }
  function closeAdd(created = false) {
    afterAdd.current = fromMapping.current || (created && !valid) ? "mapping" : "header";
    fromMapping.current = false;
    setAdding(false);
    setName("");
    intentKey.current = undefined;
    composing.current = false;
  }
  function closeMapping() {
    setEditing(false);
    if (document.activeElement === document.body || document.activeElement?.closest(".ps-relationship")) toggle.current?.focus({ preventScroll: true });
  }
  function dismiss(area: Operation) {
    setFeedback(previous => previous?.area === area ? undefined : previous);
  }

  async function run(area: Operation, action: () => Promise<void>, success?: string, finish?: () => void) {
    if (sending.current || busy) return;
    sending.current = true;
    setPending(area);
    setFeedback(undefined);
    setSlow(false);
    const present = (apply: () => void) => {
      if (!alive.current) return;
      if (pressed.current) deferred.current = apply;
      else apply();
    };
    try {
      await action();
      present(() => {
        if (success) setFeedback({ area, text: success });
        finish?.();
      });
    } catch (error) {
      present(() => setFeedback({ area, error: true,
        text: error instanceof Error ? error.message : "这次操作没有完成，请稍后再试。" }));
    } finally {
      sending.current = false;
      if (alive.current) { setPending(undefined); setSlow(false); }
    }
  }

  const message = (area: Operation) => {
    if (feedback?.area !== area) return null;
    return <p className="ps-message" role={feedback.error ? "alert" : "status"}>{feedback.text}</p>;
  };
  const options = state.people.map(person => <option key={person.id} value={person.id}>{identity(person).label}</option>);
  const type = RELATIONSHIP_TYPES.find(option => option.value === mapping?.relationshipType)?.label;
  const retentionCopy = "适用于整个账号。每次仍需选择长期保留，并确认人物和内容归属。关闭后，已提交的整理会继续，已有资料仍会保留。重新开启不会补收过去未选择的内容。";

  return <div data-people-body="" onPointerDownCapture={() => { pressed.current = true; }}>
    <Link className="ps-back" href={home ? hrefFor("/date-companion/a") : back?.href ?? hrefFor("/date-companion/a/people?section=directory")}
      onClick={home ? undefined : back?.follow}>
      <svg viewBox="0 0 24 18" aria-hidden="true"><path d="M22 9H2l5-5M2 9l5 5" /></svg>
      {home ? "返回首页" : back?.label ?? "全部人物"}
    </Link>
    <header className="ps-heading">
      <h1>人物与数据设置</h1>
      <button ref={add} type="button" aria-expanded={adding} aria-controls="new-person-panel"
        disabled={pending === "create_person"} onClick={() => {
          if (adding) { closeAdd(); dismiss("create_person"); }
          else openAdd(false);
        }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18M12 3v18" /></svg>新增人物
      </button>
    </header>
    <div className="ps-fold" id="new-person-panel" inert={!adding} data-open={adding}>
      <div><form className="ps-add" onSubmit={e => {
        e.preventDefault();
        if (!adding || composing.current || !name.normalize("NFKC").trim()) return;
        // Reuse the candidate when confirmation succeeded but its response was lost.
        intentKey.current ??= globalThis.crypto?.randomUUID?.() ?? "person-" + Date.now() + "-" + Math.random().toString(36).slice(2);
        void run("create_person", () => onCreatePerson(name, intentKey.current), "人物已新增并确认。", () => closeAdd(true));
      }} onKeyDown={e => {
        if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
        if (e.key === "Escape" && pending !== "create_person") { closeAdd(); dismiss("create_person"); }
      }}>
        <input ref={input} autoComplete="off" id="new-person-name" maxLength={500} name="new-person-display-name"
          aria-label="新增人物" disabled={pending === "create_person"} value={name} placeholder="输入你能认出的称呼"
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onChange={event => { intentKey.current = undefined; setName(event.currentTarget.value); }} />
        <button type="button" disabled={pending === "create_person"} onClick={() => { closeAdd(); dismiss("create_person"); }}>取消</button>
        <button type="submit" disabled={!adding || busy || !name.normalize("NFKC").trim()}>
          {slow && pending === "create_person" ? "正在确认…" : "新增并确认"}
        </button>
      </form></div>
    </div>
    {message("create_person")}

    <details className="ps-relationship" open={editing} onKeyDown={event => {
      if (event.key === "Escape" && editing && !busy) { closeMapping(); dismiss("mapping"); }
    }}>
      <summary ref={toggle} role="button" aria-expanded={editing} aria-controls="mapping-form"
        aria-describedby={editing ? undefined : "people-summary"} aria-label={editing ? "取消修改" : valid ? "修改" : "核对我和 Ta"} onClick={event => {
          event.preventDefault();
          if (pending === "mapping") return;
          dismiss("mapping");
          if (editing) closeMapping();
          else { setDraft(selection(state)); setEditing(true); }
        }}>
        <div>
          <h2 id="people-mapping-title" tabIndex={-1}>{mappingEntry || !valid ? "确认当前这段关系" : "当前关系"}</h2>
          <p id="people-summary" aria-hidden={editing}>{self && ta ? <><PersonName {...identity(self)} /> 与 <PersonName {...identity(ta)} /><span className="ps-type"> · {type}</span></> : "请先核对双方身份。"}</p>
        </div>
        <span>{editing ? "取消" : valid ? "修改" : "核对我和 Ta"}</span>
      </summary>
      <div id="mapping-form" inert={!editing}>
        {state.people.length < 2 && <div className="ps-next">
          <p id="next-person-note">{state.people.length ? "还需新增另一位。" : "请分别新增自己和 Ta。"}两位都建好后，再选择谁是“我”、谁是“Ta”。</p>
          <button ref={continueAdd} type="button" aria-controls="new-person-panel" aria-describedby="next-person-note"
            disabled={busy} onClick={() => openAdd(true)}>{state.people.length ? "继续新增人物" : "填写人物称呼"}</button>
        </div>}
        <div className="ps-fields" ref={fields}>
          <label>我<select disabled={busy} value={selectable(draft.self) ? draft.self : ""}
            onChange={e => setDraft({ ...draft, self: e.target.value })}><option value="">请选择</option>{options}</select></label>
          <label>Ta<select disabled={busy} value={selectable(draft.ta) ? draft.ta : ""}
            onChange={e => setDraft({ ...draft, ta: e.target.value })}><option value="">请选择</option>{options}</select></label>
          <label>关系<select aria-label="由你选择的关系" disabled={busy} value={draft.type}
            onChange={e => setDraft({ ...draft, type: e.target.value as typeof draft.type })}>
            <option value="">请选择</option>
            {RELATIONSHIP_TYPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select></label>
        </div>
        {clash && <p role="alert">“我”和“Ta”不能是同一个人物，请重新选择。</p>}
        <div className="ps-save">
          <p>{draft.self && draft.self !== state.selfBinding?.personId
            ? "修改“我”会更新账号的本人绑定。确认关系不会自动创建长期记忆。"
            : "只影响当前关系，不会自动创建新的长期记忆。"}</p>
          <button type="button" disabled={!editing || !active || busy || !selectable(draft.self) || !selectable(draft.ta) || !draft.type || !!clash}
            onClick={() => draft.type && void run("mapping", () => onSaveMapping({
              selfPersonId: draft.self, companionPersonId: draft.ta, relationshipType: draft.type as DateCompanionRelationshipType
            }), "已确认当前人物。", closeMapping)}>
            {slow && pending === "mapping" ? "正在保存…" : "确认当前人物"}
          </button>
        </div>
      </div>
    </details>
    {message("mapping")}

    <section className="ps-retention" aria-labelledby="retention-title">
      <div>
        <h2 id="retention-title" aria-label="允许未来使用已确认内容" tabIndex={-1}><span>允许未来使用</span><span>已确认内容</span></h2>
        <p id="retention-note">{retentionCopy}</p>
      </div>
      <div className="ps-control">
        <button type="button" role="switch" aria-labelledby="retention-title" aria-describedby="retention-note"
          aria-checked={setting.enabled}
          onPointerDown={e => { retentionPress.current = busy ? null : {version:setting.version, touch:e.pointerType==="touch"}; }}
          onPointerCancel={() => { retentionPress.current = undefined; }}
          onKeyDown={e => { if (e.repeat && e.key === "Enter") e.preventDefault(); }} aria-disabled={busy}
          onClick={e => {
            const press = retentionPress.current;
            retentionPress.current = undefined;
            if (busy || (e.detail && press !== undefined && press?.version !== setting.version)) return;
            // Chrome can group two independent taps into one click count even
            // after a verified reply. Require a new contact on the new version.
            const freshTouch = press?.touch && previousTouchVersion.current !== undefined &&
              previousTouchVersion.current !== setting.version;
            if (e.detail > 1 && !freshTouch) return;
            previousTouchVersion.current = press?.touch ? setting.version : undefined;
            void run("retention", () => onSetRetention(!setting.enabled));
          }}><span /></button>
        {slow && pending === "retention" && <small role="status">正在保存…</small>}
      </div>
    </section>
    {message("retention")}

    <section className="ps-records" aria-labelledby="record-scope">
      <h2 id="record-scope">{ta ? <>与<PersonName {...identity(ta)} />的相处记录</> : "相处记录"}</h2>
      <button ref={sync} id="sync-title" type="button" className="ps-row" aria-controls="sync-records" aria-expanded={review}
        disabled={!valid} onClick={() => setReview(!review)}>
        查看整理情况<Chevron />
      </button>
      {valid && <div id="sync-records" data-open={review} inert={!review} className="ps-fold" onKeyDown={e => {
        if (e.key === "Escape") { setReview(false); sync.current?.focus(); }
      }}><div>
        <div className="ps-refresh">
          <h3>已确认内容的整理情况</h3>
          <button disabled={busy} type="button" onClick={() => void run("refresh", onRefresh, "已刷新。")}>
            {slow && pending === "refresh" ? "正在读取…" : "刷新"}
          </button>
        </div>
        {message("refresh")}{message("sync")}
        {!state.review.interactions.length ? <p>还没有需要整理的已确认记录。</p> :
          <ul>{state.review.interactions.map(item => {
            const title = titleForRecord?.(item.interactionId);
            const date = formatDate(item.recordingDate);
            const label = title ? title + " · " + date : date;
            return <li key={item.interactionId} data-review-row={item.interactionId} tabIndex={-1}>
              <div><h3>{title || date}</h3><p>{title && <><time dateTime={item.recordingDate}>{date}</time> · </>}{STATUS_COPY[item.status]}</p></div>
              {item.status === "retryable_failed" ?
                <button aria-label={"重新整理 · " + label} disabled={busy} onClick={() => void run("sync", () => onRetry(item.interactionId))} type="button">
                  {slow && mutationState.status === "saving" && mutationState.targetId === item.interactionId ? "正在重试…" : "重新整理"}
                </button> :
                item.status === "needs_review" && <Link aria-label={"去重新确认 · " + label}
                  onClick={e => {
                    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
                    history.replaceState({ ...history.state, peopleReview: { scope, id:item.interactionId,
                      generation:sessionGeneration(), top:e.currentTarget.getBoundingClientRect().top } }, "");
                  }}
                  href={hrefFor("/date-companion/a/recap?interaction=" + encodeURIComponent(item.interactionId))}>去重新确认</Link>}
            </li>;
          })}</ul>}
        <button type="button" className="ps-collapse" onClick={() => {
          sync.current?.focus();
          setReview(false);
        }}>收起整理情况</button>
      </div></div>}
      {recordPerson && <div className="ps-single">
        <Link href={bookPersonHref(recordPerson.id, "records")} prefetch={false} aria-describedby="record-scope single-note">管理单场记录 <Chevron /></Link>
        <p id="single-note">移除一场会删除这次复盘和本机稿。仍保留的录音和文字稿也会一并删除。</p>
      </div>}
      <CompanionWithdrawal key={scope + ":" + peerWithdrawalRevision} busy={busy} enabled={valid} person={ta ? identity(ta).label : ""}
        read={onPreviewWithdrawal} submit={onPurge} />
    </section>
  </div>;
}
