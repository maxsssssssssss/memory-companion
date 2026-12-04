"use client";

import { usePathname } from "next/navigation";
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useLayoutEffect, useRef } from "react";
import type { DailyReflectionAiReviewOperationView } from "@/lib/client/daily-reflection-ai-review-api";
import type { DailyReflectionDailyReturnResponse, DailyReflectionWeeklyReflectionResponse } from "@/lib/domain/daily-reflection-return";

export type ReturnSnapshot =
  | { scope: "daily"; data: DailyReflectionDailyReturnResponse }
  | { scope: "weekly"; data: DailyReflectionWeeklyReflectionResponse };
export type ReturnAiLookup = { key: string; mode: "on" | "shadow" | "off"; review: DailyReflectionAiReviewOperationView | null };
type Handoff = { accountId: string; requestKey: string; destination: string; snapshot: ReturnSnapshot; ai?: ReturnAiLookup };
const Context = createContext<RefObject<Handoff | null> | null>(null);
export const useReturnReadingHandoff = () => useContext(Context);

/** One read-only round trip in this authenticated tab. Quotes never go into browser storage. */
export function ReturnReadingHandoff({ children }: { children: ReactNode }) {
  const ref = useRef<Handoff | null>(null);
  const pathname = usePathname();
  useLayoutEffect(() => {
    if (ref.current && pathname !== "/reflection/reflect" && pathname !== ref.current.destination) ref.current = null;
  }, [pathname]);
  useEffect(() => {
    const clear = () => { ref.current = null; };
    const visibility = () => { if (document.hidden) clear(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", clear);
    return () => {
      clear();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", clear);
    };
  }, []);
  return <Context.Provider value={ref}>{children}</Context.Provider>;
}
