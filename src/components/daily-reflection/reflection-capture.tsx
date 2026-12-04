"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useReflectionApp } from "./reflection-app-shell";
import { reflectionSessionPath, REFLECTION_ROUTES } from "./reflection-product";

// Resolve bookmarks only after this account’s local recording and pending task are known.
export function ReflectionCapture({ query }: { query: string }) {
  const { session } = useReflectionApp();
  const { recordingRecoveryReady, recordingRecovery, reflectionId, startNew } = session;
  const router = useRouter();
  const redirected = useRef<string | null>(null);
  useEffect(() => {
    if (!recordingRecoveryReady || redirected.current === query) return;
    redirected.current = query;
    const params = new URLSearchParams(query);
    const method = params.get("method");
    const fresh = params.get("new") === "1";
    const resume = params.get("resume") === "1";
    params.delete("method");
    params.delete("new");
    params.delete("resume");
    const pending = recordingRecovery && recordingRecovery.phase !== "saved";
    let target: string = REFLECTION_ROUTES.home;
    if (!fresh && !pending && reflectionId) target = reflectionSessionPath(reflectionId);
    else {
      if (pending || resume) params.set("capture", "resume");
      else if (method === "record" || method === "upload" || method === "toy") params.set("capture", method);
      else if (fresh) params.set("capture", "continue");
      if (fresh && !pending) startNew();
    }
    router.replace(target + (params.size ? "?" + params : "") + window.location.hash);
  }, [query, router, recordingRecoveryReady, recordingRecovery, reflectionId, startNew]);
  return <p role="status">正在打开复盘…</p>;
}
