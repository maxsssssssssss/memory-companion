import type { Metadata } from "next";
import { readThinkOrigin } from "@/components/daily-reflection/thinking-source-origin";

import { AuthenticatedDailyReflectionCardLibrary } from "@/components/daily-reflection/daily-reflection-card-library";

export const metadata: Metadata = { title: "卡片 · Daily Reflection" };

export default async function ReflectionCardDetailPage({
  params, searchParams
}: Readonly<{ params: Promise<{ cardId: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }>) {
  const { cardId } = await params;
  return <AuthenticatedDailyReflectionCardLibrary initialCardId={cardId} thinkOrigin={readThinkOrigin(await searchParams)} />;
}
