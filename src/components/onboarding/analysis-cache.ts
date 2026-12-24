import { z } from "zod";
import { aiResponse } from "@/lib/ai";
import type { DataMode } from "@/lib/domain";
import { onboardingToday } from "@/lib/onboarding-plan";

const analysis = aiResponse.extend({ generatedOn: z.iso.date(), revision: z.string().optional() });
export type AnalysisResult = z.infer<typeof analysis> & { persisted: boolean };

// Keep one result per listing and one per immutable file, scoped to the signed-in viewer.
export function analysisKey(mode: DataMode, viewerId: string, listingId: string, fileId?: string) {
  const listing = "castle.onboarding-ai.v1." + JSON.stringify([mode, viewerId, listingId]);
  return fileId ? listing + ":" + fileId : listing;
}

export function readAnalysis(key: string, revision?: string): AnalysisResult | undefined {
  try {
    const value = localStorage.getItem(key);
    if (!value) return;
    const result = analysis.safeParse(JSON.parse(value)).data;
    if (result && result.revision === revision) return { ...result, persisted: true };
  } catch { /* Unavailable storage or invalid JSON is a cache miss. */ }
}

export function saveAnalysis(key: string, text: string, revision?: string): AnalysisResult {
  const result = { text, generatedOn: onboardingToday(), revision };
  try {
    localStorage.setItem(key, JSON.stringify(result));
    return { ...result, persisted: true };
  } catch {
    return { ...result, persisted: false };
  }
}

export function removeAnalysis(key: string) {
  try {
    localStorage.removeItem(key);
    // Deleting a listing also deletes its files.
    for (const file of Object.keys(localStorage)) {
      if (file.startsWith(key + ":")) localStorage.removeItem(file);
    }
  } catch { /* Browser storage may be disabled. */ }
}
