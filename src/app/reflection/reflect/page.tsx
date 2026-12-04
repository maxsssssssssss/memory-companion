import type { Metadata } from "next";

import { AuthenticatedDailyReflectionReturn } from "@/components/daily-reflection/daily-reflection-return";

export const metadata: Metadata = { title: "回看 · Daily Reflection" };

export default async function ReflectionReturnPage({ searchParams }: {
  searchParams?: Promise<{ scope?: string | string[] }>;
}) {
  const scope = (await searchParams)?.scope;
  return <AuthenticatedDailyReflectionReturn initialScope={scope === "daily" || scope === "weekly" ? scope : undefined} />;
}
