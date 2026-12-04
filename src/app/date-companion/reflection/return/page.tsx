import { notFound, redirect } from "next/navigation";
import { isDailyReflectionUploadEnabled } from "@/lib/server/daily-reflection/runtime-config";
import { reflectionRouteQuery, withReflectionQuery, type ReflectionRouteParams } from "@/lib/domain/reflection-route-query";

export default async function DailyReflectionReturnPage({ searchParams }: { searchParams?: Promise<ReflectionRouteParams> }) {
  if (!isDailyReflectionUploadEnabled()) notFound();
  redirect(withReflectionQuery("/reflection/reflect", reflectionRouteQuery(await searchParams)));
}
