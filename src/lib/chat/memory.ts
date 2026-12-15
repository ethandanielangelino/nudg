import type { SupabaseClient } from "@supabase/supabase-js";
import { geminiConfigured, summarizeConversation } from "@/lib/chat/ai";

/**
 * Long-term memory has three parts:
 *  - key_facts: short lasting facts the assistant flagged ("Works at Acme", "Gym Mon/Wed").
 *  - recent_log: the raw recent turns, appended after each reply.
 *  - summary: a compressed digest. When recent_log grows past SUMMARIZE_AT
 *    characters, Gemini folds it into the summary and the log is cleared.
 */
export const MAX_FACTS = 40;
export const SUMMARIZE_AT = 2500;

export interface SavedMemory { summary: string | null; key_facts: unknown; recent_log?: string | null }

export function normalizeFacts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((fact): fact is string => typeof fact === "string" && Boolean(fact.trim())) : [];
}

/** Add new facts, dropping case-insensitive duplicates and keeping the newest MAX_FACTS. */
export function mergeFacts(existing: unknown, incoming: string[]) {
  const facts = normalizeFacts(existing);
  const seen = new Set(facts.map((fact) => fact.trim().toLowerCase()));
  for (const raw of incoming) {
    const fact = raw.trim().replace(/\s+/g, " ").slice(0, 200);
    if (!fact || seen.has(fact.toLowerCase())) continue;
    seen.add(fact.toLowerCase());
    facts.push(fact);
  }
  return facts.slice(-MAX_FACTS);
}

export function memoryPromptSection(memory: SavedMemory | null) {
  const facts = normalizeFacts(memory?.key_facts);
  const summary = memory?.summary?.trim();
  const recent = memory?.recent_log?.trim();
  if (!facts.length && !summary && !recent) return "No long-term notes have been saved yet.";
  return [
    facts.length ? `Known facts:\n${facts.map((fact) => `- ${fact}`).join("\n")}` : "",
    summary ? `Summary of earlier conversations:\n${summary.slice(-1500)}` : "",
    recent ? `Recent conversation notes:\n${recent.slice(-1200)}` : "",
  ].filter(Boolean).join("\n\n");
}

/** Save this turn. Returns true when the log is long enough to summarize. */
export async function recordTurn(supabase: SupabaseClient, userId: string, saved: SavedMemory | null, turn: { user: string; assistant: string }, remember: string[]) {
  const entry = `User: ${turn.user.slice(0, 400)}\nNudg: ${turn.assistant.slice(0, 400)}`;
  const recentLog = `${saved?.recent_log ?? ""}\n${entry}`.trim().slice(-8000);
  const { error } = await supabase.from("conversation_memory").upsert({
    // summary is left out so a summary being written concurrently is never overwritten.
    user_id: userId,
    key_facts: mergeFacts(saved?.key_facts, remember),
    recent_log: recentLog,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) console.error("Could not update long-term conversation memory:", error.message);
  return !error && recentLog.length >= SUMMARIZE_AT;
}

/** Fold the recent log into the summary. Safe to run after the response is sent. */
export async function summarizeMemory(supabase: SupabaseClient, userId: string) {
  if (!geminiConfigured()) return;
  const { data: memory } = await supabase.from("conversation_memory").select("summary,recent_log").eq("user_id", userId).maybeSingle();
  const consumed = memory?.recent_log ?? "";
  if (consumed.length < SUMMARIZE_AT) return;
  try {
    const summary = await summarizeConversation(memory?.summary ?? "", consumed);
    if (!summary) return;
    // Keep anything appended while the summary was being written.
    const { data: latest } = await supabase.from("conversation_memory").select("recent_log").eq("user_id", userId).maybeSingle();
    const current = latest?.recent_log ?? "";
    const remainder = current.startsWith(consumed) ? current.slice(consumed.length).trim() : "";
    await supabase.from("conversation_memory").update({ summary, recent_log: remainder, updated_at: new Date().toISOString() }).eq("user_id", userId);
  } catch (error) {
    console.error("Memory summarization failed; will retry on a later turn:", error instanceof Error ? error.message : error);
  }
}
