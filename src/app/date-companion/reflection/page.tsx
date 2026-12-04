import { notFound, redirect } from "next/navigation";

import { isDailyReflectionUploadEnabled } from "@/lib/server/daily-reflection/runtime-config";
import { reflectionRouteQuery, withReflectionQuery } from "@/lib/domain/reflection-route-query";

type DailyReflectionPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function DailyReflectionPage({ searchParams }: DailyReflectionPageProps) {
  if (!isDailyReflectionUploadEnabled()) notFound();

  const query = reflectionRouteQuery(await searchParams);
  const reflectionId = query.get("reflectionId")?.trim();
  query.delete("reflectionId");
  if (!reflectionId) redirect(withReflectionQuery("/reflection", query));
  const oldSegment = query.get("segmentId")?.trim();
  query.delete("segmentId");
  if (oldSegment && !query.has("segment")) query.set("segment", oldSegment);
  redirect(withReflectionQuery(`/reflection/sessions/${encodeURIComponent(reflectionId)}`, query));
}
