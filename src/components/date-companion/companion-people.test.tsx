import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DateCompanionMemoryBridgeState } from "@/lib/domain/date-companion";

import { CompanionPeople } from "./companion-people";
import { DateCompanionApiError } from "@/lib/client/date-companion-api";

const now = "2026-08-11T10:00:00.000Z";
const person = (id: string, displayName: string, updatedAt = now) => ({
  id,
  displayName,
  status: "confirmed" as const,
  version: 1,
  explicitlyConfirmed: true as const,
  confirmedAt: now,
  createdAt: now,
  updatedAt
});
const setting = { enabled: true, version: 0, createdAt: now, updatedAt: now, enabledAt: null, disabledAt: null };

function readyState(withMapping = true): Extract<DateCompanionMemoryBridgeState, { status: "ready" }> {
  const mapping = withMapping ? {
    id: "mapping_1",
    selfPersonId: "person_self",
    companionPersonId: "person_companion",
    relationshipType: "friend" as const,
    status: "confirmed" as const,
    version: 2,
    confirmedAt: now,
    createdAt: now,
    updatedAt: now
  } : null;
  return {
    status: "ready",
    people: [
      person("person_self", "我"),
      person("person_companion", "林澄", "2026-08-12T10:00:00.000Z"),
      person("person_other", "周岚")
    ],
    selfBinding: withMapping ? {
      personId: "person_self",
      status: "active",
      version: 1,
      setAt: now,
      clearedAt: null,
      updatedAt: now
    } : null,
    setting,
    mapping,
    review: {
      retention: setting,
      mapping,
      interactions: [{
        interactionId: "interaction_1",
        sourceUploadId: "upload_1",
        recordingDate: "2026-08-10",
        sourceState: "server_cleaned",
        status: "retryable_failed",
        attemptCount: 1,
        selectionCount: 2,
        unknownCount: 1,
        updatedAt: now
      }]
    },
    retainedSubjects: {},
    memoryRetainedSourceKeys: [],
    relationshipPersonSources: [],
    personQaSources: []
  };
}

function renderPeople(state: DateCompanionMemoryBridgeState = readyState()) {
  const actions = {
    onCreatePerson: vi.fn(async (_name: string, _intent?: string) => undefined),
    onSaveMapping: vi.fn(async () => undefined),
    onSetRetention: vi.fn(async () => undefined),
    onPreviewWithdrawal: vi.fn(async (_signal: AbortSignal) => ({preview: {version: "scope-v1", totalCount: 2, retainedCount: 1, processingCount: 1}})),
    onPurge: vi.fn(async (_version: string) => ({ purgeId: "w1", usageStopped: true as const, status: "completed", totalCount: 2, retainedCount: 1, processingCount: 1, completedCount: 2, failedCount: 0, retryable: false, updatedAt: "2026-11-24T12:00:00Z" })),
    onRetry: vi.fn(async () => undefined),
    onRefresh: vi.fn(async () => undefined)
  };
  render(<CompanionPeople mutationState={{ status: "idle" }} state={state} {...actions} />);
  return actions;
}

describe("CompanionPeople", () => {
  it("describes the account setting once and opens single records only for the verified pair", () => {
    const actions = renderPeople();
    const control = screen.getByRole("switch");
    const copy = screen.getByText(/适用于整个账号/);
    expect(copy).toBeVisible();
    expect(copy).toHaveTextContent(/每次.*确认人物和内容归属.*已提交.*继续.*仍会保留.*不会补收/);
    expect(control).toHaveAccessibleDescription(copy.textContent!);
    expect(screen.getByRole("link", { name: "管理单场记录" }))
      .toHaveAttribute("href", "/date-companion/a/people/person_companion?section=records");
    expect(actions.onSetRetention).not.toHaveBeenCalled();
    expect(actions.onPurge).not.toHaveBeenCalled();
  });

  it("offers an in-form way to add the other person and returns to it on cancel without choosing roles", () => {
    const state = readyState(false);
    state.people = [person("first", "林澄")];
    const actions = renderPeople(state);
    expect(screen.queryByRole("link", { name: "管理单场记录" })).toBeNull();
    const next = screen.getByRole("button", { name: "继续新增人物" });
    fireEvent.click(next);
    const field = screen.getByLabelText("新增人物");
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(next).toHaveFocus();
    expect(screen.getByLabelText("我")).toHaveValue("");
    expect(screen.getByLabelText("Ta")).toHaveValue("");
    expect(actions.onCreatePerson).not.toHaveBeenCalled();
    expect(actions.onSaveMapping).not.toHaveBeenCalled();
  });

  it("does not take another person's settings visit into the current record list", () => {
    const state = readyState();
    const actions = {
      onCreatePerson: vi.fn(), onSaveMapping: vi.fn(), onSetRetention: vi.fn(), onPreviewWithdrawal: vi.fn(),
      onPurge: vi.fn(), onRetry: vi.fn(), onRefresh: vi.fn()
    };
    const back = { paired: true, originPerson: "person_other", href: "/other", label: "返回人物", follow: vi.fn() };
    const view = render(<CompanionPeople {...actions} state={state} mutationState={{status:"idle"}} back={back} />);
    expect(screen.queryByRole("link", { name: "管理单场记录" })).toBeNull();
    view.rerender(<CompanionPeople {...actions} state={state} mutationState={{status:"idle"}} back={{...back, originPerson: "person_companion"}} />);
    expect(screen.getByRole("link", { name: "管理单场记录" })).toHaveAccessibleDescription(
      "与 林澄 的相处记录 移除一场会删除这次复盘和本机稿。仍保留的录音和文字稿也会一并删除。"
    );
    view.rerender(<CompanionPeople {...actions} state={state} mutationState={{status:"idle"}} active={false} />);
    expect(screen.queryByRole("link", { name: "管理单场记录" })).toBeNull();
  });

  it("does not submit a second press begun during a save, even after the reply arrives", async () => {
    const actions = renderPeople();
    let resolve!: () => void;
    actions.onSetRetention.mockImplementationOnce(() => new Promise<undefined>(done => { resolve = () => done(undefined); }));
    const control = screen.getByRole("switch");
    fireEvent.click(control);
    fireEvent.pointerDown(control);
    resolve();
    await waitFor(() => expect(control).toHaveAttribute("aria-disabled", "false"));
    fireEvent.pointerUp(control);
    fireEvent.click(control, {detail:1});
    expect(actions.onSetRetention).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(control);
    fireEvent.pointerUp(control);
    fireEvent.click(control, {detail:1});
    await waitFor(() => expect(actions.onSetRetention).toHaveBeenCalledTimes(2));
  });

  it("accepts a second physical touch on a newly verified version even when clicks are grouped", async () => {
    const state = readyState();
    const actions = renderPeople();
    const control = screen.getByRole("switch");
    const press = () => fireEvent(control, Object.assign(new Event("pointerdown", {bubbles:true}),{pointerType:"touch"}));
    press();
    fireEvent.click(control, {detail:1});
    await waitFor(() => expect(control).toHaveAttribute("aria-disabled","false"));
    press();
    fireEvent.click(control, {detail:2});
    expect(actions.onSetRetention).toHaveBeenCalledTimes(1);
    const view = render(<CompanionPeople mutationState={{ status:"idle" }} state={state} {...actions} />);
    const next = within(view.container).getByRole("switch");
    fireEvent(next,Object.assign(new Event("pointerdown",{bubbles:true}),{pointerType:"touch"}));
    fireEvent.click(next,{detail:1});
    await waitFor(() => expect(next).toHaveAttribute("aria-disabled","false"));
    view.rerender(<CompanionPeople mutationState={{status:"idle"}} state={{...state,setting:{...setting,enabled:false,version:1}}} {...actions}/>);
    fireEvent(next,Object.assign(new Event("pointerdown",{bubbles:true}),{pointerType:"touch"}));
    fireEvent.click(next,{detail:2});
    await waitFor(() => expect(actions.onSetRetention).toHaveBeenLastCalledWith(true));
  });

  it("does not carry a held confirmation across replacement of a withdrawal preview", async () => {
    const actions = renderPeople();
    let reject!: (error:Error) => void;
    actions.onPurge.mockImplementationOnce(() => new Promise((_,fail) => { reject = fail; }));
    fireEvent.click(screen.getByRole("button", {name:"查看撤回影响"}));
    const confirm = await screen.findByRole("button", {name:"确认撤回长期资料"});
    fireEvent.click(confirm);
    fireEvent.pointerDown(confirm);
    reject(new DateCompanionApiError({status:409,code:"withdrawal_preview_stale",
      details:{preview:{version:"revised",totalCount:3,retainedCount:2,processingCount:1}}}));
    await screen.findByText(/范围已变化/);
    fireEvent.pointerUp(confirm);
    fireEvent.click(confirm,{detail:1});
    expect(actions.onPurge).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm);
    await waitFor(() => expect(actions.onPurge).toHaveBeenLastCalledWith("revised"));
  });

  afterEach(() => { window.history.replaceState(null,"",window.location.pathname); });
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it("opens and focuses the actual mapping form when reached from the home review link", async () => {
    window.history.replaceState(null,"","/date-companion/a/people?from=book-home#people-mapping-title");
    renderPeople(readyState(false));
    const heading=screen.getByRole("heading",{name:"确认当前这段关系"});
    await waitFor(()=>expect(heading).toHaveFocus());
    expect(heading.closest("details")).toHaveAttribute("open");
    expect(screen.getByLabelText("我")).toBeVisible();
    expect(screen.getByLabelText("Ta")).toBeVisible();
    expect(screen.getByRole("link",{name:"返回首页"})).toBeVisible();
  });

  it("keeps relationship metadata user-selected and rejects self as Ta", async () => {
    const state = readyState(false);
    state.people = [person("person_self", "林澄"), person("person_companion", "林澄")];
    const actions = renderPeople(state);

    const relationship = screen.getByLabelText("由你选择的关系") as HTMLSelectElement;
    expect(relationship.value).toBe("");
    expect(within(screen.getByLabelText("我")).getAllByText(/同名人物/u)).toHaveLength(2);
    expect(within(screen.getByLabelText("Ta")).getAllByText(/同名人物/u)).toHaveLength(2);

    fireEvent.change(screen.getByLabelText("我"), { target: { value: "person_self" } });
    fireEvent.change(screen.getByLabelText("Ta"), { target: { value: "person_self" } });
    expect(screen.getByText("“我”和“Ta”不能是同一个人物，请重新选择。")).toBeVisible();
    expect(screen.getByRole("button", { name: "确认当前人物" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Ta"), { target: { value: "person_companion" } });
    fireEvent.change(relationship, { target: { value: "friend" } });
    fireEvent.click(screen.getByRole("button", { name: "确认当前人物" }));
    await waitFor(() => expect(actions.onSaveMapping).toHaveBeenCalledWith({
      selfPersonId: "person_self",
      companionPersonId: "person_companion",
      relationshipType: "friend"
    }));
  });

  it("keeps retention and destructive purge separate with an explicit dialog", async () => {
    const actions = renderPeople();

    const control = screen.getByRole("switch", { name: "允许未来使用已确认内容", checked: true });
    expect(control).toHaveAccessibleDescription(/适用于整个账号.*已有资料仍会保留/);
    fireEvent.click(control);
    await waitFor(() => expect(actions.onSetRetention).toHaveBeenCalledWith(false));
    expect(actions.onPurge).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "查看撤回影响" }));
    const dialog = screen.getByRole("dialog", { name: "撤回这段关系的长期资料？" });
    expect(await within(dialog).findByText(/共 2 场 · 已纳入 1 场 · 仅在处理 1 场/u)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(actions.onPurge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "查看撤回影响" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认撤回长期资料" }));
    await waitFor(() => expect(actions.onPurge).toHaveBeenCalledWith("scope-v1"));
  });

  it("asks for a new confirmation after a scope change and retries only the stopped generation", async () => {
    const actions = renderPeople();
    actions.onPurge.mockRejectedValueOnce(new DateCompanionApiError({status: 409, code: "withdrawal_preview_stale",
      details: {preview: {version:"scope-v2", totalCount:3, retainedCount:2, processingCount:1}}}));
    actions.onPurge.mockResolvedValueOnce({purgeId:"w2", usageStopped:true, status:"partial_failed", totalCount:3,
      retainedCount:2, processingCount:1, completedCount:2, failedCount:1, retryable:true, updatedAt:now});
    fireEvent.click(screen.getByRole("button", {name:"查看撤回影响"}));
    fireEvent.click(await screen.findByRole("button", {name:"确认撤回长期资料"}));
    expect(await screen.findByText(/共 3 场 · 已纳入 2 场/)).toBeVisible();
    expect(actions.onPurge.mock.calls).toEqual([["scope-v1"]]);
    fireEvent.click(screen.getByRole("button", {name:"确认撤回长期资料"}));
    expect(await screen.findByText(/3 场资料已停止长期使用。已清理 2 场/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", {name:"重试上次清理"}));
    await waitFor(() => expect(actions.onPurge.mock.calls).toEqual([["scope-v1"], ["scope-v2"], ["scope-v2"]]));
  });

  it("keeps retryable processing in the trust area and invokes only its explicit retry", async () => {
    const actions = renderPeople();
    fireEvent.click(screen.getByRole("button", { name: "查看整理情况" }));
    expect(screen.getByText("整理未完成，可重试")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /重新整理 · .*年/ }));
    await waitFor(() => expect(actions.onRetry).toHaveBeenCalledWith("interaction_1"));
  });

  it("renders loading, error, and empty states without promising automatic creation", () => {
    const props = {
      mutationState: { status: "idle" as const },
      onCreatePerson: async () => undefined,
      onPreviewWithdrawal: async () => ({preview: {version: "scope-v1", totalCount: 2, retainedCount: 1, processingCount: 1}}),
      onPurge: async () => ({ purgeId: "w1", usageStopped: true as const, status: "completed", totalCount: 2, retainedCount: 1, processingCount: 1, completedCount: 2, failedCount: 0, retryable: false, updatedAt: "2026-11-24T12:00:00Z" }),
      onRefresh: async () => undefined,
      onRetry: async () => undefined,
      onSaveMapping: async () => undefined,
      onSetRetention: async () => undefined
    };
    const { rerender } = render(<CompanionPeople {...props} state={{ status: "loading" }} />);
    expect(screen.getByRole("heading", { name: "正在找回人物" })).toBeVisible();

    rerender(<CompanionPeople {...props} state={{ status: "error", message: "暂时无法读取" }} />);
    expect(screen.getByRole("heading", { name: "人物暂时没有读取成功" })).toBeVisible();

    const empty = readyState(false);
    empty.people = [];
    rerender(<CompanionPeople {...props} state={empty} />);
    expect(screen.getByRole("heading", { name: "确认当前这段关系" })).toBeVisible();
    expect(screen.getByLabelText("我")).toHaveValue("");
    expect(screen.getByRole("button", { name: "新增并确认" })).toBeDisabled();
  });

  it("preserves a draft choice across adding and cancelling, and clears it on explicit discard", () => {
    const actions = renderPeople();
    const edit = screen.getByRole("button", { name: "修改" });
    fireEvent.click(edit);
    fireEvent.change(screen.getByLabelText("Ta"), { target: { value: "person_other" } });
    const add = screen.getByRole("button", { name: "新增人物" });
    fireEvent.click(add);
    const name = screen.getByLabelText("新增人物");
    fireEvent.change(name, { target: { value: "  临时称呼" } });
    fireEvent.compositionStart(name);
    fireEvent.submit(name.closest("form")!);
    fireEvent.compositionEnd(name);
    fireEvent.click(add);
    expect(name).toHaveValue("");
    expect(screen.getByLabelText("Ta")).toHaveValue("person_other");
    fireEvent.click(edit);
    fireEvent.click(edit);
    expect(screen.getByLabelText("Ta")).toHaveValue("person_companion");
    expect(actions.onCreatePerson).not.toHaveBeenCalled();
    expect(actions.onSaveMapping).not.toHaveBeenCalled();
  });

  it("does not expose a previous relation after the active self binding changes", async () => {
    const state = readyState();
    const actions = renderPeople({ ...state, selfBinding: null });
    expect(screen.getByRole("switch")).toBeEnabled();
    expect(screen.getByRole("button", { name: "查看撤回影响" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看整理情况" })).toBeDisabled();
    expect(screen.queryByText("与林澄的相处记录")).toBeNull();
    expect(actions.onPreviewWithdrawal).not.toHaveBeenCalled();
  });

  it("keeps the trusted setting in flight, rejecting a second activation and the trailing double click", async () => {
    const actions = renderPeople();
    let resolve!: () => void;
    actions.onSetRetention.mockImplementationOnce(() => new Promise<undefined>(done => { resolve = () => done(undefined); }));
    const control = screen.getByRole("switch");
    fireEvent.click(control);
    fireEvent.click(control);
    expect(control).toBeChecked();
    expect(control).toHaveAttribute("aria-disabled", "true");
    resolve();
    await waitFor(() => expect(control).toHaveAttribute("aria-disabled", "false"));
    fireEvent.click(control, { detail: 2 });
    expect(actions.onSetRetention.mock.calls).toEqual([[false]]);
  });

  it("keeps the creation intent across an uncertain receipt but not a new submission", async () => {
    const actions = renderPeople();
    actions.onCreatePerson.mockRejectedValueOnce(new Error("回执中断"));
    const add = screen.getByRole("button", { name: "新增人物" });
    const enter = () => {
      fireEvent.click(add);
      fireEvent.change(screen.getByLabelText("新增人物"), { target: { value: "同名" } });
    };
    const submit = () => fireEvent.click(screen.getByRole("button", { name: "新增并确认" }));
    enter();
    submit();
    await screen.findByText("回执中断");
    submit();
    await waitFor(() => expect(add).toHaveAttribute("aria-expanded", "false"));
    enter();
    submit();
    await waitFor(() => expect(add).toHaveAttribute("aria-expanded", "false"));
    const keys = actions.onCreatePerson.mock.calls.map(([, key]) => key);
    expect(keys).toHaveLength(3);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("does not roll a repeated click into withdrawal and can interrupt a disclosure without writes", async () => {
    const actions = renderPeople();
    const sync = screen.getByRole("button", { name: "查看整理情况" });
    for (let i = 0; i < 6; i++) fireEvent.click(sync);
    expect(sync).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById("sync-records")).toHaveAttribute("inert");
    fireEvent.click(screen.getByRole("button", { name: "查看撤回影响" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认撤回长期资料" }), { detail: 2 });
    expect(actions.onPurge).not.toHaveBeenCalled();
    expect(actions.onRetry).not.toHaveBeenCalled();
  });

  it("cancels the preview and rejects the late read without revealing confirmation", async () => {
    const actions = renderPeople();
    const original = await actions.onPreviewWithdrawal(new AbortController().signal);
    let release!: () => void;
    actions.onPreviewWithdrawal.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(original); }));
    fireEvent.click(screen.getByRole("button", { name: "查看撤回影响" }));
    expect(screen.queryByText("确认撤回长期资料")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(actions.onPreviewWithdrawal.mock.calls.at(-1)![0].aborted).toBe(true);
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(actions.onPurge).not.toHaveBeenCalled();
  });
});
