import { notFound, redirect } from "next/navigation";
import { isDailyReflectionUploadEnabled } from "@/lib/server/daily-reflection/runtime-config";
import { reflectionRouteQuery, withReflectionQuery, type ReflectionRouteParams } from "@/lib/domain/reflection-route-query";

export default async function DailyReflectionQueryPage({ searchParams }: { searchParams?: Promise<ReflectionRouteParams> }) {
  if (!isDailyReflectionUploadEnabled()) notFound();
  redirect(withReflectionQuery("/reflection/ask", reflectionRouteQuery(await searchParams)));
}
