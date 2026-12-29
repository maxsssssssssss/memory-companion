import type { PreparationSource, PreparationView } from "@/lib/domain/date-companion-preparation";
import type { PreviewAdapter, PreviewClue, PreviewDraft, PreviewMutation, PreviewOperation, PreviewRecord, PreviewSendInput, PreviewSnapshot, PreviewStorage } from "@/components/date-companion/prepare-notebook/model";
import { PreviewError } from "@/components/date-companion/prepare-notebook/model";
import { preparationRequest, PreparationRequestError, type PreparationCatalog } from "./date-companion-preparation-api";
import { loginFence, pendingLogoutReceipt, recheckThisDocument, sessionGeneration } from "./session-change";
import { FORMAL_NOTEBOOK_DRAFT_NAMESPACE, notebookWriterKey } from "./date-companion-notebook-storage";

export { clearFormalNotebookDraftsForAccount, FORMAL_NOTEBOOK_DRAFT_NAMESPACE } from "./date-companion-notebook-storage";
export type FormalNotebookRecord = PreviewRecord & { reviewAvailable?: boolean };
export type FormalNotebookMaterials = { withheldInteractionIds?: readonly string[]; records?: FormalNotebookRecord[]; clues?: PreviewClue[];
  status?: PreviewSnapshot["materialsStatus"]; error?: string | null };
type Request = typeof preparationRequest;
type Receipt = { found: false } | { found: true; id: string; deleted: true } | { found: true; id: string; deleted: false; view: PreparationView };
type Pending = {
  key: string; path: string; method: "POST" | "PATCH" | "DELETE";
  body: Record<string, unknown>; discussionId: string | null;
  kind: PreviewOperation["kind"]; input: string; attempts: number;
  composerId?: string;
  status: "running" | "unknown" | "cancelled"; reconciled?: boolean;
};
type LocalState = { schema: 1; writer?: string | null; drafts: Record<string, PreviewDraft>; editVersions: Record<string, number>; pending: Record<string, Pending> };

// A catalog read, cursor movement or receipt in a second tab must not
// replace another editor's text or pending operations with an old snapshot.
function mergeChanges<T extends object>(stored: T, previous: T, current: T): T {
  const result = { ...stored };
  for (const key of new Set([...Object.keys(previous), ...Object.keys(current)] as (keyof T)[])) {
    if (JSON.stringify(previous[key]) === JSON.stringify(current[key])) continue;
    if (current[key] === undefined) delete result[key];
    else result[key] = current[key];
  }
  return result;
}

function localRevision() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
}

type LocalEdit = NonNullable<PreviewDraft["savedEdits"]>[number];
type LocalMessage = NonNullable<PreviewDraft["unsent"]>[number];

function messageOf(draft: PreviewDraft): LocalMessage {
  return { inputRevision: draft.inputRevision, continuationOf: draft.continuationOf,
    input: draft.input ?? "", feedback: !!draft.feedback, inputSelection: draft.inputSelection,
    scope: draft.scope, allowRetained: draft.allowRetained };
}

function editOf(draft: PreviewDraft, version?: number): LocalEdit | undefined {
  return draft.editingId ? { editRevision: draft.editRevision, editingId: draft.editingId, editText: draft.editText ?? "",
    editSelection: draft.editSelection, version: version ?? 0 } : undefined;
}

// Caret movement alone never takes ownership of a different tab's text.
function sameMessage(a: LocalMessage, b: LocalMessage) {
  return a.inputRevision === b.inputRevision && a.continuationOf === b.continuationOf &&
    a.input === b.input && a.feedback === b.feedback && !!a.allowRetained === !!b.allowRetained &&
    JSON.stringify(a.scope ?? []) === JSON.stringify(b.scope ?? []);
}

function sameEdit(a?: LocalEdit, b?: LocalEdit) {
  return a?.editRevision === b?.editRevision && a?.editingId === b?.editingId && a?.editText === b?.editText && a?.version === b?.version;
}

// Apply this tab's explicit additions and removals only. A peer can have
// picked up a copy or parked another draft since our last local change.
function mergeCopies<T>(same: (a: T, b: T) => boolean, stored: T[] = [], prior: T[] = [], current: T[] = []) {
  const copies = [...stored], added = [...current];
  for (const old of prior) {
    const unchanged = added.findIndex(value => same(value, old));
    if (unchanged >= 0) added.splice(unchanged, 1);
    else {
      const removed = copies.findIndex(value => same(value, old));
      if (removed >= 0) copies.splice(removed, 1);
    }
  }
  return [...copies, ...added];
}

// An editor already open in another tab can write while the first POST
// is outstanding. Its text isn't a continuation, even with identical scopes.
function hasOtherCreate(source: LocalState, known: LocalState) {
  return Object.values(source.pending).some(op => op.kind === "send" && !op.discussionId && !known.pending[op.key]);
}

// A peer may have recovered the create while this tab was still typing.
// Follow the local composer to its confirmed destination. Only replace the
// exact previous revision. A peer's subsequent edits stay independently usable.
function writeLateContinuation(target: PreviewDraft, before: LocalMessage, incoming: LocalMessage): PreviewDraft {
  const { input, feedback, inputSelection, inputRevision } = incoming;
  const next = { input, feedback, inputSelection, inputRevision };
  const unsent = [...target.unsent ?? []];
  const index = before.inputRevision ? unsent.findIndex(copy => copy.inputRevision === before.inputRevision) : -1;
  if (index >= 0) {
    unsent.splice(index, 1, ...input ? [next] : []);
    return { ...target, unsent };
  }
  if (!target.input || before.inputRevision && target.inputRevision === before.inputRevision) return { ...target, ...next };
  return input ? { ...target, unsent:[...unsent, next] } : target;
}

function mergeNotebookWrites(stored: LocalState, previous: LocalState, current: LocalState): LocalState {
  const drafts = mergeChanges(stored.drafts, previous.drafts, current.drafts);
  const editVersions = { ...stored.editVersions };
  for (const key of Object.keys(previous.drafts)) {
    if (current.drafts[key]) continue;
    delete editVersions[key];
    if (key === ownDraftKey(null) && stored.drafts[key] &&
        JSON.stringify(stored.drafts[key]) !== JSON.stringify(previous.drafts[key])) drafts[key] = stored.drafts[key];
  }
  for (const [key, draft] of Object.entries(current.drafts)) {
    const other = stored.drafts[key] ?? {}, prior = previous.drafts[key] ?? {};
    if (drafts[key] !== draft && previous.editVersions[key] === current.editVersions[key]) continue;
    const next = mergeChanges(other, prior, draft);

    // A message and its purpose, selection and consented sources travel
    // together, including when a displaced draft is manually restored.
    const before = messageOf(prior), peer = messageOf(other), incoming = messageOf(draft);
    const changed = !sameMessage(before, incoming), competing = !sameMessage(before, peer);
    let unsent = mergeCopies(sameMessage, other.unsent, prior.unsent, draft.unsent);
    if (changed && before.input) unsent = unsent.filter(copy => !copy.displaced || !sameMessage(copy, before));
    const owner = incoming.continuationOf ?? before.continuationOf;
    const bound = key === ownDraftKey(null) && owner &&
      Object.keys(drafts).find(name => name.startsWith("discussion:") && drafts[name].boundComposer === owner);
    const destination = incoming.continuationOf && bound;
    if (destination && changed) drafts[destination] = writeLateContinuation(drafts[destination], before, incoming);
    if (bound && !incoming.continuationOf && before.inputRevision) {
      // Explicitly selecting sources detaches this text from a first send.
      // A peer may already have moved it. Remove only that exact revision,
      // leaving independent edits (even when the wording matches) alone.
      const target = drafts[bound];
      const retained = target.unsent?.filter(copy => copy.inputRevision !== before.inputRevision);
      drafts[bound] = target.inputRevision === before.inputRevision
        ? { ...target, input:"", feedback:false, inputSelection:[0,0], inputRevision:undefined, unsent:retained }
        : { ...target, unsent:retained };
    }
    if (destination || competing && (!changed || (!incoming.input && peer.input))) {
      Object.assign(next, peer, { separateNew:other.separateNew });
      if (key === ownDraftKey(null) && !peer.continuationOf && peer.input && hasOtherCreate(current, previous)) next.separateNew = true;
    } else if (changed) {
      if (competing && peer.input && !sameMessage(peer, incoming)) unsent.push({ ...peer, displaced:true });
      Object.assign(next, incoming, { separateNew:draft.separateNew });
      if (key === ownDraftKey(null) && !incoming.continuationOf && incoming.input && hasOtherCreate(stored, current)) next.separateNew = true;
    }
    if (unsent.length || next.unsent) next.unsent = unsent;

    // A different editor can be on another item at the very same server
    // version. Never apply a text-only change to its item or base version.
    const oldEdit = editOf(prior, previous.editVersions[key]);
    const peerEdit = editOf(other, stored.editVersions[key]);
    const localEdit = editOf(draft, current.editVersions[key]);
    const writing = !sameEdit(oldEdit, localEdit), displaced = !sameEdit(oldEdit, peerEdit);
    let saved = mergeCopies<LocalEdit>(sameEdit, other.savedEdits, prior.savedEdits, draft.savedEdits);
    if (writing && oldEdit) saved = saved.filter(copy => !sameEdit(copy, oldEdit));
    if (displaced && (!writing || (!localEdit && peerEdit))) {
      next.editRevision = other.editRevision;
      next.editingId = other.editingId;
      next.editText = other.editText;
      next.editSelection = other.editSelection;
    } else if (writing) {
      if (displaced && peerEdit && !sameEdit(peerEdit, localEdit)) saved.push(peerEdit);
      next.editRevision = draft.editRevision;
      next.editingId = draft.editingId;
      next.editText = draft.editText;
      next.editSelection = draft.editSelection;
      if (localEdit) editVersions[key] = localEdit.version;
      else delete editVersions[key];
    }
    if (saved.length || next.savedEdits) next.savedEdits = saved;
    drafts[key] = next;
  }
  return { schema: 1, drafts, editVersions, pending: mergeChanges(stored.pending, previous.pending, current.pending) };
}


type FirstReceipt = { pending: Pending; id: string | null };

// Settle against the latest merged snapshot. Either the visible input or a
// parked copy can belong to this POST. Never transfer another create's text
// or reuse the first request's grant for an unrelated new discussion.
function settleFirst(drafts: LocalState["drafts"], { pending, id }: FirstReceipt) {
  const fresh = ownDraftKey(null), draft = drafts[fresh] ?? {};
  const primary = messageOf(draft);
  const owns = (copy: LocalMessage) => pending.composerId
    ? copy.continuationOf === pending.composerId
    : !copy.continuationOf && copy === primary && !draft.separateNew && (!copy.input ||
      (!!copy.allowRetained === !!pending.body.allowRetained &&
      JSON.stringify(copy.scope ?? []) === JSON.stringify(pending.body.interactionIds ?? [])));
  const follows = owns(primary);
  const copies = draft.unsent ?? [];
  const remaining = copies.filter(copy => !owns(copy));
  const continuations = [primary, ...copies].filter(copy => copy.input && owns(copy))
    .map(({ input, feedback, inputSelection, inputRevision }) => ({ input, feedback, inputSelection, inputRevision }));
  if (id) {
    const actual = ownDraftKey(id);
    const bound: PreviewDraft = { input:"", boundComposer:pending.composerId, ...drafts[actual] };
    if (follows) {
      const { unsent, scope, allowRetained, continuationOf, separateNew, ...ui } = draft;
      drafts[actual] = { ...ui, ...bound };
    } else drafts[actual] = bound;
    const target = drafts[actual];
    for (const next of continuations) {
      if (!target.input) Object.assign(target, next);
      else if (!sameMessage(messageOf(target), next)) target.unsent = [...target.unsent ?? [], next];
    }
  } else {
    // The discussion was deleted before its receipt was recovered. Keep
    // unsent text available for explicit recovery, without the old grant.
    remaining.push(...continuations);
  }
  if (!follows && (draft.input || draft.continuationOf || draft.scope?.length || draft.allowRetained)) {
    drafts[fresh] = { ...draft, separateNew: !draft.continuationOf, unsent: remaining };
  } else if (remaining.length) drafts[fresh] = { unsent: remaining };
  else delete drafts[fresh];
}

export interface FormalNotebookOptions {
  accountId: string;
  relationshipId: string;
  relationshipName: string;
  relationshipStatus: PreviewSnapshot["relationshipStatus"];
  initialDiscussionId?: string | null;
  /** Same-account, same-discussion reading point with all evidence stripped. */
  returningDiscussion?: PreparationView;
  storage?: PreviewStorage | null;
  request?: Request;
  pollInterval?: number;
  materials?: FormalNotebookMaterials;
  readRecord?: (source: PreparationSource) => Promise<PreviewRecord | null>;
  onUnauthorized?: () => void;
}
export interface FormalNotebookAdapter extends PreviewAdapter {
  openDiscussion(id: string): Promise<PreparationView>;
  updateMaterials(materials: FormalNotebookMaterials): void;
  loadRecord(source: PreparationSource): Promise<PreviewRecord | null>;
  updateContext(context: Pick<PreviewSnapshot, "relationshipName" | "relationshipStatus">): void;
  resumeEditingAfterReview(discussionId: string, itemId: string): Promise<PreparationView>;
  /** Exact pending operation details never leave the adapter or reach JSX. */
  hasPendingOperation(id: string | null): boolean;
}

function storageDefault(): PreviewStorage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}
function segmentId(source: PreparationSource): string {
  try { return new URL(source.href, "http://local.invalid").searchParams.get("segment") || source.id; } catch { return source.id; }
}
function emptyLocal(): LocalState { return { schema: 1, drafts: {}, editVersions: {}, pending: {} }; }
function errorMessage(error: unknown) { return error instanceof Error ? error.message : "暂时没有收到可确认的结果。"; }
function discussionReadError(error: unknown) {
  if (error instanceof PreviewError || (error instanceof PreparationRequestError && [401, 403, 404].includes(error.status ?? 0))) {
    return error.message;
  }
  return "暂时打不开这段讨论。";
}
function ownDraftKey(id: string | null) { return id ? `discussion:${id}` : "new-discussion"; }
function operation(pending: Pending): PreviewOperation {
  return { key: pending.key, discussionId: pending.discussionId ?? "", kind: pending.kind, status: pending.status,
    input: pending.input, attempts: pending.attempts, reconciled: pending.reconciled, waitCancelled: pending.status === "cancelled" };
}

export function createFormalNotebookAdapter(options: FormalNotebookOptions): FormalNotebookAdapter {
  const generation = sessionGeneration();
  const login = loginFence();
  const accountPrefix = `${FORMAL_NOTEBOOK_DRAFT_NAMESPACE}:${encodeURIComponent(options.accountId)}:`;
  const temporaryKey = accountPrefix + "new-relationship";
  // Only editors already open before a successful first create may follow
  // this handoff. Never infer a relationship from another account or an
  // unbound draft left behind by an older session.
  const bindingKey = temporaryKey + ":binding";
  let storageKey = accountPrefix + encodeURIComponent(options.relationshipId || "new-relationship");
  let activeRelationshipId = options.relationshipId;
  const storage = options.storage === undefined ? storageDefault() : options.storage;
  const request = options.request ?? preparationRequest;
  const writerKey = notebookWriterKey(options.accountId);
  let writer: string | null = null;
  try { writer = storage?.getItem(writerKey) ?? null; }
  catch { /* Server history is independent of local storage. */ }
  let initialBinding: string | null | undefined;
  if (!activeRelationshipId) {
    try { initialBinding = storage?.getItem(bindingKey); } catch { /* No storage. */ }
  }
  const writeTarget = () => {
    if (activeRelationshipId || initialBinding === undefined) return storageKey;
    const raw = storage?.getItem(bindingKey);
    if (!raw || raw === initialBinding) return storageKey;
    const next = JSON.parse(raw);
    return next?.writer === writer && typeof next.relationshipId === "string" && next.relationshipId
      ? accountPrefix + encodeURIComponent(next.relationshipId) : storageKey;
  };
  const sameSession = () => generation === sessionGeneration() && login === loginFence();
  const canWrite = () => {
    if (!storage || !sameSession()) return false;
    try { return storage.getItem(writerKey) === writer; }
    catch { return false; }
  };
  const readLocal = (key: string, restoring = true): LocalState => {
    const result = emptyLocal();
    try {
      const saved = JSON.parse(storage?.getItem(key) ?? "null") as LocalState | null;
      if (saved?.schema === 1 && (saved.writer === undefined || saved.writer === writer) && saved.drafts && saved.pending && saved.editVersions) {
        result.drafts = saved.drafts;
        for (const draft of Object.values(result.drafts)) {
          if (draft?.savedEdits !== undefined) {
            draft.savedEdits = Array.isArray(draft.savedEdits) ? draft.savedEdits.filter(copy =>
              typeof copy?.editingId === "string" && typeof copy.editText === "string" && Number.isSafeInteger(copy.version)) : [];
          }
          if (draft?.unsent !== undefined) {
            draft.unsent = Array.isArray(draft.unsent)
              ? draft.unsent.filter(copy => typeof copy?.input === "string" && typeof copy.feedback === "boolean" &&
                (!copy.scope || Array.isArray(copy.scope) && copy.scope.every(id => typeof id === "string")) &&
                (copy.allowRetained === undefined || typeof copy.allowRetained === "boolean")) : [];
          }
        }
        result.editVersions = saved.editVersions;
        for (const [id, value] of Object.entries(saved.pending)) {
          if (value?.key === id && ["POST", "PATCH", "DELETE"].includes(value.method) && typeof value.path === "string"
            && /^\/(?:[^/?]+(?:\/turns)?)?$/.test(value.path || "/") && value.body?.operationKey === id) {
            result.pending[id] = restoring ? { ...value, status: "unknown" } : value;
          }
        }
      }
    } catch (error) { if (!restoring) throw error; }
    return result;
  };
  let local = readLocal(storageKey);
  let lastLocal = JSON.stringify(local);
  // A first POST may have created the relationship before its response was lost.
  // Only bring over this account's outstanding create, never another relationship.
  let temporarySnapshot: string | null = null;
  if (activeRelationshipId && !local.drafts[ownDraftKey(null)]?.input && canWrite()) {
    const temporary = readLocal(temporaryKey);
    const first = Object.values(temporary.pending);
    if (first.length && first.every(p => p.kind === "send" && !p.discussionId && p.path === "" && !local.pending[p.key])
        && !Object.values(local.pending).some(p => !p.discussionId)) {
      for (const send of first) local.pending[send.key] = send;
      local.drafts[ownDraftKey(null)] = temporary.drafts[ownDraftKey(null)] ?? {};
      try { temporarySnapshot = storage?.getItem(temporaryKey) ?? null; } catch { /* Keep both copies. */ }
    }
  }
  let materials = options.materials ?? {};
  const returning = options.returningDiscussion;
  const resume = returning && returning.id === options.initialDiscussionId &&
    returning.relationshipId === options.relationshipId ? returning : undefined;
  let catalog: PreparationCatalog["availableSources"] = [];
  let state: PreviewSnapshot = {
    schema: 1, accountId: options.accountId, relationshipId: options.relationshipId, relationshipName: options.relationshipName,
    relationshipStatus: options.relationshipStatus, scenario: "formal", discussions: resume ? [resume] : [], availableSources: [], clues: [],
    operations: Object.fromEntries(Object.values(local.pending).map(p => [p.key, operation(p)])), drafts: local.drafts,
    deletedIds: [], currentDiscussionId: options.initialDiscussionId ?? null, loading: !resume,
    sourceRefresh: resume ? "reading" : undefined, error: null, loggedOut: false, failuresConsumed: []
  };
  const listeners = new Set<() => void>();
  const controllers = new Map<string, AbortController>();
  const flights = new Map<string, Promise<PreparationView | null>>();
  // Only IDs, and only for the lifetime of an outstanding catalog read.
  let detailReads: Set<string> | undefined;
  let disposed = false, loadedOnce = false, epoch = 0, readEpoch = 0, selectedEpoch = 0;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let storageError = false;
  // Do not adopt a foreign in-flight continuation into an empty local
  // composer. Its own tab (or a reload recovering that POST) settles it.
  const visibleNewDraft = (draft?: PreviewDraft) => {
    if (!draft) return;
    const visible = ({ continuationOf }: Pick<PreviewDraft, "continuationOf">) => !continuationOf ||
      Object.values(local.pending).some(op => op.composerId === continuationOf && !op.discussionId);
    const unsent = draft.unsent?.filter(visible);
    if (!visible(draft)) return unsent?.length ? { unsent } : undefined;
    return unsent?.length === draft.unsent?.length ? draft : { ...draft, unsent };
  };
  const persist = (receipt?: FirstReceipt) => {
    if (disposed || state.loggedOut || !sameSession()) return;
    storageError = true;
    let settled = false;
    try {
      if (!storage || !canWrite()) return;
      const prior = JSON.parse(lastLocal) as LocalState;
      const target = writeTarget();
      const latest = readLocal(target, false);
      if (!canWrite()) return;
      const merged = mergeNotebookWrites(latest, prior, local);
      if (receipt) {
        settleFirst(merged.drafts, receipt);
        // Only the two affected editors follow the merged state.
        local.drafts = { ...local.drafts };
        for (const key of new Set([ownDraftKey(null), ownDraftKey(receipt.id)])) {
          const draft = key === ownDraftKey(null) ? visibleNewDraft(merged.drafts[key]) : merged.drafts[key];
          if (draft) local.drafts[key] = draft;
          else delete local.drafts[key];
          if (merged.editVersions[key] !== undefined) local.editVersions[key] = merged.editVersions[key];
          else delete local.editVersions[key];
        }
        settled = true;
      }
      const revision = JSON.stringify(local);
      const snapshot = JSON.stringify({ ...merged, writer });
      storage.setItem(target, snapshot);
      // Recheck if another renderer revoked the writer during this write.
      if (storage.getItem(writerKey) !== writer && storage.getItem(target) === snapshot) {
        storage.removeItem(target);
        return;
      }
      lastLocal = revision;
      if (temporarySnapshot && activeRelationshipId && canWrite() &&
          storage.getItem(target) === snapshot && storage.getItem(temporaryKey) === temporarySnapshot) {
        const binding = JSON.stringify({ writer, relationshipId: activeRelationshipId });
        storage.setItem(bindingKey, binding);
        if (!canWrite()) {
          if (storage.getItem(bindingKey) === binding) storage.removeItem(bindingKey);
          return;
        }
        if (storage.getItem(temporaryKey) === temporarySnapshot) storage.removeItem(temporaryKey);
        temporarySnapshot = null;
      }
      storageError = false;
    } catch { /* Server saves remain authoritative. */ }
    finally {
      if (receipt && !settled) {
        local.drafts = { ...local.drafts };
        settleFirst(local.drafts, receipt);
      }
    }
  };
  // Keep a tombstone for this open notebook. A discussion read can
  // predate a removal notice even when both responses have the same version.
  const withdrawn = new Set(materials.withheldInteractionIds);
  const protectDiscussion = (view: PreparationView): PreparationView => {
    const blocked = (source: PreparationSource) => withdrawn.has(source.interactionId) && (source.valid || source.quote || source.href);
    const protect = <T extends { sources: PreparationSource[] }>(row: T) => !row.sources.some(blocked) ? row : {
      ...row, sources: row.sources.map(source => blocked(source) ? { ...source, valid:false, quote:"", href:"" } : source)
    };
    const link = view.reviewLink;
    if (!view.messages.some(row => row.sources.some(blocked)) && !view.items.some(row => row.sources.some(blocked))
      && !(link?.available && withdrawn.has(link.interactionId))) return view;
    return { ...view, messages: view.messages.map(protect), items: view.items.map(protect),
      reviewLink: link && withdrawn.has(link.interactionId) ? { ...link, available:false } : link };
  };
  const publish = (patch: Partial<PreviewSnapshot> = {}) => {
    if (disposed) return;
    state = { ...state, ...patch, storageError, drafts: local.drafts };
    if (withdrawn.size && (patch.discussions || patch.availableSources || patch.clues)) {
      state.discussions = state.discussions.map(protectDiscussion);
      state.availableSources = state.availableSources.filter(record => !withdrawn.has(record.id));
      state.clues = state.clues.filter(clue => !clue.sources.some(source => withdrawn.has(source.interactionId)));
    }
    listeners.forEach(listener => listener());
  };
  const setOperation = (key: string, patch: Partial<PreviewOperation>) => {
    const prior = state.operations[key];
    if (prior) publish({ operations: { ...state.operations, [key]: { ...prior, ...patch } } });
  };
  const adoptCreatedRelationship = (view: PreparationView) => {
    if (disposed || generation !== sessionGeneration() || activeRelationshipId || !view.relationshipId) return;
    // bindDiscussion has merged peer writes into storage. Transfer that
    // exact snapshot, even if the other tab closed before our response.
    let transfer = local;
    if (!storageError && storage && canWrite()) {
      try {
        const raw = storage.getItem(temporaryKey);
        const target = accountPrefix + encodeURIComponent(view.relationshipId);
        if (!raw && writeTarget() === target) {
          // A peer already transferred this session's first send. Our writes
          // follow that binding, so importing local again would duplicate
          // parked drafts or resurrect an already settled continuation.
          activeRelationshipId = view.relationshipId;
          storageKey = target;
          return;
        }
        const merged = readLocal(temporaryKey, false);
        if (raw && storage.getItem(temporaryKey) === raw) {
          temporarySnapshot = raw;
          transfer = merged;
        }
      } catch { /* Preserve the in-memory draft and the original key. */ }
    }
    activeRelationshipId = view.relationshipId;
    storageKey = accountPrefix + encodeURIComponent(activeRelationshipId);
    const saved = readLocal(storageKey);
    lastLocal = JSON.stringify(saved);
    const known = local.pending;
    local = mergeNotebookWrites(saved, emptyLocal(), transfer);
    persist();
    if (!storageError) {
      // Transfer all pending operations on disk, but only expose the ones
      // this editor has loaded and can actually reconcile.
      local.pending = known;
      const fresh = ownDraftKey(null), draft = visibleNewDraft(local.drafts[fresh]);
      if (draft) local.drafts[fresh] = draft;
      else delete local.drafts[fresh];
      lastLocal = JSON.stringify(local);
    }
  };
  const sourcesFor = () => {
    const all = new Map<string, PreparationSource>();
    const current = state.discussions.find(view => view.id === state.currentDiscussionId);
    const ordered = [...state.discussions.filter(view => view.id !== current?.id).reverse(), ...(current ? [current] : [])];
    // Eligibility belongs to the active discussion's grant. Another history row
    // using the same canonical source ID must not revive a withdrawn quote here.
    for (const view of ordered) for (const source of [...view.items.flatMap(i => i.sources), ...view.messages.flatMap(m => m.sources)]) all.set(source.id, source);
    return [...all.values()];
  };
  const rebuildMaterials = () => {
    const sources = sourcesFor();
    const records = new Map<string, FormalNotebookRecord>();
    for (const row of catalog) records.set(row.id, { id: row.id, title: row.title, date: row.recordingDate,
      reviewAvailable: row.reviewAvailable, scopeAvailable: true, fullTranscript: false, sources: [], segments: [] });
    for (const record of materials.records ?? []) records.set(record.id, { ...record,
      scopeAvailable: catalog.some(row => row.id === record.id), reviewAvailable: catalog.find(row => row.id === record.id)?.reviewAvailable ?? false,
      sources: [...record.sources], segments: [...record.segments] });
    for (const source of sources) {
      if (!source.interactionId || !source.valid) continue;
      const record = records.get(source.interactionId) ?? { id: source.interactionId, title: "已保存的相处记录", date: source.recordingDate,
        fullTranscript: false, scopeAvailable: false, reviewAvailable: false, sources: [], segments: [] };
      // The latest authenticated projection wins over material caches.
      record.sources = [...record.sources.filter(s => s.id !== source.id), source];
      if (!record.fullTranscript && source.quote) {
        const id = segmentId(source);
        record.segments = [...record.segments.filter(s => s.id !== id), { id, text: source.quote,
          speaker: source.speakerRole === "self" ? "我" : source.speakerRole === "companion" ? state.relationshipName : "说话人待核对", time: "" }];
      }
      records.set(record.id, record);
    }
    const invalid = new Set(sources.filter(source => !source.valid).map(source => source.id));
    for (const record of records.values()) {
      const removedSegments = new Set(record.sources.filter(s => invalid.has(s.id)).map(segmentId));
      record.sources = record.sources.filter(s => !invalid.has(s.id));
      if (removedSegments.size && record.fullTranscript) {
        // A reader already open while scope/identity changes must not keep the
        // previously loaded transcript in this discussion. Valid evidence still
        // remains readable as its saved fragments; full text can be re-authorized.
        record.fullTranscript = false;
        record.segments = record.sources.filter(s => s.valid && s.quote).map(s => ({ id: segmentId(s), text: s.quote,
          speaker: s.speakerRole === "self" ? "我" : s.speakerRole === "companion" ? state.relationshipName : "说话人待核对", time: "" }));
      } else if (!record.fullTranscript) record.segments = record.segments.filter(s => !removedSegments.has(s.id));
    }
    publish({ availableSources: [...records.values()], clues: materials.clues ?? [],
      materialsStatus: materials.status ?? (materials.clues?.length ? "ready" : "empty"), materialsError: materials.error ?? null });
  };
  const assertView = (view: PreparationView) => {
    if (activeRelationshipId && view.relationshipId !== activeRelationshipId) throw new PreviewError("unavailable", "这段讨论属于另一段关系，请从对应关系重新打开。");
    if (state.deletedIds.includes(view.id)) throw new PreviewError("unavailable", "这段讨论已经删除。");
  };
  const accept = (view: PreparationView) => {
    assertActive(); assertView(view);
    adoptCreatedRelationship(view);
    const prior = state.discussions.find(v => v.id === view.id);
    if (prior && prior.version > view.version) return prior;
    publish({ ...(state.sourceRefresh && state.currentDiscussionId === view.id ? { sourceRefresh: undefined, sourceRefreshError: undefined } : {}),
      discussions: [...state.discussions.filter(v => v.id !== view.id), view]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)) });
    rebuildMaterials(); schedulePoll(); return view;
  };
  const assertActive = () => {
    if (disposed || state.loggedOut) throw new PreviewError("unavailable", "登录状态已变化，请重新进入准备页。");
    // Preserve the authorization error contract without using the replacement session's credentials.
    if (!sameSession()) throw new PreparationRequestError("登录状态已变化，请重新进入准备页。", 401, "unauthorized");
  };
  const clearAccount = (erase = true) => {
    epoch++; readEpoch++; selectedEpoch++; clearTimeout(poll);
    controllers.forEach(controller => controller.abort()); controllers.clear();
    local = emptyLocal(); lastLocal = JSON.stringify(local);
    if (erase && !disposed && canWrite()) {
      try { storage?.removeItem(storageKey); storage?.removeItem(bindingKey); } catch { /* best effort */ }
    }
    publish({ loggedOut: true, loading: false, discussions: [], availableSources: [], clues: [], operations: {}, currentDiscussionId: null });
  };
  const handleAuth = (error: unknown) => {
    if (!(error instanceof PreparationRequestError) || error.status !== 401) return;
    if (disposed || state.loggedOut || generation !== sessionGeneration()) return;
    // A passive 401 hides private UI immediately. Only a confirmed, fenced
    // logout receipt from the account menu revokes the account's stored drafts.
    clearAccount(false);
    if (pendingLogoutReceipt() || login !== loginFence() || storage && !canWrite()) recheckThisDocument();
    else options.onUnauthorized?.();
  };
  const handleInaccessible = (error: unknown, id?: string | null) => {
    handleAuth(error);
    if (!(error instanceof PreparationRequestError) || ![403, 404].includes(error.status ?? 0)) return;
    // Invalidate the revoked projection, but never replace another open
    // discussion with a late operation's error screen.
    publish({ discussions: id ? state.discussions.filter(view => view.id !== id) : [],
      error: id && state.currentDiscussionId !== id ? state.error : errorMessage(error) });
    // Drop old full-text material projections as well as the inaccessible view.
    materials = { ...materials, records: [], clues: [] }; catalog = []; rebuildMaterials();
  };
  const forgetPending = (key: string) => { delete local.pending[key]; persist(); };
  const bindDiscussion = (pending: Pending, view: PreparationView, selection: number) => {
    if (pending.discussionId) return;
    // A catalog started before this create cannot revoke the newly bound draft.
    detailReads?.add(view.id);
    pending.discussionId = view.id;
    persist({ pending, id:view.id });
    if (selectedEpoch === selection && state.currentDiscussionId === null) {
      publish({ currentDiscussionId: view.id, loading: false });
    }
  };
  const markReadGeneration = (view: PreparationView) => {
    const owned = Object.values(state.operations).reverse().find(op => op.discussionId === view.id && op.kind === "send");
    if (owned) {
      if (!owned.rejected && !controllers.has(owned.key) && !local.pending[owned.key]) setOperation(owned.key, {
        status: view.generationStatus === "running" ? "running" : view.generationStatus === "failed" ? "failed" : "succeeded",
        message: view.generationMessage
      });
    } else if (view.generationStatus !== "idle") {
      const key = `server-generation:${view.id}`;
      publish({ operations: { ...state.operations, [key]: { key, discussionId: view.id, kind: "send", input: "", attempts: 0,
        status: view.generationStatus === "running" ? "running" : "failed", message: view.generationMessage, reconciled: true } } });
    }
  };
  function schedulePoll() {
    clearTimeout(poll);
    if (disposed || state.loggedOut || !state.discussions.some(v => v.generationStatus === "running")) return;
    poll = setTimeout(() => {
      const ids = state.discussions.filter(v => v.generationStatus === "running").map(v => v.id);
      const runEpoch = epoch;
      void Promise.allSettled(ids.map(async id => {
        try {
          const { view } = await request<{ view: PreparationView }>(`/${encodeURIComponent(id)}`);
          if (disposed || epoch !== runEpoch) return;
          markReadGeneration(accept(view));
        } catch (error) {
          if (!disposed && epoch === runEpoch) handleInaccessible(error, id);
          throw error;
        }
      })).then(results => {
        results.forEach(result => { if (result.status === "rejected") handleAuth(result.reason); });
        if (!disposed && epoch === runEpoch) schedulePoll();
      });
    }, options.pollInterval ?? 1500);
  }
  const deleteLocal = (id: string) => {
    delete local.drafts[ownDraftKey(id)]; delete local.editVersions[ownDraftKey(id)];
    for (const [key, pending] of Object.entries(local.pending)) if (pending.discussionId === id) delete local.pending[key];
    persist();
    publish({ discussions: state.discussions.filter(v => v.id !== id), deletedIds: [...new Set([...state.deletedIds, id])],
      currentDiscussionId: state.currentDiscussionId === id ? null : state.currentDiscussionId });
    rebuildMaterials();
  };
  // A stalled recovery GET must not own the controls forever. Timing out a
  // read says nothing about delivery and never replays the original write.
  const readForRecovery = async <T,>(path: string) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try { return await request<T>(path, { signal: controller.signal }); }
    catch (error) {
      if (controller.signal.aborted) throw new PreviewError("read_failed", "查询超时，结果还没确认。请稍后再查。");
      throw error;
    } finally { clearTimeout(timeout); }
  };
  const queryReceipt = async (key: string): Promise<PreparationView | null> => {
    assertActive();
    const token = epoch, selection = selectedEpoch, pending = local.pending[key];
    if (!pending) {
      const op = state.operations[key];
      if (!op?.discussionId || op.rejected) throw new PreviewError("unavailable", "没有可查询的操作。", key);
      const { view } = await readForRecovery<{ view: PreparationView }>(`/${encodeURIComponent(op.discussionId)}`)
        .catch(error => { handleAuth(error); throw error; });
      if (epoch !== token || disposed) return null;
      assertActive();
      if (view.id !== op.discussionId) throw new PreviewError("unavailable", "未能核对原讨论。", key);
      const latest = accept(view); markReadGeneration(latest); return latest;
    }
    let receipt: Receipt;
    try { receipt = await readForRecovery<Receipt>(`?operationKey=${encodeURIComponent(key)}`); }
    catch (error) { handleAuth(error); throw error; }
    if (epoch !== token || disposed) return null;
    assertActive();
    if (local.pending[key] !== pending) return pending.discussionId ? adapter.getDiscussion(pending.discussionId) : null;
    if (typeof receipt?.found !== "boolean" || receipt.found && (pending.discussionId && receipt.id !== pending.discussionId
      || !receipt.deleted && receipt.view?.id !== receipt.id)) {
      throw new PreviewError("unknown_result", "没有收到完整的保存结果，请重新查询。", key);
    }
    pending.reconciled = true;
    if (!receipt.found) {
      // A retry may now replay this exact request/key. It never invents a new key.
      pending.status = "unknown"; persist();
      setOperation(key, { status: "unknown", reconciled: true, message: "尚未查到这次操作的保存结果，可以用原请求重试。" }); return null;
    }
    if (receipt.deleted) {
      delete local.pending[key];
      if (!pending.discussionId) persist({ pending, id:null });
      deleteLocal(receipt.id); setOperation(key, { discussionId: receipt.id, status: "succeeded", reconciled: true }); return null;
    }
    assertView(receipt.view); bindDiscussion(pending, receipt.view, selection);
    const latest = accept(receipt.view);
    const isEmptyCreateWindow = pending.kind === "send" && pending.path === "" && receipt.view.messages.length === 0;
    if (!isEmptyCreateWindow) forgetPending(key); else { pending.status = "unknown"; persist(); }
    setOperation(key, { discussionId: receipt.id, reconciled: true,
      status: isEmptyCreateWindow ? "unknown" : receipt.view.generationStatus === "running" && pending.kind === "send" ? "running"
        : receipt.view.generationStatus === "failed" && pending.kind === "send" ? "failed" : "succeeded",
      message: isEmptyCreateWindow ? "讨论已建立，第一句话的保存结果仍需核对。请用原请求继续。" : receipt.view.generationMessage });
    return latest;
  };
  const queries = new Map<string, Promise<PreparationView | null>>();
  const readReceipt = (key: string) => {
    const existing = queries.get(key);
    if (existing) return existing;
    const query = queryReceipt(key).catch(error => {
      if (local.pending[key] && sameSession()) setOperation(key, { message: "暂时查不到保存结果，请稍后重新查询。" });
      throw error;
    }).finally(() => queries.delete(key));
    queries.set(key, query);
    return query;
  };
  const execute = (pending: Pending, submitted?: PreviewDraft): Promise<PreparationView | null> => {
    const existing = flights.get(pending.key); if (existing) return existing;
    assertActive();
    const runEpoch = epoch, selection = selectedEpoch, controller = new AbortController();
    controllers.set(pending.key, controller);
    pending.status = "running"; pending.attempts++; local.pending[pending.key] = pending;
    // Transfer one immutable draft revision and the request together, before
    // yielding. A late response never writes to the current composer.
    if (submitted && submitted === adapter.readDraft(pending.discussionId)) {
      const key = ownDraftKey(pending.discussionId);
      // The submitted grant belongs to this request. The next input has
      // no source selection of its own, even before the receipt arrives.
      if (!pending.discussionId) pending.composerId = localRevision();
      local.drafts = { ...local.drafts, [key]: { ...submitted, input: "", feedback: false, separateNew: false,
        inputRevision: undefined, continuationOf: pending.composerId, scope: undefined, allowRetained: undefined,
        inputSelection: [0, 0] } };
    }
    persist();
    publish({ error: null, operations: { ...state.operations, [pending.key]: operation(pending) } });
    const flight = (async () => {
      try {
        const result = await request<{ view?: PreparationView; deleted?: boolean }>(pending.path,
          { method: pending.method, body: JSON.stringify(pending.body), signal: controller.signal });
        if (disposed || epoch !== runEpoch) throw new PreviewError("cancelled", "页面上下文已变化。", pending.key);
        assertActive();
        if (pending.kind === "delete" && result.deleted && pending.discussionId) {
          forgetPending(pending.key); deleteLocal(pending.discussionId); setOperation(pending.key, { status: "succeeded" }); return null;
        }
        if (!result?.view || pending.discussionId && pending.discussionId !== result.view.id) throw new PreparationRequestError("暂时没能读到完整结果。", 200, "response_unknown", true);
        assertView(result.view); bindDiscussion(pending, result.view, selection); accept(result.view); forgetPending(pending.key);
        setOperation(pending.key, { discussionId: result.view.id,
          status: pending.kind === "send" && result.view.generationStatus === "failed" ? "failed"
            : pending.kind === "send" && result.view.generationStatus === "running" ? "running" : "succeeded",
          message: result.view.generationMessage });
        if (pending.kind === "send" && result.view.generationStatus === "failed") {
          throw new PreviewError("reply_failed", result.view.generationMessage || "消息已保存，但本轮回复没有完成。可以重新读取，或继续说。", pending.key);
        }
        return result.view;
      } catch (error) {
        if (disposed || epoch !== runEpoch) throw new PreviewError("cancelled", "页面上下文已变化。", pending.key);
        handleInaccessible(error, pending.discussionId);
        if (state.loggedOut || !sameSession()) throw new PreviewError("cancelled", "登录状态已变化。", pending.key);
        if (error instanceof PreviewError) throw error;
        const cancelled = controller.signal.aborted;
        const known = error instanceof PreparationRequestError && !error.uncertain;
        if (known) {
          if (pending.kind === "send" && pending.input && !(pending.discussionId && state.deletedIds.includes(pending.discussionId))) {
            const key = ownDraftKey(pending.discussionId), draft = adapter.readDraft(pending.discussionId);
            const copy: LocalMessage = { inputRevision: localRevision(), continuationOf: undefined, input: pending.input, feedback: pending.body.kind === "feedback" };
            if (!pending.discussionId) {
              copy.scope = Array.isArray(pending.body.interactionIds) ? pending.body.interactionIds : [];
              copy.allowRetained = pending.body.allowRetained === true;
            }
            const updated = draft.input ? { ...draft, unsent: [...draft.unsent ?? [], copy] } : { ...draft, ...copy };
            if (pending.composerId) {
              if (updated.continuationOf === pending.composerId) updated.continuationOf = undefined;
              updated.unsent = updated.unsent?.map(saved => saved.continuationOf === pending.composerId
                ? { ...saved, continuationOf:undefined } : saved);
            }
            // Drop the request and persist both texts in a single write.
            local.drafts = { ...local.drafts, [key]: updated };
          }
          forgetPending(pending.key);
        }
        else { pending.status = cancelled ? "cancelled" : "unknown"; local.pending[pending.key] = pending; persist(); }
        setOperation(pending.key, { rejected: known, status: known ? "failed" : cancelled ? "cancelled" : "unknown", message: errorMessage(error) });
        throw new PreviewError(cancelled ? "cancelled" : error instanceof PreparationRequestError && error.versionConflict ? "conflict"
          : known ? "write_failed" : "unknown_result", errorMessage(error), pending.key);
      }
    })().finally(() => { controllers.delete(pending.key); flights.delete(pending.key); });
    flights.set(pending.key, flight); return flight;
  };
  const pendingFor = (id: string | null) => Object.values(local.pending).find(p => p.discussionId === id);
  const signature = (body: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(body)
    .filter(([key]) => key !== "operationKey" && key !== "expectedVersion").sort(([a], [b]) => a.localeCompare(b))));
  const recoverMatching = async (id: string | null, kind: Pending["kind"], body: Record<string, unknown>): Promise<{ matched: false } | { matched: true; view: PreparationView | null }> => {
    const pending = pendingFor(id);
    if (!pending || pending.kind !== kind || signature(pending.body) !== signature(body)) return { matched: false };
    if (controllers.has(pending.key)) return { matched: true, view: await execute(pending) };
    const view = await readReceipt(pending.key);
    if (!local.pending[pending.key]) return { matched: true, view };
    // A new click expressing the same intent still replays the old receipt key.
    return { matched: true, view: await execute(pending) };
  };
  const ensureKnown = async (id: string | null, newKey: string) => {
    const pending = pendingFor(id);
    if (!pending || pending.key === newKey) return;
    if (controllers.has(pending.key)) throw new PreviewError("unavailable", "上一项操作仍在进行，请稍候。", pending.key);
    await readReceipt(pending.key);
    if (local.pending[pending.key]) throw new PreviewError("unknown_result", "上一项操作的结果尚未确定，请先重新读取或重试原操作。", pending.key);
  };

  const adapter: FormalNotebookAdapter = {
    get storageKey() { return storageKey; },
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async load() {
      assertActive(); const token = ++readEpoch, runEpoch = epoch;
      const newer = new Set<string>();
      detailReads = newer;
      const initialSelection = selectedEpoch;
      const resuming = Boolean(state.sourceRefresh && state.currentDiscussionId === resume?.id);
      let readingReceipts = false;
      publish({ loading: !resuming, sourceRefresh: resuming ? "reading" : undefined, sourceRefreshError: undefined, error: null });
      try {
        const next = await request<PreparationCatalog>();
        if (disposed || token !== readEpoch || runEpoch !== epoch) return state;
        assertActive();
        if (activeRelationshipId && next.preparations.some(view => view.relationshipId !== activeRelationshipId)) {
          // The previous read point is no longer authorized in this session.
          publish({ discussions: [], availableSources: [], clues: [], sourceRefresh: undefined });
          throw new PreviewError("unavailable", "当前关系已变化，请从对应关系重新进入准备页。");
        }
        if (next.preparations[0]) adoptCreatedRelationship(next.preparations[0]);
        catalog = next.availableSources;
        // A newer detail GET owns its row, including its in-flight, failed
        // and revoked states. Keep the rest of the history from the catalog.
        const rows = next.preparations.filter(v => !state.deletedIds.includes(v.id) && !newer.has(v.id));
        const ids = new Set([...rows.map(v => v.id), ...newer]);
        for (const key of Object.keys(local.drafts)) if (key.startsWith("discussion:") && !ids.has(key.slice(11))) {
          delete local.drafts[key]; delete local.editVersions[key];
        }
        persist();
        const defaultDiscussion = !loadedOnce && selectedEpoch === 0 && options.initialDiscussionId === undefined && !pendingFor(null) ? rows[0]?.id ?? null : null;
        const requested = state.currentDiscussionId;
        loadedOnce = true;
        const needsDetail = Boolean(requested && !ids.has(requested) && !state.deletedIds.includes(requested));
        // Editing an owned note can finish while the return read is in flight.
        // On equal versions the fresh access projection still wins (revoked
        // citations need not change a discussion's edit version).
        const discussions = rows.map(view => {
          const saved = adapter.getDiscussion(view.id);
          return saved && saved.version > view.version ? saved : view;
        });
        if (newer.size) {
          discussions.push(...state.discussions.filter(view => newer.has(view.id)));
          discussions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
        }
        if (requested && newer.has(requested)) publish({ discussions });
        else publish({ discussions, loading: needsDetail, sourceRefresh: undefined,
          currentDiscussionId: requested && ids.has(requested) ? requested : defaultDiscussion });
        rebuildMaterials(); discussions.forEach(markReadGeneration); schedulePoll();
        if (requested && needsDetail) await adapter.openDiscussion(requested);
        // The saved key is queried before a caller can repeat an uncertain write.
        readingReceipts = true;
        for (const pending of Object.values(local.pending)) {
          if (controllers.has(pending.key)) continue;
          try { await readReceipt(pending.key); }
          catch (error) {
            // Receipt transport failure is local to the pending send. Do not
            // cover the whole notebook or lock a different discussion.
            if (state.loggedOut || pending.kind !== "send" || error instanceof PreparationRequestError && [401, 403].includes(error.status ?? 0)) throw error;
          }
        }
        return state;
      } catch (error) {
        if (!disposed && token === readEpoch && runEpoch === epoch) {
          handleInaccessible(error);
          // Account/relationship rejection still takes precedence. A stale
          // transport error must not cover a later selection with a retry.
          const changedToDraft = resuming && initialSelection !== selectedEpoch && !state.currentDiscussionId;
          if (!readingReceipts && (changedToDraft || state.currentDiscussionId && newer.has(state.currentDiscussionId))) throw error;
          if (resuming && resume && adapter.getDiscussion(resume.id) && state.currentDiscussionId === resume.id && state.sourceRefresh) {
            publish({ loading: false, sourceRefresh: "error", sourceRefreshError: errorMessage(error) });
          } else publish({ loading: false, sourceRefresh: undefined, error: readingReceipts ? errorMessage(error) : discussionReadError(error) });
        }
        throw error;
      } finally {
        if (detailReads === newer) detailReads = undefined;
      }
    },
    getDiscussion: id => state.discussions.find(view => view.id === id) ?? null,
    setCurrentDiscussion(id) {
      selectedEpoch++;
      publish({ currentDiscussionId: id, loading: !loadedOnce && state.loading, sourceRefresh: undefined, sourceRefreshError: undefined, error: null });
      rebuildMaterials();
    },
    async openDiscussion(id) {
      assertActive(); const selection = ++selectedEpoch, token = epoch;
      detailReads?.add(id);
      publish({ currentDiscussionId: id, loading: true, sourceRefresh: undefined, sourceRefreshError: undefined, error: null });
      try {
        const { view } = await request<{ view: PreparationView }>(`/${encodeURIComponent(id)}`);
        // A late GET must not replace the grant projection of a newer visit,
        // even for the same ID and edit version (A → B → A).
        if (disposed || token !== epoch || selection !== selectedEpoch) throw new PreviewError("cancelled", "页面上下文已变化。");
        if (view.id !== id) throw new PreviewError("unavailable", "暂时打不开这段讨论。");
        markReadGeneration(accept(view));
        if (selection === selectedEpoch) publish({ loading: false });
        return view;
      } catch (error) {
        if (disposed || token !== epoch) throw error;
        if (selection !== selectedEpoch) {
          handleAuth(error);
        } else {
          handleInaccessible(error, id);
          if (selection === selectedEpoch) publish({ loading: false, error: discussionReadError(error) });
        }
        throw error;
      }
    },
    updateMaterials(next) {
      next.withheldInteractionIds?.forEach(id => withdrawn.add(id));
      materials = { ...materials, ...next };
      rebuildMaterials();
    },
    updateContext(context) { publish(context); rebuildMaterials(); },
    restoreLocalEdit(id, index) {
      if (disposed || !sameSession() || state.loggedOut || state.currentDiscussionId !== id) return false;
      const key = ownDraftKey(id), draft = adapter.readDraft(id), copy = draft.savedEdits?.[index];
      const item = adapter.getDiscussion(id)?.items.find(entry => entry.id === copy?.editingId);
      if (draft.editingId || !copy || !item || item.status === "removed" || pendingFor(id)) return false;
      local.editVersions[key] = copy.version;
      local.drafts = { ...local.drafts, [key]: { ...draft, editingId:copy.editingId, editText:copy.editText, editRevision:copy.editRevision,
        editSelection:copy.editSelection, savedEdits:draft.savedEdits?.filter((_, i) => i !== index) } };
      persist(); publish(); return true;
    },
    async reviewEdit(id, itemId) {
      assertActive();
      const pending = pendingFor(id);
      if (pending) throw new PreviewError("unknown_result", "请先核对上一次操作的保存结果，再继续编辑。", pending.key);
      const before = adapter.readDraft(id), selection = selectedEpoch;
      if (before.editingId !== itemId) throw new PreviewError("unavailable", "这条编辑已不在当前讨论中，请重新打开它。");
      const token = epoch;
      let view: PreparationView;
      try { ({ view } = await readForRecovery<{ view: PreparationView }>(`/${encodeURIComponent(id)}`)); }
      catch (error) {
        if (selection === selectedEpoch) handleInaccessible(error, id);
        else handleAuth(error);
        throw error;
      }
      assertActive();
      if (epoch !== token || selection !== selectedEpoch || view.id !== id || adapter.readDraft(id).editingId !== itemId) {
        throw new PreviewError("cancelled", "你已切换编辑位置，原草稿没有更改。");
      }
      const current = accept(view), latest = current.items.find(item => item.id === itemId);
      if (!latest || latest.status === "removed" || latest.status === "suggested" && latest.sources.some(source => !source.valid)) {
        throw new PreviewError("unavailable", "这条准备已移除或不再可编辑，未保存的文字仍留在编辑草稿中。");
      }
      if (current.version <= (local.editVersions[ownDraftKey(id)] ?? -1)) {
        throw new PreviewError("read_failed", "暂时还没读到更新后的版本。");
      }
      return current;
    },
    async resumeEditingAfterReview(id, itemId) {
      const reviewed = adapter.getDiscussion(id)?.items.find(item => item.id === itemId);
      const view = await adapter.reviewEdit!(id, itemId);
      if (view.items.find(item => item.id === itemId)?.text !== reviewed?.text) {
        throw new PreviewError("conflict", "保存的文字又有变化，请再核对一次。你的编辑仍在。");
      }
      local.editVersions[ownDraftKey(id)] = view.version; persist(); publish(); return view;
    },
    async loadRecord(source) {
      assertActive(); if (!source.valid || !source.href || !source.interactionId || withdrawn.has(source.interactionId)) return null;
      const token = epoch, selection = selectedEpoch;
      const fromPastClues = materials.clues?.some(clue => clue.sources.some(item => item === source)) ?? false;
      let loaded: PreviewRecord | null | undefined;
      try { loaded = await options.readRecord?.(source); }
      catch (error) {
        if (!disposed && epoch === token && error && typeof error === "object" && "status" in error &&
          (error.status === 403 || error.status === 404)) {
          adapter.updateMaterials({ withheldInteractionIds:[source.interactionId] });
        }
        throw error;
      }
      if (disposed || epoch !== token || !loaded || loaded.id !== source.interactionId || withdrawn.has(source.interactionId)) return null;
      if (fromPastClues && !materials.clues?.some(clue => clue.sources.some(item => item.valid && item.id === source.id && item.fingerprint === source.fingerprint && item.quote === source.quote))) return null;
      // Never revive a source invalidated while its full record was loading.
      const latest = sourcesFor().find(item => item.id === source.id);
      if (!fromPastClues && (selection !== selectedEpoch || !latest?.valid || latest.interactionId !== source.interactionId ||
        latest.fingerprint !== source.fingerprint || segmentId(latest) !== segmentId(source))) return null;
      materials = { ...materials, records: [...(materials.records ?? []).filter(record => record.id !== loaded.id), loaded] };
      rebuildMaterials(); return fromPastClues ? loaded : state.availableSources.find(record => record.id === loaded.id) ?? null;
    },
    hasPendingOperation: id => !!pendingFor(id),
    async send(input: PreviewSendInput, submitted?: PreviewDraft) {
      assertActive();
      if (!input.text.trim() || input.text.trim().length > 6000) throw new PreviewError("invalid", "请填写 1—6000 字的内容。");
      const id = input.discussionId ?? null;
      const body = id ? { operationKey: input.operationKey, expectedVersion: input.expectedVersion ?? adapter.getDiscussion(id)?.version ?? 0, text: input.text.trim(), kind: input.kind ?? "message" }
        : { operationKey: input.operationKey, text: input.text.trim(), interactionIds: input.interactionIds ?? [], allowRetained: input.allowRetained ?? false };
      const pending = pendingFor(id);
      if (submitted && submitted !== adapter.readDraft(id)) throw new PreviewError("invalid", "输入已更新，请核对后再发送。");
      if (pending && pending.key !== input.operationKey) {
        throw new PreviewError("unknown_result", "上一项操作的结果尚未确定，请先核对。", pending.key);
      }
      if (pending && (pending.kind !== "send" || signature(pending.body) !== signature(body))) {
        throw new PreviewError("invalid", "重试时不能改变原来的内容。", pending.key);
      }
      const result = pending ? await (flights.get(pending.key) ?? adapter.retryOperation(pending.key))
        : await execute({ key: input.operationKey, path: id ? `/${encodeURIComponent(id)}/turns` : "", method: "POST", body,
          discussionId: id, kind: "send", input: input.text, status: "running", attempts: 0 }, submitted);
      if (!result) throw new PreviewError("unavailable", "讨论已删除。"); return result;
    },
    async mutate(id: string, input: PreviewMutation) {
      assertActive();
      const recovered = await recoverMatching(id, "mutation", { ...input });
      if (recovered.matched) {
        if (!recovered.view) throw new PreviewError("unavailable", "讨论已删除。");
        return recovered.view;
      }
      await ensureKnown(id, input.operationKey);
      if (input.kind === "edit" && (!input.text?.trim() || input.text.trim().length > 500)) throw new PreviewError("invalid", "准备内容请保留在 1—500 字。");
      const editor = adapter.readDraft(id).editingId;
      if (input.kind === "edit" && editor && editor !== input.itemId) throw new PreviewError("unavailable", "正在编辑另一条准备，请先核对保存位置。");
      const editVersion = local.editVersions[ownDraftKey(id)];
      if (input.kind === "edit" && (editor || editVersion !== undefined) && editVersion !== input.expectedVersion) throw new PreviewError("conflict", "编辑期间这段讨论已更新。草稿仍在，请先核对最新内容再修改。");
      const saved = local.pending[input.operationKey];
      const result = await execute(saved ?? { key: input.operationKey, path: `/${encodeURIComponent(id)}`, method: "PATCH",
        body: { ...input }, discussionId: id, kind: "mutation", input: input.text ?? "", status: "running", attempts: 0 });
      if (!result) throw new PreviewError("unavailable", "讨论已删除。");
      return result;
    },
    reconcile: readReceipt,
    async retryOperation(key, failedTurn) {
      assertActive();
      if (failedTurn) {
        const id = state.operations[key]?.discussionId;
        if (!id) throw new PreviewError("unavailable", "请重新打开这段讨论。");
        // The attempt version changes only when a fresh generation begins. Two
        // clicks on the same failed turn share its receipt, including across tabs.
        const operationKey = `retry:${failedTurn.retryMessageId}:${failedTurn.expectedVersion}`;
        await ensureKnown(id, operationKey);
        const result = await execute({ key: operationKey, path: `/${encodeURIComponent(id)}/turns`, method: "POST",
          body: { operationKey, ...failedTurn }, discussionId: id, kind: "send", input: "", status: "running", attempts: 0 });
        if (!result) throw new PreviewError("unavailable", "讨论已删除。");
        return result;
      }
      const result = await readReceipt(key), pending = local.pending[key];
      if (!pending) {
        if (!result) throw new PreviewError("unavailable", "这项操作已结束或讨论已删除。");
        if (result.generationStatus === "failed") throw new PreviewError("reply_failed", result.generationMessage || "消息已保存，本轮回复没有完成。请继续说，不会重复发送原消息。", key);
        return result;
      }
      const retried = await execute(pending); if (!retried) throw new PreviewError("unavailable", "讨论已删除。"); return retried;
    },
    cancelWait(key) {
      const pending = local.pending[key];
      if (pending) { pending.status = "cancelled"; persist(); }
      controllers.get(key)?.abort(); setOperation(key, { status: "cancelled", waitCancelled: true });
    },
    async removeDiscussion(id, input) {
      assertActive();
      const recovered = await recoverMatching(id, "delete", { ...input }); if (recovered.matched) return;
      await ensureKnown(id, input.operationKey);
      await execute(local.pending[input.operationKey] ?? { key: input.operationKey, path: `/${encodeURIComponent(id)}`, method: "DELETE",
        body: { ...input }, discussionId: id, kind: "delete", input: "", status: "running", attempts: 0 });
    },
    readDraft(id) { return local.drafts[ownDraftKey(id)] ?? {}; },
    writeDraft(id, patch) {
      if (disposed || state.loggedOut || id && state.deletedIds.includes(id)) return;
      const key = ownDraftKey(id), prior = local.drafts[key] ?? {};
      if (patch.editingId && patch.editingId !== prior.editingId && id) local.editVersions[key] = adapter.getDiscussion(id)?.version ?? 0;
      if (patch.editingId === null) delete local.editVersions[key];
      const next = { ...prior, ...patch };
      if (patch.separateNew || next.continuationOf && (patch.scope !== undefined || patch.allowRetained !== undefined)) {
        next.continuationOf = undefined;
        next.separateNew = true;
      }
      if (!sameMessage(messageOf(prior), messageOf(next))) next.inputRevision = localRevision();
      if (!sameEdit(editOf(prior), editOf(next))) next.editRevision = next.editingId ? localRevision() : undefined;
      local.drafts = { ...local.drafts, [key]: next }; persist(); publish();
    },
    clearDraft(id) { delete local.drafts[ownDraftKey(id)]; delete local.editVersions[ownDraftKey(id)]; persist(); publish(); },
    logout: clearAccount,
    dispose() {
      if (disposed) return;
      disposed = true; epoch++; readEpoch++; selectedEpoch++; clearTimeout(poll);
      controllers.forEach(controller => controller.abort()); controllers.clear(); listeners.clear();
    }
  };
  // Publish a verified first-create handoff before asynchronous catalog
  // or receipt reads. Open peers then merge edits into the bound store.
  if (temporarySnapshot) persist();
  return adapter;
}
