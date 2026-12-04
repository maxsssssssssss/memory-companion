import { redirect } from "next/navigation";
import { reflectionRouteQuery } from "@/lib/domain/reflection-route-query";

export default async function ReflectionAskPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = reflectionRouteQuery(await searchParams);
  query.set("mode", "past_clues");
  redirect("/reflection/think?" + query);
}
