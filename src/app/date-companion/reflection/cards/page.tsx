import { notFound, redirect } from "next/navigation";
import { isDailyReflectionUploadEnabled } from "@/lib/server/daily-reflection/runtime-config";
import { reflectionRouteQuery, withReflectionQuery } from "@/lib/domain/reflection-route-query";

type DailyReflectionCardsPageProps = Readonly<{
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}>;

export default async function DailyReflectionCardsPage({ searchParams }: DailyReflectionCardsPageProps) {
  if (!isDailyReflectionUploadEnabled()) notFound();
  const query = reflectionRouteQuery(await searchParams);
  const cardId = query.get("cardId")?.trim();
  query.delete("cardId");
  redirect(withReflectionQuery(cardId ? `/reflection/cards/${encodeURIComponent(cardId)}` : "/reflection/cards", query));
}
