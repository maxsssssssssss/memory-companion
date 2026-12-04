import type { Metadata } from "next";

import { reflectionRouteQuery } from "@/lib/domain/reflection-route-query";
import { ReflectionCapture } from "@/components/daily-reflection/reflection-capture";

export const metadata: Metadata = { title: "开始讲述 · Daily Reflection" };

export default async function ReflectionCapturePage({
  searchParams
}: Readonly<{ searchParams?: Promise<Record<string, string | string[] | undefined>> }>) {
  const query = reflectionRouteQuery(await searchParams);
  return <ReflectionCapture query={query.toString()} />;
}
