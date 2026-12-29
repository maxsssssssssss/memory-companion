/** Only disposable UI state and requests whose outcome is unknown use this store.
 * Discussion, message, item and source data always come from authenticated APIs. */
export const FORMAL_NOTEBOOK_DRAFT_NAMESPACE = "daily-brief.prepare-notebook.formal-ui.v1";

// An editor can still receive input between a peer's removeItem and the
// session notification. Revoke its write permission before clearing data.
// This local epoch is unrelated to credentials. Opening an editor never
// needs to create a key or compete for quota with an existing draft.
export const notebookWriterKey = (accountId: string) =>
  "daily-brief.prepare-notebook.writer:" + encodeURIComponent(accountId);

// Only the document that issued this rotation may reconcile a late storage
// event. Keep one random marker, never an account, draft or session.
let lastRotation: string | undefined;

export function reconcileNotebookWrite(event: StorageEvent) {
  const { key, newValue, storageArea } = event;
  const prefix = FORMAL_NOTEBOOK_DRAFT_NAMESPACE + ":";
  if (!lastRotation || !key?.startsWith(prefix) || !newValue || !storageArea) return;
  try {
    if (storageArea !== window.localStorage) return;
    const owner = decodeURIComponent(key.slice(prefix.length).split(":")[0]);
    if (storageArea.getItem(notebookWriterKey(owner)) !== lastRotation) return;
    const draft = JSON.parse(newValue);
    // Never remove an untagged legacy draft or a subsequent editor's changes.
    if (draft?.schema === 1 && draft.writer !== undefined && draft.writer !== lastRotation &&
        storageArea.getItem(key) === newValue) storageArea.removeItem(key);
  } catch { /* Storage may be disabled or the record unreadable. */ }
}

export function clearFormalNotebookDraftsForAccount(accountId: string, storage?: Pick<Storage, "length" | "key" | "removeItem" | "setItem">, cutoff?: number) {
  try {
    const target = storage ?? (typeof window === "undefined" ? null : window.localStorage);
    if (!target) return;
    const revoke = () => {
      try {
        const value = cutoff ? cutoff + ".logout" : Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
        target.setItem(notebookWriterKey(accountId), value);
        lastRotation = value;
        return true;
      } catch { return false; }
    };
    const revoked = revoke();
    const prefix = `${FORMAL_NOTEBOOK_DRAFT_NAMESPACE}:${encodeURIComponent(accountId)}:`;
    const keys = Array.from({ length: target.length }, (_, index) => target.key(index)).filter((key): key is string => !!key && key.startsWith(prefix));
    const clear = () => keys.forEach(key => target.removeItem(key));
    clear();
    // At quota the removed drafts may be what makes the marker fit.
    if (!revoked && revoke()) clear();
  } catch { /* Logging out must remain possible when browser storage is unavailable. */ }
}
