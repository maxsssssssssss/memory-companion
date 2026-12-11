"use client";
import { createContext, useContext } from "react";
import type { ParsedTextBinding } from "@/lib/domain/learning-pdf-study";

export type CitationLocation = { materialId: string; paragraph: { number: number; parsed?: ParsedTextBinding } };
export type ResolveCitation = () => Promise<{ source: CitationLocation }>;
export const LearningCitation = createContext<((resolve: ResolveCitation) => void) | null>(null);
export function useLearningCitation(open: (id: string, position: number, parsed?: ParsedTextBinding) => void) {
  const start = useContext(LearningCitation);
  return async (resolve: ResolveCitation) => {
    if (start) { start(resolve); return; }
    const { source } = await resolve();
    open(source.materialId, source.paragraph.parsed?.physicalPage ?? source.paragraph.number, source.paragraph.parsed);
  };
}
