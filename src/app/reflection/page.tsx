import type { Metadata } from "next";

import { ReflectionTodayJ } from "@/components/daily-reflection/reflection-today-j";
import { DAILY_REFLECTION_RETURN_TIME_ZONE } from "@/lib/domain/daily-reflection-return";

export const metadata: Metadata = { title: "今天 · Daily Reflection" };

function homeDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("zh-CN", {
    day: "numeric",
    month: "numeric",
    timeZone: DAILY_REFLECTION_RETURN_TIME_ZONE,
    year: "numeric"
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  const year = value("year");
  const month = value("month");
  const day = value("day");
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

export default async function ReflectionHomePage({
  searchParams
}: Readonly<{ searchParams?: Promise<{ capture?: string | string[] }> }>) {
  const capture = (await searchParams)?.capture;
  const initialCapture = capture === "record" || capture === "upload" || capture === "toy" || capture === "resume" || capture === "continue" ? capture : undefined;
  return <ReflectionTodayJ dateKey={homeDate()} initialCapture={initialCapture} />;
}
