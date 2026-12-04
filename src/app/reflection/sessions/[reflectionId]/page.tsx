import type { Metadata } from "next";
import { readThinkOrigin } from "@/components/daily-reflection/thinking-source-origin";

import { ReflectionSession } from "@/components/daily-reflection/reflection-session";
import { REFLECTION_ROUTES } from "@/components/daily-reflection/reflection-product";
import { DailyReflectionIdSchema } from "@/lib/domain/daily-reflection";

export const metadata: Metadata = { title: "本次复盘 · Daily Reflection" };

export default async function ReflectionSessionPage({
  params,
  searchParams
}: Readonly<{
  params: Promise<{ reflectionId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const [{ reflectionId }, query] = await Promise.all([params, searchParams]);
  const rawSegment = Array.isArray(query?.segment) ? query?.segment[0] : query?.segment;
  const fromCard = DailyReflectionIdSchema.safeParse(query?.fromCard);
  const fromMemory = DailyReflectionIdSchema.safeParse(query?.fromMemory);
  const fromReturn = query?.fromReturn;
  const returnQuery = new URLSearchParams();
  if (!fromCard.success && !fromMemory.success && rawSegment && (fromReturn === "daily" || fromReturn === "weekly")) {
    returnQuery.set("scope", fromReturn);
    for (const key of ["date", "endDate"] as const) {
      const value = query?.[key];
      if (typeof value === "string") returnQuery.set(key, value);
    }
  }
  return <ReflectionSession reflectionId={reflectionId} segmentId={rawSegment ?? null} thinkOrigin={readThinkOrigin(query)}
    sourceCardId={fromCard.success ? fromCard.data : undefined}
    sourceMemoryId={!fromCard.success && rawSegment && fromMemory.success ? fromMemory.data : undefined}
    returnHref={returnQuery.has("scope") ? `${REFLECTION_ROUTES.reflect}?${returnQuery}` : undefined} />;
}
