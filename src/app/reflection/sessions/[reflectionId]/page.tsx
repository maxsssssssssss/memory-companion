import type { Metadata } from "next";
import { cardOriginPath, readReturnOrigin } from "@/components/daily-reflection/return-source-origin";
import { readThinkOrigin } from "@/components/daily-reflection/thinking-source-origin";

import { ReflectionSession } from "@/components/daily-reflection/reflection-session";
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
  const origin = readReturnOrigin(query);
  const directReview = !fromCard.success && !fromMemory.success && rawSegment && origin;
  return <ReflectionSession reflectionId={reflectionId} segmentId={rawSegment ?? null} thinkOrigin={readThinkOrigin(query)}
    cardReturnOrigin={fromCard.success ? origin : undefined}
    sourceCardId={fromCard.success ? fromCard.data : undefined}
    sourceMemoryId={!fromCard.success && rawSegment && fromMemory.success ? fromMemory.data : undefined}
    returnHref={directReview ? cardOriginPath(directReview) : undefined} />;
}
