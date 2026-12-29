import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreparationView } from "@/lib/domain/date-companion-preparation";
import type { PreviewStorage } from "@/components/date-companion/prepare-notebook/model";
import { createFormalNotebookAdapter, type FormalNotebookAdapter, FORMAL_NOTEBOOK_DRAFT_NAMESPACE } from "./date-companion-notebook";
import { PreparationRequestError, preparationRequest } from "./date-companion-preparation-api";
import { keepPreparationSourceReturnFor, preparationSourceReturn, rememberPreparationSourceReturn } from "./preparation-source-return";

const adapters: FormalNotebookAdapter[] = [];
afterEach(() => { adapters.splice(0).forEach(a => a.dispose()); vi.restoreAllMocks(); });
function memoryStorage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } } satisfies PreviewStorage & { values: Map<string, string> };
}
function view(id = "discussion-a", patch: Partial<PreparationView> = {}): PreparationView {
  return { id, relationshipId: "relationship-a", currentMeetingId: id, version: 2, title: "周末准备", status: "active", interactionIds: [], allowRetained: false,
    messages: [{ id: "message-a", role: "assistant", kind: "message", text: "可以先听听对方。", origin: "assistant", sources: [], createdAt: "2026-11-17" }],
    items: [{ id: "item-a", text: "先听听对方", status: "suggested", sources: [], createdAt: "2026-11-17", sourceMessageId: "message-a", meetingId: id }],
    events: [], updatedAt: "2026-11-17", createdAt: "2026-11-17", generationStatus: "idle", intent: "", date: null, constraints: [], ...patch };
}
function requestMock(handler: (path: string, init?: RequestInit) => Promise<unknown> | unknown) {
  return vi.fn(async <T,>(path = "", init?: RequestInit) => await handler(path, init) as T);
}
function make(request: (path?: string, init?: RequestInit) => Promise<unknown>, storage = memoryStorage(), extra: Partial<Parameters<typeof createFormalNotebookAdapter>[0]> = {}) {
  const adapter = createFormalNotebookAdapter({ accountId: "account-a", relationshipId: "relationship-a", relationshipName: "林子", relationshipStatus: "established", storage, request: request as typeof preparationRequest, ...extra });
  adapters.push(adapter); return adapter;
}
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject };
}

describe("formal notebook adapter", () => {
  it.each(["a", "b"])("preserves a newer evidence check on %s when an equal-version catalog returns late", async id => {
    const saved = view("a"), prior = view(id), fresh = view(id);
    const source = { id: "bound", interactionId: "record", recordingDate: "2026-12-13", quote: "old",
      origin: "direct_conversation" as const, valid: true, href: "/recap", fingerprint: "old" };
    prior.items[0].sources = [source];
    fresh.items[0].sources = [{ ...source, valid: false, quote: "", href: "" }];
    const directory = deferred<unknown>();
    const request = requestMock(path => path ? { view: fresh } : directory.promise);
    const adapter = make(request, memoryStorage(), { initialDiscussionId: saved.id, returningDiscussion: saved });
    const first = adapter.load();
    await adapter.openDiscussion(id);
    directory.resolve({ preparations: [prior, view("other")], availableSources: [] });
    await first;
    expect(adapter.getDiscussion(id)).toEqual(fresh);
    expect(adapter.getDiscussion("other")).not.toBeNull();
    expect(adapter.getSnapshot()).toMatchObject({ currentDiscussionId: id, loading: false, error: null });
    expect(adapter.getSnapshot().availableSources).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not assign a catalog failure to a newer successful detail read", async () => {
    const directory = deferred<unknown>();
    const adapter = make(requestMock(path => path ? { view: view("b") } : directory.promise));
    const first = adapter.load();
    await adapter.openDiscussion("b");
    directory.reject(new PreparationRequestError("offline", 503, "unavailable"));
    await first.catch(() => {});
    expect(adapter.getSnapshot()).toMatchObject({ currentDiscussionId: "b", loading: false, error: null });
  });

  it("keeps a new unsent discussion usable when the old source return fails", async () => {
    const saved = view("a"), directory = deferred<unknown>();
    const adapter = make(requestMock(() => directory.promise), memoryStorage(), {
      initialDiscussionId: saved.id, returningDiscussion: saved,
    });
    const old = adapter.load();
    adapter.setCurrentDiscussion(null);
    adapter.writeDraft(null, { input: "下周日见" });
    directory.reject(new PreparationRequestError("offline", 503, "unavailable"));
    await expect(old).rejects.toBeInstanceOf(PreparationRequestError);
    expect(adapter.getSnapshot()).toMatchObject({ currentDiscussionId: null, loading: false, error: null });
    expect(adapter.readDraft(null).input).toBe("下周日见");
  });

  it.each(["response", "receipt"])("preserves the next draft bound by a new discussion %s before an older catalog", async mode => {
    const saved = view("a"), created = view("b"), directory = deferred<unknown>(), first = deferred<unknown>();
    const storage = memoryStorage();
    const request = requestMock((path, init) => init?.method ? first.promise
      : path.startsWith("?") ? { found:true, id:created.id, view:created } : path ? { view:created } : directory.promise);
    const a = make(request, storage, { initialDiscussionId:saved.id, returningDiscussion:saved });
    const old = a.load();
    a.setCurrentDiscussion(null);
    a.writeDraft(null, {input:"第一句"});
    const sending = a.send({operationKey:"first",text:"第一句"}, a.readDraft(null));
    a.writeDraft(null, {input:"第二句",inputSelection:[1,2]});
    if (mode === "receipt") {
      first.reject(new PreparationRequestError("断线", null, "unknown", true));
      await expect(sending).rejects.toMatchObject({code:"unknown_result"});
      await a.reconcile("first");
    } else {
      first.resolve({view:created});
      await sending;
    }
    expect(a.readDraft(created.id).input).toBe("第二句");
    directory.resolve({preparations:[saved],availableSources:[]});
    await old;
    expect(a.getSnapshot()).toMatchObject({currentDiscussionId:created.id,loading:false,error:null});
    expect(a.readDraft(created.id).input).toBe("第二句");
    a.dispose();
    expect(make(request, storage).readDraft(created.id)).toMatchObject({input:"第二句",inputSelection:[1,2]});
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(1);
  });

  it("binding a first send cannot clear a peer's later new-discussion input", async () => {
    const storage = memoryStorage(), response = deferred<{view:PreparationView}>();
    const request = requestMock(() => response.promise);
    const left = make(request, storage), right = make(request, storage);
    left.writeDraft(null,{input:"准备出发"});
    const sent = left.send({operationKey:"first",text:"准备出发"},left.readDraft(null));
    right.writeDraft(null,{input:"另一页的句子",inputSelection:[0,2]});
    response.resolve({view:view("created")});
    await sent;
    const refreshed = make(request, storage);
    expect(refreshed.readDraft(null)).toMatchObject({input:"另一页的句子",inputSelection:[0,2]});
    expect(refreshed.readDraft("created").input).toBe("");
    expect(refreshed.hasPendingOperation(null)).toBe(false);
  });

  it.each(["before", "after"])("keeps another tab's draft written %s a first relationship is bound", async when => {
    const storage = memoryStorage(), response = deferred<{view:PreparationView}>();
    const request = requestMock(() => response.promise);
    const absent = { relationshipId:"", relationshipStatus:"none" as const };
    const left = make(request,storage,absent), right = make(request,storage,absent);
    left.writeDraft(null,{input:"准备出发"});
    const sent = left.send({operationKey:"first",text:"准备出发"},left.readDraft(null));
    const writePeer = () => {
      right.writeDraft(null,{input:"留给另一页",inputSelection:[1,3]});
      right.dispose();
    };
    if (when === "before") writePeer();
    response.resolve({view:view("created")});
    await sent;
    if (when === "after") writePeer();
    const reopened = make(request,storage);
    expect(reopened.readDraft(null)).toMatchObject({input:"留给另一页",inputSelection:[1,3]});
    expect(reopened.readDraft("created").input).toBe("");
    expect(reopened.hasPendingOperation(null)).toBe(false);
    expect(make(request,storage,{relationshipId:"another"}).readDraft(null).input).toBeUndefined();
    expect(make(request,storage,{accountId:"different"}).readDraft(null).input).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("hands off a missing first receipt before a slow catalog can lose a peer's later draft", async () => {
    const storage = memoryStorage(), saved = view("new"), catalog = deferred<unknown>();
    const request = requestMock((path, init) => {
      if (init?.method) throw new PreparationRequestError("丢回执", null, "unknown", true);
      return path ? { found: true, id: saved.id, deleted: false, view: saved } : catalog.promise;
    });
    const absent = {relationshipId:"",relationshipStatus:"none" as const};
    const left = make(request,storage,absent), right = make(request,storage,absent);
    left.writeDraft(null,{input:"首发"});
    await expect(left.send({operationKey:"first",text:"首发"},left.readDraft(null))).rejects.toMatchObject({code:"unknown_result"});
    left.dispose();
    const recovery = make(request,storage), loading = recovery.load();
    right.writeDraft(null,{input:"先留着的句子",inputSelection:[1,2]});
    right.dispose();
    catalog.resolve({preparations:[saved], availableSources:[]});
    await loading;
    recovery.dispose();
    const reader = make(request,storage);
    await reader.load();
    expect(reader.readDraft(null)).toMatchObject({input:"先留着的句子",inputSelection:[1,2]});
    expect(reader.readDraft(saved.id).input).toBe("");
    expect(reader.hasPendingOperation(null)).toBe(false);
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(1);
    expect(request.mock.calls.filter(([path])=>path === "?operationKey=first")).toHaveLength(1);
  });

  it("imports every uncertain first request without replaying or discarding a peer's message", async () => {
    const storage = memoryStorage(), saved = view("accepted");
    const request = requestMock((path,init) => {
      if (init?.method) throw new PreparationRequestError("断开",null,"unknown",true);
      if (!path) return {preparations:[saved],availableSources:[]};
      return path === "?operationKey=one" ? {found:true,id:saved.id,deleted:false,view:saved} : {found:false};
    });
    const absent = {relationshipId:"",relationshipStatus:"none" as const};
    const left = make(request,storage,absent), right = make(request,storage,absent);
    for (const [tab,operationKey,text] of [[left,"one","左页发出"],[right,"two","右页发出"]] as const) {
      tab.writeDraft(null,{input:text});
      await expect(tab.send({operationKey,text},tab.readDraft(null))).rejects.toMatchObject({code:"unknown_result"});
      tab.dispose();
    }
    const restored = make(request,storage);
    await restored.load();
    expect(restored.getSnapshot().operations.two).toMatchObject({status:"unknown",input:"右页发出",reconciled:true});
    expect(restored.hasPendingOperation(null)).toBe(true);
    expect(request.mock.calls.filter(([path])=>path?.startsWith("?operationKey=")).map(([path])=>path).sort())
      .toEqual(["?operationKey=one","?operationKey=two"]);
    restored.dispose();
    const again = make(request,storage);
    await again.load();
    expect(again.getSnapshot().operations.two).toMatchObject({status:"unknown",input:"右页发出"});
    expect(again.hasPendingOperation(saved.id)).toBe(false);
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(2);
  });

  it("does not route a new unbound editor through an old first-create marker", async () => {
    const storage = memoryStorage(), response = view("created");
    const request = requestMock(() => ({view:response}));
    const absent = { relationshipId:"", relationshipStatus:"none" as const };
    const initial = make(request,storage,absent);
    initial.writeDraft(null,{input:"首次"});
    await initial.send({operationKey:"first",text:"首次"},initial.readDraft(null));
    initial.dispose();
    const later = make(request,storage,absent);
    later.writeDraft(null,{input:"新关系的字"});
    expect(make(request,storage).readDraft(null).input).toBeUndefined();
    expect(make(request,storage,absent).readDraft(null).input).toBe("新关系的字");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("withdraws a removed meeting from open and outstanding transcript reads without losing a draft", async () => {
    const source = { id:"source-z", interactionId:"record-z", recordingDate:"2026-11-16", quote:"旧场次私有原文",
      origin:"direct_conversation" as const, valid:true, href:"/date-companion/a/recap?interaction=record-z&segment=segment-z", fingerprint:"original" };
    const saved = view("discussion-a", {items:[{...view().items[0],sources:[source]}],messages:[{...view().messages[0],sources:[source]}]});
    const record = {id:source.interactionId,title:"旧场次",date:source.recordingDate,fullTranscript:true,
      sources:[source],segments:[{id:"segment-z",speaker:"我",time:"14:32",text:source.quote}]};
    const response = deferred<typeof record>();
    const readRecord = vi.fn(async () => record).mockImplementationOnce(async () => record).mockImplementationOnce(()=>response.promise);
    const a = make(requestMock(()=>({preparations:[saved],availableSources:[]})),memoryStorage(),{readRecord});
    await a.load(); a.writeDraft(saved.id,{input:"还有一句草稿"});
    expect((await a.loadRecord(source))?.fullTranscript).toBe(true);
    const pending = a.loadRecord(source);
    a.updateMaterials({withheldInteractionIds:[source.interactionId]});
    expect(JSON.stringify(a.getSnapshot())).not.toContain(source.quote);
    expect(a.getDiscussion(saved.id)?.items[0].sources[0]).toMatchObject({valid:false,quote:"",href:""});
    response.resolve(record);
    expect(await pending).toBeNull();
    await a.load();
    expect(await a.loadRecord(source)).toBeNull();
    expect(readRecord).toHaveBeenCalledTimes(2);
    expect(a.getSnapshot().availableSources.find(row=>row.id===source.interactionId)).toBeUndefined();
    expect(JSON.stringify(a.getSnapshot())).not.toContain(source.quote);
    expect(a.readDraft(saved.id).input).toBe("还有一句草稿");
  });

  it.each([403,404])("withdraws a refused transcript after status %i without touching another meeting", async status => {
    const source = { id:"first", interactionId:"record-a", recordingDate:"2026-11-16", quote:"已经移除的依据",
      origin:"direct_conversation" as const, valid:true, href:"/date-companion/a/recap?interaction=record-a", fingerprint:"a" };
    const other = {...source, id:"second",interactionId:"record-b",quote:"另一次相处的依据",fingerprint:"b",
      href:"/date-companion/a/recap?interaction=record-b"};
    const saved = view("discussion-a", {items:[{...view().items[0],sources:[source, other]}]});
    const a = make(requestMock(()=>({preparations:[saved],availableSources:[]})),memoryStorage(),{
      readRecord:async()=>{throw new PreparationRequestError("记录不可用",status,"unavailable");}
    });
    await a.load();
    await expect(a.loadRecord(source)).rejects.toMatchObject({status});
    expect(a.getDiscussion(saved.id)?.items[0].sources[1]).toEqual(other);
    expect(JSON.stringify(a.getSnapshot())).not.toContain(source.quote);
    expect(await a.loadRecord(source)).toBeNull();
  });

  it("does not erase a peer draft or uncertain send when another tab updates its own discussion", async () => {
    const storage = memoryStorage(), first = view("a"), second = view("b");
    const request = requestMock((_path, init) => {
      if (init?.method) throw new PreparationRequestError("断线", null, "unknown", true);
      return { preparations: [first,second], availableSources: [] };
    });
    const left = make(request, storage), right = make(request, storage);
    await left.load();
    await expect(left.send({ discussionId:"a",operationKey:"a-first",text:"先说的" })).rejects.toMatchObject({code:"unknown_result"});
    left.writeDraft("a",{input:"下一句"});
    await right.load();
    right.writeDraft("b",{input:"另一段讨论"});
    right.writeDraft("a",{windowScroll:200});
    const restored = make(request, storage);
    expect(restored.readDraft("a")).toMatchObject({input:"下一句",windowScroll:200});
    expect(restored.hasPendingOperation("a")).toBe(true);
    left.writeDraft("a",{input:"继续写"});
    expect(make(request,storage).readDraft("b").input).toBe("另一段讨论");
  });

  it("keeps a draft's item, selection and base version together across two editors of the same discussion", async () => {
    const storage = memoryStorage(), saved = view();
    saved.items.push({...saved.items[0], id:"item-b",text:"另一件事"});
    const request = requestMock(() => ({preparations:[saved],availableSources:[]}));
    const left = make(request,storage), right = make(request,storage);
    await left.load(); await right.load();
    left.writeDraft(saved.id,{editingId:"item-a",editText:"原句甲",editSelection:[0,0]});
    right.writeDraft(saved.id,{editingId:"item-b",editText:"原句乙",editSelection:[1,2]});
    right.writeDraft(saved.id,{editText:"乙的新稿"});
    left.writeDraft(saved.id,{editText:"甲的新稿"});
    right.writeDraft(saved.id,{editSelection:[1,3]});
    const restored = make(request,storage);
    expect(restored.readDraft(saved.id)).toMatchObject({
      editingId:"item-a",editText:"甲的新稿",editSelection:[0,0],
      savedEdits:[{editingId:"item-b",editText:"乙的新稿",version:2}]
    });
    left.writeDraft(saved.id,{editingId:null,editText:"",editSelection:[0,0]});
    const reopened = make(request,storage);
    expect(reopened.readDraft(saved.id).savedEdits).toMatchObject([{editingId:"item-b",editText:"乙的新稿",version:2}]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(["cancel","save"])("does not erase a peer editing another item on %s",async action=>{
    const saved=view(), storage=memoryStorage();
    saved.items.push({...saved.items[0],id:"item-b",text:"乙原句"});
    const request=requestMock((_p,init)=>init?.method?{view:{...saved,version:3}}:{preparations:[saved],availableSources:[]});
    const a=make(request,storage),b=make(request,storage);
    await a.load();await b.load();
    a.writeDraft(saved.id,{editingId:"item-a",editText:"甲稿"});
    b.writeDraft(saved.id,{editingId:"item-b",editText:"乙稿",editSelection:[1,2]});
    if(action==="save")await a.mutate(saved.id,{kind:"edit",operationKey:"save",expectedVersion:2,itemId:"item-a",text:"甲稿"});
    a.writeDraft(saved.id,{editingId:null,editText:"",editSelection:[0,0]});
    const restored=make(request,storage);
    expect(restored.readDraft(saved.id)).toMatchObject({editingId:"item-b",editText:"乙稿",editSelection:[1,2]});
    expect(restored.readDraft(saved.id).savedEdits??[]).toHaveLength(0);
    await expect(restored.mutate(saved.id,{kind:"edit",operationKey:"new",itemId:"item-b",text:"乙稿",expectedVersion:3})).rejects.toMatchObject({code:"conflict"});
    expect(request).toHaveBeenCalledTimes(action==="save"?3:2);
  });

  it.each([null,"discussion-a"])("never mixes one tab's composer, feedback and sources into another draft on %s",id=>{
    const storage=memoryStorage(),request=requestMock(()=>{throw Error("no write")});
    const left=make(request,storage),right=make(request,storage);
    right.writeDraft(id,{feedback:true,...(!id?{scope:["record-b"],allowRetained:true}:{})});
    right.writeDraft(id,{input:"另一页的反馈",inputSelection:[2,3]});
    left.writeDraft(id,{input:"本页消息"});
    right.writeDraft(id,{inputSelection:[0,2]});
    const reopened=make(request,storage).readDraft(id);
    expect(reopened.input).toBe("本页消息");
    expect(reopened.feedback).toBeFalsy();
    expect(reopened.allowRetained).toBeFalsy();
    expect(reopened.scope??[]).toEqual([]);
    expect(reopened.inputSelection).toBeUndefined();
    expect(reopened.unsent).toMatchObject([{input:"另一页的反馈",feedback:true,...(!id?{scope:["record-b"],allowRetained:true}:{})}]);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([true,false])("keeps the next fresh draft outside the newly created discussion when the first has sources %s", async allowed => {
    const storage=memoryStorage(), scope=allowed?["a"]:[], other=allowed?[]:["b"];
    const created=view("created",{interactionIds:scope,allowRetained:allowed});
    const request=requestMock((_path,init)=>init?.method?{view:created}:{preparations:[created],availableSources:[]});
    const a=make(request,storage), b=make(request,storage);
    b.writeDraft(null,{input:"新讨论乙",scope:other,allowRetained:!allowed,inputSelection:[1,2]});
    a.writeDraft(null,{input:"新讨论甲",scope,allowRetained:allowed});
    const reader=make(request,storage), submitted=reader.readDraft(null);
    await reader.send({text:"新讨论甲",interactionIds:submitted.scope,allowRetained:submitted.allowRetained,operationKey:"one"},submitted);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({text:"新讨论甲",interactionIds:scope,allowRetained:allowed});
    for(const tab of [reader,make(request,storage)]){
      expect(tab.readDraft(created.id).unsent??[]).toHaveLength(0);
      expect(tab.readDraft(null).unsent).toMatchObject([{input:"新讨论乙",scope:other,allowRetained:!allowed,inputSelection:[1,2]}]);
    }
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("recovers the correct editor and its old version without writing until an explicit review", async ()=>{
    const storage=memoryStorage(), saved=view(), writes:Record<string,unknown>[]=[];
    saved.items.push({...saved.items[0],id:"item-b",text:"另一件事"});
    let current=saved;
    const request=requestMock((path,init)=>{
      if(init?.method) {
        const body=JSON.parse(String(init.body));writes.push(body);
        current={...current,version:current.version+1,items:current.items.map(item=>item.id===body.itemId?{...item,text:body.text}:item)};
      }
      return path?{view:current}:{preparations:[current],availableSources:[]};
    });
    const a=make(request,storage),b=make(request,storage);
    await a.load();await b.load();
    a.writeDraft(saved.id,{editingId:"item-a",editText:"甲稿",editSelection:[1,2]});
    b.writeDraft(saved.id,{editingId:"item-b",editText:"乙稿"});
    const r=make(request,storage);await r.load();
    expect(r.restoreLocalEdit?.(saved.id,0)).toBe(false);
    await r.mutate(saved.id,{kind:"edit",operationKey:"saveB",itemId:"item-b",text:"乙稿",expectedVersion:2});
    r.writeDraft(saved.id,{editingId:null,editText:""});
    expect(r.restoreLocalEdit?.(saved.id,0)).toBe(true);
    expect(r.readDraft(saved.id)).toMatchObject({editingId:"item-a",editText:"甲稿",editSelection:[1,2],savedEdits:[]});
    const again=make(request,storage);await again.load();
    const attempt={kind:"edit" as const,operationKey:"saveA",expectedVersion:3,itemId:"item-a",text:"甲稿"};
    await expect(again.mutate(saved.id,{...attempt,itemId:"item-b"})).rejects.toMatchObject({code:"unavailable"});
    await expect(again.mutate(saved.id,attempt)).rejects.toMatchObject({code:"conflict"});
    expect(writes).toHaveLength(1);
    await again.resumeEditingAfterReview(saved.id,"item-a");
    await again.mutate(saved.id,attempt);
    expect(writes.map(t=>[t.itemId,t.text,t.expectedVersion])).toEqual([["item-b","乙稿",2],["item-a","甲稿",3]]);
    expect(current.items.map(i=>i.text)).toEqual(["甲稿","乙稿"]);
  });

  it.each([true,false])("does not bind a separately retrieved first draft to an old receipt, scope changed %s",async changed=>{
    const storage=memoryStorage(),created=view("accepted",{interactionIds:["a"],allowRetained:true});
    const request=requestMock((_path,init)=>{
      if(init?.method)throw new PreparationRequestError("断开",null,"unknown",true);
      return {found:true,id:created.id,view:created,deleted:false};
    });
    const a=make(request,storage),b=make(request,storage);
    const next={input:"独立乙",scope:changed?[]:["a"],allowRetained:!changed};
    b.writeDraft(null,next);a.writeDraft(null,{input:"首发甲",scope:["a"],allowRetained:true});
    const r=make(request,storage);
    await expect(r.send({operationKey:"first",text:"首发甲",interactionIds:["a"],allowRetained:true},r.readDraft(null)))
      .rejects.toMatchObject({code:"unknown_result"});
    expect(r.readDraft(null).unsent).toMatchObject([next]);
    r.writeDraft(null,{...next,separateNew:true,unsent:[]});
    await r.reconcile("first");
    for (const active of [r,make(request,storage)]) {
      expect(active.readDraft(null)).toMatchObject({...next,separateNew:true});
      expect(active.readDraft(created.id).input).toBe("");
      expect(active.hasPendingOperation(null)).toBe(false);
    }
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(["before", "after", "same-page", "first-relationship"])("keeps the owner of a new draft across receipt recovery (%s)", async when => {
    const storage = memoryStorage(), saved = view("created");
    const request = requestMock((path, init) => {
      if (init?.method) throw new PreparationRequestError("丢回执", null, "unknown", true);
      return path ? { found:true, id:saved.id, deleted:false, view:saved } : { preparations:[saved], availableSources:[] };
    });
    const options = when === "first-relationship" ? { relationshipId:"", relationshipStatus:"none" as const } : {};
    const a = make(request, storage, options), b = make(request, storage, options);
    const type = () => (when === "same-page" ? a : b).writeDraft(null, {input:"准备乙", inputSelection:[1,2]});
    a.writeDraft(null, {input:"先发甲"});
    if (when === "before") type();
    await expect(a.send({operationKey:"first",text:"先发甲"},a.readDraft(null))).rejects.toMatchObject({code:"unknown_result"});
    if (when !== "before") type();
    a.dispose(); b.dispose();
    const restored = make(request, storage);
    await restored.load();
    for (const tab of [restored,make(request,storage)]) {
      const follow = when === "same-page";
      expect(tab.readDraft(follow ? saved.id : null)).toMatchObject({input:"准备乙",inputSelection:[1,2]});
      expect(tab.readDraft(follow ? null : saved.id).input ?? "").toBe("");
      expect(tab.hasPendingOperation(null)).toBe(false);
    }
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(1);
    expect(request.mock.calls.filter(([path])=>path === "?operationKey=first")).toHaveLength(1);
  });

  it.each(["left-last", "peer-last", "receipt", "same-words", "selection"])("does not leave a bound continuation and its scope in a fresh discussion (%s)", async when => {
    const storage = memoryStorage(), response = deferred<{view:PreparationView}>();
    const created = view("created",{interactionIds:["s"],allowRetained:true});
    const request = requestMock((path,init) => {
      if (init?.method && !path) return response.promise;
      if (init?.method) return { view: { ...created, version:3 } };
      if (path) return { found:true, id:created.id, deleted:false, view:created };
      return { preparations:[created], availableSources:[] };
    });
    const a = make(request,storage), b = make(request,storage);
    a.writeDraft(null, {input:"首句",scope:["s"],allowRetained:true});
    const send = a.send({text:"首句",operationKey:"init",interactionIds:["s"],allowRetained:true},a.readDraft(null));
    if (when === "receipt") {
      response.reject(new PreparationRequestError("丢回执",null,"unknown",true));
      await expect(send).rejects.toMatchObject({code:"unknown_result"});
    }
    const peer = () => b.writeDraft(null,{input:"独立稿",inputSelection:[1,3]});
    const words=when==="same-words"?"独立稿":"继续写的";
    if (when !== "peer-last" && when !== "selection") peer();
    a.writeDraft(null,{input:words,inputSelection:[0,2]});
    if (when === "peer-last") peer();
    if (when === "selection") b.writeDraft(null,{leftScroll:37});
    if (when === "receipt") await a.reconcile("init");
    else {response.resolve({view:created});await send;}
    expect(a.readDraft(created.id).input).toBe(words);
    await a.send({text:words,discussionId:created.id,kind:"message",expectedVersion:2,operationKey:"follow"},a.readDraft(created.id));
    a.dispose();b.dispose();
    const reader = make(request, storage);
    const fresh=reader.readDraft(null);
    expect(reader.readDraft(created.id).input??"").toBe("");
    expect(fresh.scope??[]).toEqual([]);
    expect(fresh.allowRetained).toBeFalsy();
    const remains=[...(fresh.input?[fresh]:[]),...fresh.unsent??[]];
    expect(remains.map(d=>d.input)).toEqual(when==="selection"?[]:["独立稿"]);
    if (remains.length) {
      expect(remains[0].inputSelection).toEqual([1,3]);
      expect(remains[0].allowRetained).toBeFalsy();
      expect(remains[0].scope??[]).toEqual([]);
    }
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(2);
  });

  it.each([false, true])("does not apply the previous first message scope to a blank draft when a peer wrote earlier (retained %s)", async enabled=>{
    const storage=memoryStorage(), created=view("created",{interactionIds:["record"],allowRetained:enabled});
    const request=requestMock((path,init)=>init?.method?{view:created}:{preparations:[created],availableSources:[]});
    const a=make(request,storage),b=make(request,storage);
    b.writeDraft(null,{input:"先留给新讨论",inputSelection:[0,4]});
    a.writeDraft(null,{scope:["record"],allowRetained:enabled});
    a.writeDraft(null,{input:"开启讨论"});
    await a.send({text:"开启讨论",operationKey:"first",interactionIds:["record"],allowRetained:enabled},a.readDraft(null));
    a.dispose(); b.dispose();
    const restored=make(request,storage);
    const fresh=restored.readDraft(null);
    expect(fresh.input??"").toBe("");
    expect(fresh.allowRetained).toBeFalsy();
    expect(fresh.scope??[]).toEqual([]);
    expect(fresh.unsent).toMatchObject([{input:"先留给新讨论",inputSelection:[0,4]}]);
    restored.writeDraft(null,{input:"另起一段"});
    expect(restored.readDraft(null).allowRetained).toBeFalsy();
    expect(restored.readDraft(null).scope??[]).toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([null, "saved"])("preserves independent copies through identical intermediate text in %s", id => {
    const storage = memoryStorage(), request = requestMock(() => { throw Error("unexpected request"); });
    const a = make(request, storage), b = make(request, storage);
    b.writeDraft(id, { input:"周末见", inputSelection:[1,3] });
    for (const input of ["周末", "周末见", "周末见吗"]) a.writeDraft(id, { input });
    const restored = make(request, storage).readDraft(id);
    expect(restored.input).toBe("周末见吗");
    expect(restored.unsent).toMatchObject([{input:"周末见", inputSelection:[1,3]}]);
    expect(request).not.toHaveBeenCalled();
  });

  it("does not drop a peer's edit when another editor passes through the same words", async () => {
    const saved = view(), storage = memoryStorage();
    const request = requestMock(() => ({preparations:[saved], availableSources:[]}));
    const a = make(request, storage), b = make(request, storage);
    await a.load(); await b.load();
    b.writeDraft(saved.id, { editingId:"item-a", editText:"周末见", editSelection:[1,3] });
    a.writeDraft(saved.id, { editingId:"item-a", editText:"周末" });
    a.writeDraft(saved.id, { editText:"周末见" });
    a.writeDraft(saved.id, { editText:"周末见吗" });
    const restored = make(request, storage).readDraft(saved.id);
    expect(restored.editText).toBe("周末见吗");
    expect(restored.savedEdits).toMatchObject([{editingId:"item-a",editText:"周末见",editSelection:[1,3],version:2}]);
  });

  it.each(["same", "partial", "parked", "deleted", "deleted-with-text", "deleted-with-peer"])(
    "reconciles only the owner's first message after both tabs close (%s)", async mode => {
      const storage = memoryStorage(), deleted = mode.startsWith("deleted");
      const scope = mode === "partial" || mode === "same" ? [] : ["s"];
      const saved = view("done", {interactionIds:scope, allowRetained:!!scope.length});
      const request = requestMock((path, init) => {
        if (init?.method) throw new PreparationRequestError("丢回执",null,"unknown",true);
        if (!path) return {preparations:deleted ? [] : [saved], availableSources:[]};
        return deleted ? {found:true,id:saved.id,deleted} : {found:true,id:saved.id,deleted,view:saved};
      });
      const a = make(request, storage), b = make(request, storage);
      a.writeDraft(null,{input:"首句",scope,allowRetained:!!scope.length});
      await expect(a.send({text:"首句",operationKey:"first",interactionIds:scope,allowRetained:!!scope.length},
        a.readDraft(null))).rejects.toMatchObject({code:"unknown_result"});
      const peer = () => b.writeDraft(null,{input:"周末见",inputSelection:[1,3]});
      if (mode === "same" || mode === "partial") peer();
      if (mode === "partial") for (const input of ["周末","周末见"]) a.writeDraft(null,{input});
      const words = mode === "same" ? "周末见" : "周末见吗";
      if (mode !== "deleted") a.writeDraft(null,{input:words,inputSelection:[0,2]});
      if (mode === "parked" || mode === "deleted-with-peer") peer();
      a.dispose(); b.dispose();
      const reader = make(request,storage);
      await reader.load();
      for (const tab of [reader, make(request,storage)]) {
        const fresh = tab.readDraft(null), bound = tab.readDraft(saved.id);
        const remaining = [...(fresh.input ? [fresh] : []), ...fresh.unsent ?? []];
        expect(tab.hasPendingOperation(null)).toBe(false);
        expect(fresh.scope ?? []).toEqual([]);
        expect(fresh.allowRetained).toBeFalsy();
        for (const copy of remaining) {
          expect(copy.scope ?? []).toEqual([]);
          expect(copy.allowRetained).toBeFalsy();
        }
        if (deleted) {
          expect(bound.input).toBeUndefined();
          const wanted = mode === "deleted" ? [] : mode === "deleted-with-peer" ? ["周末见",words] : [words];
          expect(remaining.map(copy => copy.input).sort()).toEqual(wanted.sort());
        } else {
          expect(bound).toMatchObject({input:words,inputSelection:[0,2]});
          expect(bound.unsent ?? []).toEqual([]);
          expect(remaining).toMatchObject([{input:"周末见",inputSelection:[1,3]}]);
        }
      }
      expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(1);
    });

  it.each(["a-first","b-first","restore"])("binds each of two simultaneous creates independently (%s)", async order => {
    const storage = memoryStorage(), aReply = deferred<unknown>(), bReply = deferred<unknown>();
    const left = view("left",{interactionIds:["s"],allowRetained:true}), right = view("right");
    const request = requestMock((path, init) => {
      if (init?.method) return JSON.parse(String(init.body)).operationKey === "a" ? aReply.promise : bReply.promise;
      if (!path) return { preparations:[left,right], availableSources:[] };
      const saved = path === "?operationKey=a" ? left : right;
      return {found:true,id:saved.id,deleted:false,view:saved};
    });
    const a = make(request,storage), b = make(request,storage);
    a.writeDraft(null,{input:"甲发",scope:["s"],allowRetained:true});
    const first = a.send({text:"甲发",operationKey:"a",interactionIds:["s"],allowRetained:true},a.readDraft(null));
    b.writeDraft(null,{input:"乙发"});
    const second = b.send({text:"乙发",operationKey:"b"},b.readDraft(null));
    a.writeDraft(null,{input:"甲续",inputSelection:[0,1]});
    b.writeDraft(null,{input:"乙续",inputSelection:[1,2]});
    if (order === "restore") {
      for (const [reply, sent] of [[aReply, first], [bReply, second]] as const) {
        reply.reject(new PreparationRequestError("丢回执",null,"unknown",true));
        await expect(sent).rejects.toMatchObject({code:"unknown_result"});
      }
    } else if (order === "a-first") {
      aReply.resolve({view:left}); await first;
      bReply.resolve({view:right}); await second;
    } else {
      bReply.resolve({view:right}); await second;
      aReply.resolve({view:left}); await first;
    }
    a.dispose(); b.dispose();
    const reader = make(request,storage);
    await reader.load();
    for (const tab of [reader, make(request,storage)]) {
      expect(tab.readDraft(left.id)).toMatchObject({input:"甲续",inputSelection:[0,1]});
      expect(tab.readDraft(right.id)).toMatchObject({input:"乙续",inputSelection:[1,2]});
      const fresh = tab.readDraft(null);
      expect(fresh.input ?? "").toBe("");
      expect(fresh.unsent ?? []).toEqual([]);
      expect(fresh.scope ?? []).toEqual([]);
      expect(fresh.allowRetained).toBeFalsy();
      expect(tab.hasPendingOperation(null)).toBe(false);
    }
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(2);
  });

  it.each([true,false])("does not borrow another pending create after starting a new discussion, peer typing %s", async typing => {
    const storage = memoryStorage(), aReply = deferred<unknown>(), bReply = deferred<unknown>();
    const left = view("left"), right = view("right", {interactionIds:["s"],allowRetained:true});
    const request = requestMock((_path, init) => JSON.parse(String(init?.body)).operationKey === "a" ? aReply.promise : bReply.promise);
    const a = make(request,storage), b = make(request,storage);
    a.writeDraft(null,{input:"甲发"});
    const first = a.send({text:"甲发",operationKey:"a"},a.readDraft(null));
    b.writeDraft(null,{input:"乙发",scope:["s"],allowRetained:true});
    const second = b.send({text:"乙发",interactionIds:["s"],allowRetained:true,operationKey:"b"},b.readDraft(null));
    if (typing) b.writeDraft(null,{input:"乙续"});
    aReply.resolve({view:left}); await first;
    a.setCurrentDiscussion(null);
    a.writeDraft(null,{mobileView:"preparations"});
    expect(a.readDraft(null).input ?? "").toBe("");
    a.writeDraft(null,{input:"独立丁"});
    bReply.resolve({view:right}); await second;
    a.dispose(); b.dispose();
    const reader = make(request,storage);
    expect(reader.readDraft(left.id).input ?? "").toBe("");
    expect(reader.readDraft(right.id).input ?? "").toBe(typing ? "乙续" : "");
    expect(reader.readDraft(null).input).toBe("独立丁");
    expect(reader.readDraft(null).allowRetained).toBeFalsy();
    expect(reader.readDraft(null).scope ?? []).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
    for (const [,init] of request.mock.calls) {
      expect(Object.keys(JSON.parse(String(init?.body))).sort()).toEqual(["allowRetained","interactionIds","operationKey","text"]);
    }
  });

  it("imports a peer's edit version together with the text on a late first receipt", async () => {
    const storage = memoryStorage();
    let saved = view("accepted");
    const request = requestMock((path,init) => {
      if (init?.method === "POST" && !path) throw new PreparationRequestError("断开",null,"unknown",true);
      if (init?.method || path?.startsWith("/")) return {view:saved};
      return path ? {found:true,id:saved.id,deleted:false,view:saved} : {preparations:[saved],availableSources:[]};
    });
    const a = make(request,storage);
    a.writeDraft(null,{input:"甲发"});
    await expect(a.send({text:"甲发",operationKey:"a"},a.readDraft(null))).rejects.toMatchObject({code:"unknown_result"});
    const b = make(request,storage);
    await b.load();
    b.writeDraft(saved.id,{editingId:"item-a",editText:"乙的旧修改",editSelection:[1,3]});
    b.writeDraft(saved.id,{input:"新消息"});
    saved = {...saved,version:3};
    await b.send({discussionId:saved.id,text:"新消息",operationKey:"b",expectedVersion:2},b.readDraft(saved.id));
    await a.reconcile("a");
    expect(a.readDraft(saved.id)).toMatchObject({editingId:"item-a",editText:"乙的旧修改",editSelection:[1,3]});
    await expect(a.mutate(saved.id,{itemId:"item-a",kind:"edit",operationKey:"edit",text:"乙的旧修改",expectedVersion:3}))
      .rejects.toMatchObject({code:"conflict"});
    expect(request.mock.calls.filter(([,init])=>init?.method==="PATCH")).toHaveLength(0);
  });

  it.each(["owner", "peer", "peer-sent"])("keeps later typing attached after a peer reconciles first (%s)", async mode => {
    const storage = memoryStorage(), saved = view("accepted",{interactionIds:["s"],allowRetained:true});
    const request = requestMock((path,init) => {
      if (init?.method && !path) throw new PreparationRequestError("断开",null,"unknown",true);
      if (init?.method) return {view:{...saved,version:3}};
      return path ? {found:true,id:saved.id,deleted:false,view:saved} : {preparations:[saved],availableSources:[]};
    });
    const a = make(request,storage);
    a.writeDraft(null,{input:"首发",scope:["s"],allowRetained:true});
    await expect(a.send({text:"首发",operationKey:"a",interactionIds:["s"],allowRetained:true},a.readDraft(null)))
      .rejects.toMatchObject({code:"unknown_result"});
    a.writeDraft(null,{input:"续写"});
    const b = make(request,storage);
    await b.load();
    expect(b.readDraft(saved.id).input).toBe("续写");
    if (mode === "peer") b.writeDraft(saved.id,{input:"乙改写"});
    if (mode === "peer-sent") await b.send({text:"续写",operationKey:"b",discussionId:saved.id},b.readDraft(saved.id));
    for (const input of ["续写甲","续写甲新句"]) a.writeDraft(null,{input,inputSelection:[1,3]});
    a.dispose(); b.dispose();
    const reader = make(request,storage);
    await reader.load();
    const fresh = reader.readDraft(null), target = reader.readDraft(saved.id);
    expect(fresh.input ?? "").toBe("");
    expect(fresh.unsent ?? []).toEqual([]);
    expect(fresh.allowRetained).toBeFalsy();
    const all = [target,...target.unsent ?? []];
    expect(all.map(copy=>copy.input).sort()).toEqual(mode === "peer" ? ["乙改写","续写甲新句"].sort() : ["续写甲新句"]);
    expect(all.find(copy=>copy.input === "续写甲新句")?.inputSelection).toEqual([1,3]);
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(mode==="peer-sent" ? 2 : 1);
  });

  it("detaches an unsent continuation when the first request is definitively rejected", async () => {
    const storage = memoryStorage(), response = deferred<unknown>(), request = requestMock(()=>response.promise);
    const a = make(request,storage);
    a.writeDraft(null,{input:"首发",scope:["s"],allowRetained:true});
    const first = a.send({text:"首发",operationKey:"a",interactionIds:["s"],allowRetained:true},a.readDraft(null));
    a.writeDraft(null,{input:"后面的话"});
    response.reject(new PreparationRequestError("拒绝",409,"version_conflict",false));
    await expect(first).rejects.toMatchObject({code:"conflict"});
    for (const tab of [a,make(request,storage)]) {
      const fresh = tab.readDraft(null);
      expect(fresh.input).toBe("后面的话");
      expect(fresh.allowRetained).toBeFalsy();
      expect(fresh.continuationOf).toBeUndefined();
      expect(fresh.unsent).toMatchObject([{input:"首发",scope:["s"],allowRetained:true}]);
      expect(tab.hasPendingOperation(null)).toBe(false);
    }
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(["original","changed","displaced"])("detaches only the exact prior revision when sources are reselected (%s)", async mode => {
    const storage = memoryStorage(), saved = view("accepted",{interactionIds:["s"],allowRetained:true});
    const request = requestMock((path,init) => {
      if (init?.method) throw new PreparationRequestError("断开",null,"unknown",true);
      return path ? {found:true,id:saved.id,deleted:false,view:saved} : {preparations:[saved],availableSources:[]};
    });
    const a = make(request,storage);
    a.writeDraft(null,{input:"首发",scope:["s"],allowRetained:true});
    await expect(a.send({text:"首发",operationKey:"a",interactionIds:["s"],allowRetained:true},a.readDraft(null)))
      .rejects.toMatchObject({code:"unknown_result"});
    a.writeDraft(null,{input:"另选范围",inputSelection:[1,3]});
    const b = make(request,storage);
    if (mode === "displaced") b.writeDraft(saved.id,{input:"乙的输入"});
    await b.load();
    if (mode === "changed") b.writeDraft(saved.id,{input:"乙的输入"});
    a.writeDraft(null,{scope:[],allowRetained:false});
    await a.reconcile("a");
    for (const tab of [a,make(request,storage)]) {
      const fresh = tab.readDraft(null), target = tab.readDraft(saved.id);
      expect(fresh).toMatchObject({input:"另选范围",inputSelection:[1,3]});
      expect(fresh.allowRetained).toBeFalsy();
      expect(fresh.scope ?? []).toEqual([]);
      expect(target.input ?? "").toBe(mode==="original" ? "" : "乙的输入");
      expect(target.unsent ?? []).toEqual([]);
    }
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(1);
  });

  it.each(["receipt", "response", "reload"])("imports each parked draft once after a peer already bound the first relationship (%s)", async mode => {
    const storage = memoryStorage(), saved = view("accepted"), response = deferred<unknown>();
    const absent = { relationshipId:"", relationshipStatus:"none" as const };
    const request = requestMock((path, init) => init?.method ? response.promise
      : path ? {found:true,id:saved.id,deleted:false,view:saved} : {preparations:[saved],availableSources:[]});
    const a = make(request,storage,absent), b = make(request,storage,absent), c = make(request,storage,absent);
    b.writeDraft(null,{input:"独立稿",inputSelection:[1,2]});
    c.writeDraft(null,{input:"独立稿",inputSelection:[0,1]});
    const revisions = [b,c].map(tab => tab.readDraft(null).inputRevision);
    expect(new Set(revisions).size).toBe(2);
    b.dispose(); c.dispose();
    a.writeDraft(null,{input:"首发"});
    const send = a.send({text:"首发",operationKey:"first"},a.readDraft(null));
    a.writeDraft(null,{input:"续稿"});
    if (mode !== "response") {
      response.reject(new PreparationRequestError("断线",null,"unknown",true));
      await expect(send).rejects.toMatchObject({code:"unknown_result"});
    }
    const reader = make(request,storage);
    await reader.load();
    expect(reader.readDraft(null).unsent?.map(d => d.inputRevision)).toEqual(revisions);
    if (mode === "response") { response.resolve({view:saved}); await send; }
    else if (mode === "reload") await a.load();
    else await a.reconcile("first");
    for (const tab of [a,make(request,storage)]) {
      const draft = tab.readDraft(null);
      expect(draft.input || "").toBe("");
      expect(draft.unsent?.map(d => d.inputRevision)).toEqual(revisions);
      expect(draft.unsent?.map(d => d.inputSelection)).toEqual([[1,2],[0,1]]);
      expect(tab.readDraft(saved.id).input).toBe("续稿");
      expect(tab.readDraft(saved.id).unsent ?? []).toEqual([]);
      expect(tab.hasPendingOperation(null)).toBe(false);
    }
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(1);
  });

  it("keeps both rejected copies when two tabs receive conflicts for separate turns", async () => {
    const storage = memoryStorage(), saved = view();
    const request = requestMock((_path, init) => {
      if (init?.method) throw new PreparationRequestError("版本冲突",409,"version_conflict",false);
      return { preparations: [saved], availableSources: [] };
    });
    const left = make(request, storage), right = make(request, storage);
    await left.load(); await right.load();
    left.writeDraft(saved.id,{input:"左边的下一句"});
    right.writeDraft(saved.id,{input:"右边的下一句"});
    for (const [adapter, text] of [[left,"甲"],[right,"乙"]] as const) {
      await expect(adapter.send({discussionId:saved.id,operationKey:text,text})).rejects.toMatchObject({code:"conflict"});
    }
    const restored = make(request,storage).readDraft(saved.id);
    expect(restored.input).toBe("右边的下一句");
    expect(restored.unsent?.map(copy=>copy.input).sort()).toEqual(["甲","乙","左边的下一句"].sort());
  });

  it("does not duplicate a pending detail read or remove its draft when omitted by a late catalog", async () => {
    const directory = deferred<unknown>(), detail = deferred<unknown>();
    const request = requestMock(path => path ? detail.promise : directory.promise);
    const adapter = make(request);
    const first = adapter.load();
    adapter.writeDraft("b", { input: "散步" });
    const newer = adapter.openDiscussion("b");
    directory.resolve({ preparations: [view("a")], availableSources: [] });
    await vi.waitFor(() => expect(adapter.getDiscussion("a")).not.toBeNull());
    expect(adapter.getSnapshot()).toMatchObject({ currentDiscussionId: "b", loading: true });
    expect(request).toHaveBeenCalledTimes(2);
    detail.resolve({ view: view("b") });
    await Promise.all([first, newer]);
    expect(adapter.readDraft("b").input).toBe("散步");
  });

  it("discards stale success and failure when returning to a new discussion", async () => {
    const first = deferred<{ view: PreparationView }>();
    const middle = deferred<{ view: PreparationView }>();
    const a = make(requestMock(path => !path ? { preparations: [], availableSources: [] } : path.endsWith("b") ? middle.promise : first.promise));
    await a.load();
    const old = a.openDiscussion("a");
    const b = a.openDiscussion("b");
    a.setCurrentDiscussion(null);
    first.resolve({ view: view("a") });
    middle.reject(new PreparationRequestError("已失效", 403, "forbidden"));
    await Promise.allSettled([old, b]);
    expect(a.getSnapshot()).toMatchObject({ currentDiscussionId: null, loading: false, error: null });
    expect(a.getDiscussion("a")).toBeNull();
  });
  it("rejects a different ID and protects a newer A from a late A", async () => {
    const first = deferred<{ view: PreparationView }>();
    let attempt = 0;
    const a = make(requestMock(() => ++attempt === 1 ? first.promise : { view: view("a", { title: "这次确认的内容" }) }));
    const old = a.openDiscussion("a");
    await expect(a.openDiscussion("b")).rejects.toMatchObject({ code: "unavailable" });
    await a.openDiscussion("a");
    first.resolve({ view: view("a", { title: "迟到的旧内容" }) });
    await expect(old).rejects.toMatchObject({ code: "cancelled" });
    expect(a.getDiscussion("a")?.title).toBe("这次确认的内容");
    expect(a.getSnapshot()).toMatchObject({ currentDiscussionId: "a", loading: false, error: null });
  });
  it("labels a failed discussion GET by its read purpose and retries without a write", async () => {
    let attempts = 0;
    const request = requestMock(() => {
      if (!attempts++) throw new PreparationRequestError("暂时没有收到可确认的结果。", 503, "preparation_unavailable", true);
      return { preparations: [view()], availableSources: [] };
    });
    const adapter = make(request);
    await expect(adapter.load()).rejects.toBeInstanceOf(PreparationRequestError);
    expect(adapter.getSnapshot()).toMatchObject({ error: "暂时打不开这段讨论。", operations: {} });
    await adapter.load();
    expect(adapter.getSnapshot()).toMatchObject({ error: null, currentDiscussionId: "discussion-a" });
    expect(request.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });
  it("resumes only the matching discussion, rechecking evidence without hiding owned notes", async () => {
    const saved = view();
    const source = { id: "evidence", interactionId: "record", recordingDate: "2026-11-08", quote: "原记录的文字",
      origin: "direct_conversation" as const, valid: true, href: "/recap", fingerprint: "v1" };
    saved.items[0] = { ...saved.items[0], status: "selected", sources: [source] };
    saved.messages[0] = { ...saved.messages[0], text: "有依据的整理", sources: [source] };
    rememberPreparationSourceReturn("account-a", saved);
    expect(preparationSourceReturn("account-b", saved.relationshipId, saved.id)).toBeUndefined();
    expect(preparationSourceReturn("account-a", "other-relationship", saved.id)).toBeUndefined();
    expect(preparationSourceReturn("account-a", saved.relationshipId, "other-discussion")).toBeUndefined();
    const returning = preparationSourceReturn("account-a", saved.relationshipId, saved.id)!;
    expect(returning.items[0].text).toBe(saved.items[0].text);
    expect(returning.items[0].sources[0]).toMatchObject({ valid: false, quote: "", href: "" });
    expect(returning.messages[0].text).toBe("");
    let attempt = 0;
    const adapter = make(requestMock(() => {
      if (attempt++ === 0) throw new PreparationRequestError("连接暂不可用", 503, "unavailable");
      return { preparations: [saved], availableSources: [] };
    }), memoryStorage(), { initialDiscussionId: saved.id, returningDiscussion: returning });
    expect(adapter.getSnapshot()).toMatchObject({ sourceRefresh: "reading", loading: false });
    await expect(adapter.load()).rejects.toThrow("连接暂不可用");
    expect(adapter.getSnapshot()).toMatchObject({ sourceRefresh: "error", error: null, loading: false });
    expect(adapter.getDiscussion(saved.id)?.items[0]).toEqual(returning.items[0]);
    await adapter.load();
    expect(adapter.getSnapshot().sourceRefresh).toBeUndefined();
    expect(adapter.getDiscussion(saved.id)).toEqual(saved);
    const denied = make(requestMock(() => { throw new PreparationRequestError("无权读取", 403, "forbidden"); }),
      memoryStorage(), { initialDiscussionId: saved.id, returningDiscussion: returning });
    await expect(denied.load()).rejects.toThrow("无权读取");
    expect(denied.getSnapshot()).toMatchObject({ discussions: [], availableSources: [], error: "无权读取" });
    keepPreparationSourceReturnFor("account-b", saved.relationshipId, saved.id);
    expect(preparationSourceReturn("account-a", saved.relationshipId, saved.id)).toBeUndefined();
  });
  it("opening only reads the authenticated catalog; storage contains UI state, never business rows", async () => {
    const storage = memoryStorage(), server = view();
    const request = requestMock(() => ({ preparations: [server], availableSources: [] }));
    const a = make(request, storage); await a.load();
    expect(request).toHaveBeenCalledExactlyOnceWith();
    expect(a.getDiscussion(server.id)).toEqual(server);
    a.writeDraft(server.id, { input: "还没发送", editingId: "item-a", editText: "还没保存" });
    const saved = JSON.parse(storage.values.get(a.storageKey)!);
    expect(a.storageKey.startsWith(FORMAL_NOTEBOOK_DRAFT_NAMESPACE)).toBe(true);
    // The first editor has no previous revocation. Its tag is explicitly
    // null, distinct from an untagged legacy draft. No identity goes here.
    expect(saved.writer).toBeNull();
    expect(Object.keys(saved).sort()).toEqual(["drafts", "editVersions", "pending", "schema", "writer"]);
    expect(saved.discussions).toBeUndefined(); expect(saved.items).toBeUndefined();
  });

  it("restores an intentional new-discussion draft after refresh without borrowing the latest discussion's input", async () => {
    const storage = memoryStorage(), latest = view("latest-discussion");
    const request = requestMock((path) => path ? { view: latest } : { preparations: [latest], availableSources: [] });
    const a = make(request, storage, { initialDiscussionId: null }); await a.load();
    a.writeDraft(null, { input: "新讨论还没发的句子", inputSelection: [2, 6] });
    a.writeDraft(latest.id, { input: "旧讨论自己的草稿" }); a.dispose();
    const b = make(request, storage, { initialDiscussionId: null }); await b.load();
    expect(b.getSnapshot().currentDiscussionId).toBeNull();
    expect(b.readDraft(null)).toMatchObject({ input: "新讨论还没发的句子", inputSelection: [2, 6] });
    await b.openDiscussion(latest.id); expect(b.readDraft(latest.id).input).toBe("旧讨论自己的草稿");
    b.setCurrentDiscussion(null); expect(b.readDraft(null).input).toBe("新讨论还没发的句子");
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("uses exact formal mutation bodies and never selects optimistically", async () => {
    const saved = view(), response = deferred<{ view: PreparationView }>();
    const request = requestMock((_path, init) => init?.method ? response.promise : { preparations: [saved], availableSources: [] });
    const a = make(request); await a.load();
    const select = a.mutate(saved.id, { operationKey: "select-a", expectedVersion: 2, kind: "select", itemId: "item-a" });
    await Promise.resolve();
    expect(a.getDiscussion(saved.id)?.items[0].status).toBe("suggested");
    response.resolve({ view: view(saved.id, { version: 3, items: [{ ...saved.items[0], status: "selected" }] }) }); await select;
    expect(a.getDiscussion(saved.id)?.items[0].status).toBe("selected");
    const body = JSON.parse(request.mock.calls.at(-1)![1]!.body as string);
    expect(body).toEqual({ operationKey: "select-a", expectedVersion: 2, kind: "select", itemId: "item-a" });
  });

  it("editing accepts the returned shared ID, source and selection state; no local business cache survives", async () => {
    const original = view(), final = view("discussion-a", { version: 3, items: [{ ...original.items[0], text: "先听完再回应" }] });
    const storage = memoryStorage(), request = requestMock((_path, init) => init?.method ? { view: final } : { preparations: [original], availableSources: [] });
    const a = make(request, storage); await a.load();
    a.writeDraft(original.id, { editingId: "item-a", editText: "先听完再回应" });
    await a.mutate(original.id, { operationKey: "edit-a", expectedVersion: 2, kind: "edit", itemId: "item-a", text: "先听完再回应" });
    expect(a.getDiscussion(original.id)?.items[0]).toEqual(final.items[0]);
    expect(a.getDiscussion(original.id)?.items[0].status).toBe("suggested");
    const newBrowser = make(requestMock(() => ({ preparations: [final], availableSources: [] })), memoryStorage());
    await newBrowser.load(); expect(newBrowser.getDiscussion(original.id)?.items[0]).toEqual(final.items[0]);
    expect(JSON.parse(storage.values.get(a.storageKey)!).pending).toEqual({});
  });

  it("unknown create first queries its receipt, recovers the real ID, and never re-POSTs a saved request", async () => {
    const storage = memoryStorage(), saved = view("created-server-id");
    const request = requestMock((path, init) => {
      if (init?.method) throw new PreparationRequestError("连接结果未知", null, "connection_unknown", true);
      if (path.startsWith("?operationKey=")) return { found: true, id: saved.id, deleted: false, view: saved };
      return { preparations: [saved], availableSources: [] };
    });
    const a = make(request, storage); a.writeDraft(null, { input: "我的第一句话", leftScroll: 40 });
    await expect(a.send({ operationKey: "create-once", text: "我的第一句话" })).rejects.toMatchObject({ code: "unknown_result" });
    expect(a.getSnapshot().currentDiscussionId).toBeNull();
    await a.retryOperation("create-once");
    expect(a.getSnapshot().currentDiscussionId).toBe(saved.id);
    expect(a.readDraft(saved.id).leftScroll).toBe(40);
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(request.mock.calls.some(([path]) => path === "?operationKey=create-once")).toBe(true);
  });

  it("moves a first-send UI draft into the relationship returned by the server, without creating another relationship", async () => {
    const storage = memoryStorage(), saved = view("first-discussion", { relationshipId: "created-relationship" });
    const request = requestMock((_path, init) => init?.method ? { view: saved } : { preparations: [saved], availableSources: [] });
    const a = make(request, storage, { relationshipId: "", relationshipStatus: "none" });
    const oldKey = a.storageKey;
    a.writeDraft(null, { input: "接下来还想说的草稿", inputSelection: [3, 3] });
    await a.send({ operationKey: "first-send", text: "今天有点紧张" });
    expect(a.storageKey.endsWith(":created-relationship")).toBe(true);
    expect(storage.values.has(oldKey)).toBe(false);
    a.dispose(); const b = make(request, storage, { relationshipId: "created-relationship" }); await b.load();
    expect(b.readDraft(saved.id)).toMatchObject({ input: "接下来还想说的草稿", inputSelection: [3, 3] });
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("an uncommitted unknown operation retries the exact body/key, including after refresh", async () => {
    const storage = memoryStorage(), original = view();
    let attempts = 0;
    const request = requestMock((path, init) => {
      if (path.startsWith("?operationKey=")) return { found: false };
      if (init?.method) { attempts++; if (attempts === 1) throw new PreparationRequestError("未知", null, "connection_unknown", true); return { view: { ...original, version: 3 } }; }
      return { preparations: [original], availableSources: [] };
    });
    const a = make(request, storage); await a.load();
    await expect(a.mutate(original.id, { operationKey: "same-key", expectedVersion: 2, kind: "remove", itemId: "item-a" })).rejects.toMatchObject({ code: "unknown_result" });
    a.dispose();
    const b = make(request, storage); await b.load(); await b.retryOperation("same-key");
    const writes = request.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(writes).toHaveLength(2); expect(writes[0][1]?.body).toBe(writes[1][1]?.body);
  });

  it.each(["另一句", "第一句"])("keeps a new revision (%s) distinct from a missing receipt and replays only on request", async text => {
    const storage = memoryStorage(), saved = view();
    const request = requestMock((path, init) => {
      if (path.startsWith("?")) return { found: false };
      if (!init?.method) return { preparations: [], availableSources: [] };
      if (request.mock.calls.length === 1) throw new PreparationRequestError("断线", null, "unknown", true);
      return { view: saved };
    });
    const a = make(request, storage);
    a.writeDraft(null, { input: "第一句" });
    const first = expect(a.send({ operationKey: "A", text: "第一句" }, a.readDraft(null))).rejects.toMatchObject({ code: "unknown_result" });
    expect(a.getSnapshot().operations.A?.input).toBe("第一句");
    expect(a.readDraft(null).input).toBe("");
    a.writeDraft(null, { input: text, inputSelection: [1, 2] });
    await first;
    await expect(a.reconcile("A")).resolves.toBeNull();
    await expect(a.send({ operationKey: "B", text }, a.readDraft(null))).rejects.toMatchObject({ operationKey: "A" });
    await expect(a.reconcile("B")).rejects.toMatchObject({ code: "unavailable" });
    expect(a.readDraft(null).input).toBe(text);
    expect(request.mock.calls.filter(([, init]) => init?.method)).toHaveLength(1);
    a.dispose();
    const b = make(request, storage); await b.load();
    await Promise.all([b.retryOperation("A"), b.retryOperation("A")]);
    const writes = request.mock.calls.filter(([, init]) => init?.method);
    expect(writes).toHaveLength(2);
    expect(writes[0][1]?.body).toEqual(writes[1][1]?.body);
    expect(b.readDraft(saved.id)).toMatchObject({ input: text, inputSelection: [1, 2] });
    expect(b.hasPendingOperation(saved.id)).toBe(false);
  });

  it("persists both texts on direct rejection while typing, even if they look identical", async () => {
    const storage = memoryStorage(), saved = view(), response = deferred<unknown>();
    const request = requestMock((_path, init) => init?.method ? response.promise : {preparations:[saved],availableSources:[]});
    const a = make(request, storage); await a.load();
    a.writeDraft(saved.id, {input:"相同的句子", feedback:true});
    const sent = a.send({operationKey:"original",discussionId:saved.id,text:"相同的句子",kind:"feedback"}, a.readDraft(saved.id));
    a.writeDraft(saved.id, {input:"相同的句子", feedback:false});
    response.reject(new PreparationRequestError("版本冲突",409,"version_conflict",false));
    await expect(sent).rejects.toMatchObject({code:"conflict"});
    a.dispose();
    const b = make(request,storage); await b.load();
    expect(b.readDraft(saved.id)).toMatchObject({ input:"相同的句子",feedback:false,unsent:[{input:"相同的句子",feedback:true}] });
    expect(b.hasPendingOperation(saved.id)).toBe(false);
    expect(request.mock.calls.filter(([,init])=>init?.method)).toHaveLength(1);
  });

  it("retains a rejected previous turn beside a new draft across reload and later sends, without replaying it", async () => {
    const storage = memoryStorage(), saved = view();
    let writes = 0;
    const request = requestMock((path, init) => {
      if (path.startsWith("?")) return { found: false };
      if (!init?.method) return path ? { view: saved } : { preparations: [saved], availableSources: [] };
      if (++writes === 1) throw new PreparationRequestError("断线", null, "unknown", true);
      if (writes === 2) throw new PreparationRequestError("版本冲突", 409, "version_conflict", false);
      return { view: { ...saved, version: 4 } };
    });
    const a = make(request, storage); await a.load();
    a.writeDraft(saved.id, { input: "上一句", feedback: true });
    const turn = { discussionId: saved.id, operationKey: "turn-A", text: "上一句", kind: "feedback" as const };
    await expect(a.send(turn, a.readDraft(saved.id))).rejects.toMatchObject({ code: "unknown_result" });
    a.writeDraft(saved.id, { input: "新一句", inputSelection: [1, 2] });
    saved.version++;
    await expect(a.retryOperation("turn-A")).rejects.toMatchObject({ code: "conflict" });
    expect(a.hasPendingOperation(saved.id)).toBe(false);
    a.dispose();
    const b = make(request, storage); await b.load();
    const unsent = [{ input: "上一句", feedback: true }];
    expect(b.readDraft(saved.id)).toMatchObject({ input: "新一句", inputSelection: [1, 2], unsent });
    expect(writes).toBe(2);
    await expect(b.retryOperation("turn-A")).rejects.toMatchObject({ code: "unavailable" });
    await b.send({ discussionId: saved.id, operationKey: "turn-B", text: "新一句" }, b.readDraft(saved.id));
    b.dispose();
    const c = make(request, storage); await c.load();
    expect(c.readDraft(saved.id)).toMatchObject({ input: "", unsent });
    expect(writes).toBe(3);
    expect(make(request, storage, { accountId: "account-b" }).readDraft(saved.id)).toEqual({});
    c.logout();
    expect(make(request, storage).readDraft(saved.id)).toEqual({});
  });

  it("recovers a new account's temporary draft even when the relationship already exists on reload", async () => {
    const storage = memoryStorage(), saved = view("new");
    const request = requestMock((path, init) => {
      if (init?.method) throw new PreparationRequestError("丢回执", null, "unknown", true);
      return path ? { found: true, id: saved.id, deleted: false, view: saved } : { preparations: [saved], availableSources: [] };
    });
    const a = make(request, storage, { relationshipId: "" });
    await expect(a.send({ operationKey: "A", text: "第一句" })).rejects.toMatchObject({ code: "unknown_result" });
    a.writeDraft(null, { input: "第二句" }); a.dispose();
    const b = make(request, storage); await b.load();
    expect(b.readDraft(saved.id).input).toBe("第二句");
    expect(b.hasPendingOperation(null)).toBe(false);
    expect(storage.values.has(a.storageKey)).toBe(false);
  });

  it("keeps the editable draft on quota failure and clears its warning only after a successful write", async () => {
    const storage = memoryStorage(), write = storage.setItem, a = make(requestMock(() => null), storage);
    storage.setItem = () => { throw new DOMException("quota", "QuotaExceededError"); };
    a.writeDraft(null, { input: "还没送出" });
    expect(a.getSnapshot().storageError).toBe(true);
    expect(a.readDraft(null).input).toBe("还没送出");
    storage.setItem = write;
    a.writeDraft(null, { input: "可以保存" });
    expect(a.getSnapshot().storageError).toBe(false);
    expect(make(requestMock(() => null), storage).readDraft(null).input).toBe("可以保存");
  });

  it("does not downgrade the reviewed base to a late detail response or rebase without confirmation", async () => {
    let current = view(), read = deferred<{ view: PreparationView }>();
    const a = make(requestMock(path => path ? read.promise : { preparations: [current], availableSources: [] }));
    await a.load(); a.writeDraft(current.id, { editingId: "item-a", editText: "四点" });
    const five = { ...current, version: 3, items: [{ ...current.items[0], text: "五点" }] };
    const checking = a.reviewEdit!(current.id, "item-a");
    current = { ...current, version: 4, items: [{ ...current.items[0], text: "六点" }] };
    await a.load(); read.resolve({ view: five });
    expect((await checking).items[0].text).toBe("六点");
    await expect(a.mutate(current.id, { operationKey: "early", kind: "edit", itemId: "item-a", expectedVersion: 4, text: "四点" })).rejects.toMatchObject({ code: "conflict" });
    expect(a.readDraft(current.id).editText).toBe("四点");
  });

  it("a fresh retry click first re-reads a successful edit receipt instead of writing the same change twice", async () => {
    const original = view(), final = view("discussion-a", { version: 3, items: [{ ...view().items[0], text: "修改后的文字" }] });
    const request = requestMock((path, init) => {
      if (path.startsWith("?operationKey=")) return { found: true, id: final.id, deleted: false, view: final };
      if (init?.method) throw new PreparationRequestError("响应丢失", null, "connection_unknown", true);
      return { preparations: [original], availableSources: [] };
    });
    const a = make(request); await a.load();
    const input = { expectedVersion: 2, kind: "edit" as const, itemId: "item-a", text: "修改后的文字" };
    await expect(a.mutate(original.id, { ...input, operationKey: "original-save" })).rejects.toMatchObject({ code: "unknown_result" });
    expect(await a.mutate(original.id, { ...input, operationKey: "second-click" })).toEqual(final);
    expect(request.mock.calls.filter(([, init]) => init?.method)).toHaveLength(1);
  });

  it("recovers a failed suggestion from history without resending its text or consuming the next draft", async () => {
    const failed = view("discussion-a", { generationStatus:"failed", generationMessage:"还没生成可留下的建议。",
      messages:[{id:"user-opener",role:"user",kind:"message",text:"给我一句开场白。",sources:[],origin:"user_reflection",createdAt:"2026-11-25"}],
      events:[{id:"stop",kind:"generation_stopped",text:"还没生成可留下的建议。",createdAt:"2026-11-25",ordinal:1,
        data:{failureCode:"missing_suggestions",messageId:"user-opener"}}],items:[] });
    const saved = view(failed.id,{version:4,messages:[...failed.messages,...view().messages]});
    const request = requestMock((_path,init)=> init?.method ? {view:saved} : {preparations:[failed],availableSources:[]});
    const adapter=make(request); await adapter.load();
    adapter.writeDraft(failed.id,{input:"下一题还在写",inputSelection:[1,3]});
    const action={retryMessageId:"user-opener",expectedVersion:failed.version};
    const trigger=Object.values(adapter.getSnapshot().operations)[0].key;
    await Promise.all([adapter.retryOperation(trigger,action),adapter.retryOperation(trigger,action)]);
    const writes=request.mock.calls.filter(([,init])=>init?.method);
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toBe("/discussion-a/turns");
    expect(JSON.parse(writes[0][1]!.body as string)).toEqual({...action,operationKey:"retry:user-opener:2"});
    expect(adapter.getDiscussion(failed.id)).toEqual(saved);
    expect(adapter.readDraft(failed.id)).toMatchObject({input:"下一题还在写",inputSelection:[1,3]});
  });
  it("loads full text through the formal record callback and ignores a withdrawn source's late load", async () => {
    const source = { id: "source-z", interactionId: "record-z", recordingDate: "2026-11-16", quote: "我们先去看看。", speakerRole: "self" as const,
      origin: "direct_conversation" as const, valid: true, href: "/date-companion/a/recap?interaction=record-z&segment=segment-z", fingerprint: "original" };
    let saved = view("discussion-a", { items: [{ ...view().items[0], sources: [source] }] });
    const response = deferred<import("@/components/date-companion/prepare-notebook/model").PreviewRecord>();
    const a = make(requestMock(() => ({ preparations: [saved], availableSources: [] })), memoryStorage(), { readRecord: () => response.promise });
    await a.load(); const loading = a.loadRecord(source);
    saved = { ...saved, items: [{ ...saved.items[0], sources: [{ ...source, valid: false, href: "", quote: "" }] }] }; await a.load();
    response.resolve({ id: source.interactionId, title: "真实记录", date: source.recordingDate, fullTranscript: true,
      sources: [source], segments: [{ id: "segment-z", speaker: "我", time: "14:32", text: source.quote }] });
    expect(await loading).toBeNull(); expect(a.getSnapshot().availableSources.every(record => !record.fullTranscript)).toBe(true);
  });

  it("deduplicates double-clicks and a late reply cannot change another discussion's selection or draft", async () => {
    const response = deferred<{ view: PreparationView }>(), a = make(requestMock(() => response.promise));
    a.writeDraft(null, { input: "初次发送" });
    const input = { operationKey: "same-click", text: "初次发送" };
    const first = a.send(input), second = a.send(input); await Promise.resolve();
    a.setCurrentDiscussion("discussion-b"); a.writeDraft("discussion-b", { input: "另一段的草稿" });
    response.resolve({ view: view("discussion-created") }); await Promise.all([first, second]);
    expect(a.getSnapshot().currentDiscussionId).toBe("discussion-b");
    expect(a.readDraft("discussion-b").input).toBe("另一段的草稿");
    expect(a.getDiscussion("discussion-created")?.id).toBe("discussion-created");
    expect(a.getSnapshot().operations["same-click"].attempts).toBe(1);
  });

  it("a known generation failure does not claim another generation when the same operation is re-read", async () => {
    const failed = view("discussion-a", { generationStatus: "failed", generationMessage: "消息已留下，回复暂未完成。" });
    const request = requestMock(() => ({ view: failed })), a = make(request);
    await expect(a.send({ discussionId: failed.id, expectedVersion: 1, operationKey: "generation-a", text: "想聊聊" })).rejects.toMatchObject({ code: "reply_failed" });
    await expect(a.retryOperation("generation-a")).rejects.toMatchObject({ code: "reply_failed" });
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(a.getDiscussion(failed.id)?.generationStatus).toBe("failed");
  });

  it("keeps source provenance and omits invented times; a withdrawn source cannot return from a material cache", async () => {
    const source = { id: "source-z", interactionId: "record-z", recordingDate: "2026-11-16", quote: "这次先去看画。", speakerRole: "self" as const,
      origin: "direct_conversation" as const, valid: true, href: "/date-companion/a/recap?interaction=record-z&segment=segment-z", fingerprint: "actual-fingerprint" };
    let saved = view("discussion-a", { items: [{ ...view().items[0], sources: [source] }] });
    const a = make(requestMock(() => ({ preparations: [saved], availableSources: [{ id: "record-z", title: "另一场见面", recordingDate: "2026-11-16" }] })));
    await a.load();
    const record = a.getSnapshot().availableSources[0];
    expect(record.segments).toEqual([{ id: "segment-z", speaker: "我", text: source.quote, time: "" }]); expect(record.fullTranscript).toBe(false);
    a.updateMaterials({ records: [record] });
    saved = { ...saved, items: [{ ...saved.items[0], sources: [{ ...source, valid: false, quote: "", href: "" }] }] };
    await a.load(); expect(a.getSnapshot().availableSources[0].sources).toEqual([]); expect(a.getSnapshot().availableSources[0].segments).toEqual([]);
  });

  it("another discussion cannot revive the active discussion's withdrawn source with the same canonical ID", async () => {
    const source = { id: "shared-evidence", interactionId: "record-shared", recordingDate: "2026-11-16", quote: "原话属于这场记录。",
      origin: "direct_conversation" as const, valid: true, href: "/date-companion/a/recap?interaction=record-shared&segment=segment-shared", fingerprint: "kept" };
    const active = view("discussion-a", { items: [{ ...view().items[0], sources: [{ ...source, valid: false, href: "", quote: "" }] }] });
    const other = view("discussion-b", { items: [{ ...view().items[0], sources: [source] }] });
    const a = make(requestMock(() => ({ preparations: [active, other], availableSources: [{ id: source.interactionId, title: "正式记录", recordingDate: source.recordingDate }] })), memoryStorage(), { initialDiscussionId: active.id });
    await a.load(); expect(a.getSnapshot().availableSources[0].sources).toEqual([]);
    a.setCurrentDiscussion(other.id); expect(a.getSnapshot().availableSources[0].sources[0].quote).toBe(source.quote);
    a.setCurrentDiscussion(active.id); expect(a.getSnapshot().availableSources[0].sources).toEqual([]);
  });

  it("keeps formally admitted past clues readable independently of this discussion's withdrawn reference grant", async () => {
    const source = { id: "shared-evidence", interactionId: "record-shared", recordingDate: "2026-11-16", quote: "原话属于这场记录。",
      origin: "direct_conversation" as const, valid: true, href: "/date-companion/a/recap?interaction=record-shared&segment=segment-shared", fingerprint: "past-clue" };
    const record = { id: source.interactionId, title: "来源记录", date: source.recordingDate, sources: [source], fullTranscript: true,
      segments: [{ id: "segment-shared", speaker: "我", text: source.quote, time: "1:30" }] };
    const active = view("discussion-a", { items: [{ ...view().items[0], sources: [{ ...source, valid: false, quote: "", href: "", fingerprint: "discussion-grant" }] }] });
    const readRecord = vi.fn(async () => record);
    const a = make(requestMock(() => ({ preparations: [active], availableSources: [] })), memoryStorage(), { readRecord,
      materials: { records: [record], clues: [{ id: "clue-a", group: "recent", text: "已获原页面准入的事实", sources: [source] }] } });
    await a.load(); expect(await a.loadRecord(source)).toEqual(record);
    expect(readRecord).toHaveBeenCalledExactlyOnceWith(source);
    expect(a.getDiscussion(active.id)?.items[0].sources[0]).toMatchObject({ valid: false, quote: "", href: "" });
  });

  it("does not restore a deleted discussion or its full transcript from late reads", async () => {
    const saved = view("a");
    const source = { id: "bound", interactionId: "record", recordingDate: "2026-12-13", quote: "old",
      origin: "direct_conversation" as const, valid: true, href: "/recap", fingerprint: "old" };
    saved.items[0].sources = [source];
    const catalog = { preparations: [saved], availableSources: [] };
    const directory = deferred<typeof catalog>(), record = deferred<import("@/components/date-companion/prepare-notebook/model").PreviewRecord>();
    let initial = true;
    const adapter = make(requestMock((_path, init) => {
      if (init?.method === "DELETE") return { deleted: true };
      if (!initial) return directory.promise;
      initial = false;
      return catalog;
    }), memoryStorage(), { readRecord: () => record.promise });
    await adapter.load();
    const text = adapter.loadRecord(source), old = adapter.load();
    await adapter.removeDiscussion("a", { operationKey: "delete-a", expectedVersion: 2 });
    record.resolve({ id: "record", title: "record", date: source.recordingDate, sources: [source], fullTranscript: true, segments: [] });
    expect(await text).toBeNull();
    directory.resolve(catalog);
    await old;
    expect(adapter.getDiscussion("a")).toBeNull();
    expect(adapter.getSnapshot().availableSources).toEqual([]);
  });

  it("isolates accounts, relations and discussion drafts, and clears deleted discussion UI data", async () => {
    const storage = memoryStorage(), saved = view();
    const request = requestMock((_path, init) => init?.method === "DELETE" ? { deleted: true } : { preparations: [saved], availableSources: [] });
    const a = make(request, storage); await a.load(); a.setCurrentDiscussion(saved.id);
    a.writeDraft(saved.id, { input: "私有草稿", editingId: "item-a", editText: "未保存编辑" });
    expect(make(request, storage, { accountId: "account-b" }).readDraft(saved.id)).toEqual({});
    expect(make(request, storage, { relationshipId: "relationship-b" }).readDraft(saved.id)).toEqual({});
    expect(a.readDraft(null)).toEqual({});
    await a.removeDiscussion(saved.id, { operationKey: "delete-a", expectedVersion: 2 });
    expect(a.readDraft(saved.id)).toEqual({}); expect(a.getDiscussion(saved.id)).toBeNull();
    a.writeDraft(saved.id, { input: "late draft" }); expect(a.readDraft(saved.id)).toEqual({});
    a.logout(); expect(storage.values.has(a.storageKey)).toBe(false);
  });

  it("does not expose another relationship's catalog or authenticated failure as an empty success", async () => {
    const a = make(requestMock(() => ({ preparations: [view("other", { relationshipId: "relation-other" })], availableSources: [] })));
    await expect(a.load()).rejects.toMatchObject({ code: "unavailable" }); expect(a.getSnapshot().discussions).toEqual([]);
    const b = make(requestMock(() => { throw new PreparationRequestError("登录已过期", 401, "unauthorized"); }));
    b.writeDraft(null, { input: "未发送" }); await expect(b.load()).rejects.toMatchObject({ status: 401 });
    expect(b.getSnapshot().loggedOut).toBe(true); expect(b.readDraft(null)).toEqual({});
  });

  it("hides the editor on a passive 401 without treating it as confirmed logout", async () => {
    const storage = memoryStorage(), request = requestMock((path, init) => {
      if (init?.method) throw new PreparationRequestError("断线", null, "unknown", true);
      if (path) throw new PreparationRequestError("登录已过期", 401, "unauthorized");
      return { preparations: [], availableSources: [] };
    });
    const a = make(request, storage);
    await expect(a.send({ operationKey: "A", text: "第一句" })).rejects.toMatchObject({ code: "unknown_result" });
    a.writeDraft(null, { input: "第二句" });
    await expect(a.reconcile("A")).rejects.toMatchObject({ status: 401 });
    expect(a.getSnapshot()).toMatchObject({ loggedOut: true, discussions: [], operations: {}, drafts: {} });
    expect(a.readDraft(null)).toEqual({});
    const b = make(request, storage);
    expect(b.readDraft(null).input).toBe("第二句");
    expect(b.hasPendingOperation(null)).toBe(true);
    b.logout();
    expect(make(request, storage).readDraft(null)).toEqual({});
  });

  it("does not treat an unchanged detail response after a conflict as the new version", async () => {
    const saved = view();
    const a = make(requestMock(path => path ? { view: saved } : { preparations: [saved], availableSources: [] }));
    await a.load(); a.writeDraft(saved.id, { editingId: "item-a", editText: "四点" });
    await expect(a.reviewEdit!(saved.id, "item-a")).rejects.toMatchObject({ code: "read_failed" });
    expect(a.readDraft(saved.id).editText).toBe("四点");
  });

  it("preserves unsaved editor text on version conflict, and refuses to silently overwrite a newer server version", async () => {
    let saved = view(); const request = requestMock(() => ({ preparations: [saved], availableSources: [] }));
    const a = make(request); await a.load(); a.writeDraft(saved.id, { editingId: "item-a", editText: "还在修改", editSelection: [1, 3] });
    saved = { ...saved, version: 3 }; await a.load();
    await expect(a.mutate(saved.id, { operationKey: "stale-edit", expectedVersion: 3, kind: "edit", itemId: "item-a", text: "还在修改" })).rejects.toMatchObject({ code: "conflict" });
    expect(a.readDraft(saved.id)).toMatchObject({ editText: "还在修改", editSelection: [1, 3] });
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("resumes an explicitly reviewed edit with the fresh version and intact draft selection, without saving", async () => {
    let saved = view();
    const request = requestMock((path, init) => init?.method ? { view: { ...saved, version: saved.version + 1, items: [{ ...saved.items[0], text: JSON.parse(init.body as string).text }] } }
      : path ? { view: saved } : { preparations: [saved], availableSources: [] });
    const a = make(request); await a.load();
    a.writeDraft(saved.id, { editingId: "item-a", editText: "保留我的新措辞", editSelection: [2, 5], leftScroll: 89 });
    saved = { ...saved, version: 3, items: [{ ...saved.items[0], text: "另一处刚保存的文字" }] };
    await a.load();
    await expect(a.mutate(saved.id, { operationKey: "old-base", expectedVersion: 3, kind: "edit", itemId: "item-a", text: "保留我的新措辞" })).rejects.toMatchObject({ code: "conflict" });
    await a.resumeEditingAfterReview(saved.id, "item-a");
    expect(a.readDraft(saved.id)).toMatchObject({ editText: "保留我的新措辞", editSelection: [2, 5], leftScroll: 89 });
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
    await a.mutate(saved.id, { operationKey: "explicit-save", expectedVersion: 3, kind: "edit", itemId: "item-a", text: "保留我的新措辞" });
    expect(a.getDiscussion(saved.id)?.items[0]).toMatchObject({ text: "保留我的新措辞", status: "suggested" });
  });

  it("requires another review if the server wording changed again during conflict recovery", async () => {
    let saved = view(); const request = requestMock(path => path ? { view: saved } : { preparations: [saved], availableSources: [] });
    const a = make(request); await a.load(); a.writeDraft(saved.id, { editingId: "item-a", editText: "我的未保存文字", editSelection: [1, 4] });
    saved = { ...saved, version: 3, items: [{ ...saved.items[0], text: "刚刚又更新了" }] };
    await expect(a.resumeEditingAfterReview(saved.id, "item-a")).rejects.toMatchObject({ code: "conflict" });
    expect(a.getDiscussion(saved.id)?.items[0].text).toBe("刚刚又更新了");
    expect(a.readDraft(saved.id)).toMatchObject({ editText: "我的未保存文字", editSelection: [1, 4] });
    await expect(a.resumeEditingAfterReview(saved.id, "item-a")).resolves.toMatchObject({ version: 3 });
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it.each(["removed", "invalid", "missing"] as const)("does not resume a %s item after the formal re-read", async kind => {
    let saved = view(); const request = requestMock(path => path ? { view: saved } : { preparations: [saved], availableSources: [] });
    const a = make(request); await a.load(); a.writeDraft(saved.id, { editingId: "item-a", editText: "不能自动丢掉的草稿", editSelection: [1, 3] });
    saved = { ...saved, version: 3, items: kind === "missing" ? [] : [{ ...saved.items[0], status: kind === "removed" ? "removed" : "suggested",
      sources: kind === "invalid" ? [{ id: "invalid", interactionId: "record", recordingDate: "2026-11-17", quote: "", href: "", valid: false, origin: "direct_conversation", fingerprint: "old" }] : [] }] };
    await expect(a.resumeEditingAfterReview(saved.id, "item-a")).rejects.toMatchObject({ code: "unavailable" });
    expect(a.readDraft(saved.id)).toMatchObject({ editText: "不能自动丢掉的草稿", editSelection: [1, 3] });
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("cancel waiting preserves the unknown request and recovers its persisted result by GET", async () => {
    const saved = view(), request = requestMock((path, init) => {
      if (path.startsWith("?operationKey=")) return { found: true, id: saved.id, deleted: false, view: saved };
      return new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new PreparationRequestError("已停止等待", null, "wait_cancelled", true)), { once: true }));
    });
    const a = make(request), sent = a.send({ discussionId: saved.id, expectedVersion: 1, operationKey: "cancel-a", text: "已经发送的消息" });
    await vi.waitFor(() => expect(a.getSnapshot().operations["cancel-a"]?.status).toBe("running"));
    a.cancelWait("cancel-a"); await expect(sent).rejects.toMatchObject({ code: "cancelled" });
    await a.reconcile("cancel-a"); expect(a.getDiscussion(saved.id)).toEqual(saved);
    expect(request.mock.calls.filter(([, init]) => init?.method)).toHaveLength(1);
  });
});

describe("preparation HTTP error information", () => {
  it("retains structured failure and unknown transport information for old and new clients", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: "version_conflict" }), { status: 409 }))
      .mockRejectedValueOnce(new Error("offline")));
    await expect(preparationRequest()).rejects.toMatchObject({ status: 409, versionConflict: true, uncertain: false });
    await expect(preparationRequest()).rejects.toMatchObject({ status: null, uncertain: true });
    vi.unstubAllGlobals();
  });
});
