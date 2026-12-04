import type { Metadata } from "next";
import { readThinkOrigin } from "@/components/daily-reflection/thinking-source-origin";

import { AuthenticatedDailyReflectionMemory } from "@/components/daily-reflection/daily-reflection-memory";

export const metadata: Metadata = { title: "记忆 · Daily Reflection" };

export default async function ReflectionMemoryDetailPage({
  params, searchParams
}: Readonly<{ params: Promise<{ memoryId: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }>) {
  const { memoryId } = await params;
  return <AuthenticatedDailyReflectionMemory memoryId={memoryId} thinkOrigin={readThinkOrigin(await searchParams)} />;
}
