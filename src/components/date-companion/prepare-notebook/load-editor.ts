import type { MouseEvent } from "react";

export function loadPreparationEditor() {
  return import("./formal-editor");
}

// Start only on an actual same-tab activation. The editor boundary owns errors
// and retry. No discussion, account or draft data is read by this import.
export function onPreparationClick(event: MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  void loadPreparationEditor().catch(() => {});
}
