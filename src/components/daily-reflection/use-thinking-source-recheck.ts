"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** A hidden–visible round trip invalidates the currently displayed sources. */
export function useThinkingSourceRecheck(scope: string, busy: boolean, read: (signal: AbortSignal) => Promise<void>) {
  const [request, setRequest] = useState<{ scope: string; failed: boolean } | null>(null);
  const latestRead = useRef(read);
  useLayoutEffect(() => { latestRead.current = read; });
  const retry = useCallback(() => {
    if (scope) setRequest({ scope, failed: false });
  }, [scope]);

  useEffect(() => {
    let hidden = document.visibilityState === "hidden";
    const visibility = () => {
      if (document.visibilityState === "hidden") hidden = true;
      else if (hidden) { hidden = false; retry(); }
    };
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, [retry]);

  useEffect(() => {
    if (!request) return;
    if (request.scope !== scope) { setRequest(null); return; }
    if (busy || request.failed) return;
    const controller = new AbortController();
    void latestRead.current(controller.signal).then(() => {
      if (!controller.signal.aborted) setRequest(null);
    }, () => {
      if (!controller.signal.aborted) setRequest({ scope, failed: true });
    });
    return () => controller.abort();
  }, [busy, request, scope]);
  return { pending: request?.scope === scope && !request.failed, failed: request?.scope === scope && request.failed, retry };
}
