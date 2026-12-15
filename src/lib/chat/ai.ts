import { GoogleGenAI } from "@google/genai";

/**
 * Gemini access for the assistant. Replies come back as JSON that matches
 * ASSISTANT_RESPONSE_SCHEMA, so the proposed calendar action arrives typed and
 * validated instead of being scraped out of free text.
 */

// Independent Flash endpoints used when the configured model is overloaded or unavailable.
const FALLBACK_MODELS = ["gemini-3.1-flash-lite", "gemini-3.7-flash"];
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";

export const ACTION_TYPES = [
  "none", "clarify_event", "confirm_event", "confirm_events", "select_event", "confirm_event_edit", "confirm_event_delete",
] as const;
export type AssistantActionType = (typeof ACTION_TYPES)[number];

export interface AssistantEventDraft {
  title?: string;
  description?: string;
  start_time?: string;
  end_time?: string;
  end_mode?: "fixed" | "finish" | "none";
  all_day?: boolean;
  location?: string;
  priority?: "low" | "normal" | "high" | "urgent";
  category?: string;
  organization?: string;
  project?: string;
  reminder_enabled?: boolean;
  reminder_lead_minutes?: number;
  recurrence?: { freq: "daily" | "weekly" | "monthly"; interval?: number; by_weekday?: number[]; until?: string; count?: number };
}

export interface AssistantTurn {
  reply: string;
  action: {
    type: AssistantActionType;
    question?: string;
    options?: string[];
    event_options?: Array<{ id: string; label: string }>;
    event?: AssistantEventDraft;
    events?: AssistantEventDraft[];
    event_id?: string;
  };
  remember?: string[];
}

const EVENT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Concise title built from the action and subject, never the whole prompt." },
    description: { type: "string" },
    start_time: { type: "string", description: "ISO 8601 UTC instant." },
    end_time: { type: "string", description: "ISO 8601 UTC instant. Equal to start_time when end_mode is finish or none." },
    end_mode: { type: "string", enum: ["fixed", "finish", "none"] },
    all_day: { type: "boolean" },
    location: { type: "string" },
    priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
    category: { type: "string" },
    organization: { type: "string" },
    project: { type: "string" },
    reminder_enabled: { type: "boolean", description: "False only when the user explicitly wants no reminder." },
    reminder_lead_minutes: { type: "integer", minimum: 0, maximum: 10080, description: "Omit to use the account default." },
    recurrence: {
      type: "object",
      description: "Only for events that repeat on a pattern. The event's start_time is the first occurrence.",
      properties: {
        freq: { type: "string", enum: ["daily", "weekly", "monthly"] },
        interval: { type: "integer", minimum: 1, maximum: 12, description: "Every N days/weeks/months. Default 1." },
        by_weekday: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, description: "Weekly only. 0 = Sunday ... 6 = Saturday." },
        until: { type: "string", description: "Last local date YYYY-MM-DD, inclusive." },
        count: { type: "integer", minimum: 1, maximum: 500, description: "Total occurrences." },
      },
      required: ["freq"],
    },
  },
  required: ["title", "start_time", "end_time", "end_mode"],
};

export const ASSISTANT_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string", description: "What the user reads. Markdown allowed." },
    action: {
      type: "object",
      properties: {
        type: { type: "string", enum: [...ACTION_TYPES] },
        question: { type: "string", description: "clarify_event / select_event: one short question." },
        options: { type: "array", items: { type: "string" }, maxItems: 5, description: "clarify_event: up to 5 quick answers." },
        event_options: {
          type: "array", maxItems: 5,
          items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" } }, required: ["id", "label"] },
          description: "select_event: candidate events with exact IDs from the event list.",
        },
        event: EVENT_SCHEMA,
        events: { type: "array", items: EVENT_SCHEMA, maxItems: 60 },
        event_id: { type: "string", description: "confirm_event_edit / confirm_event_delete: exact ID from the event list." },
      },
      required: ["type"],
    },
    remember: {
      type: "array", items: { type: "string" }, maxItems: 5,
      description: "New lasting facts about the user worth remembering across conversations (routines, workplaces, people, preferences). Empty for small talk or one-off plans.",
    },
  },
  required: ["reply", "action"],
};

export function geminiConfigured() {
  const apiKey = process.env.GEMINI_API_KEY;
  return Boolean(apiKey && apiKey !== "your_gemini_api_key");
}

function client() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!,
    // The SDK retries quota/overload errors with long backoff by default; chat should fail fast and clearly.
    httpOptions: { timeout: 30_000, retryOptions: { attempts: 1 } },
  });
}

function geminiStatus(error: unknown) {
  if (error && typeof error === "object" && "status" in error && typeof error.status === "number") return error.status;
  try { return (JSON.parse(error instanceof Error ? error.message : String(error)) as { error?: { code?: number } }).error?.code; }
  catch { return undefined; }
}

export function shouldTryFallback(error: unknown) {
  const status = geminiStatus(error);
  const message = error instanceof Error ? error.message : String(error);
  if (status === 404 || /model .*not available|model .*not found|no longer available/i.test(message)) return true;
  if (status === 503 || /temporarily overloaded|service unavailable|high demand/i.test(message)) return true;
  // A per-model rate limit can clear on another model; exhausted project quota cannot.
  return status === 429 && /rate.?limit|too many requests|resource_exhausted/i.test(message) && !/quota.?exceeded|daily quota/i.test(message);
}

export function describeGeminiError(error: unknown, model: string) {
  const message = error instanceof Error ? error.message : String(error);
  const status = geminiStatus(error);
  if (/deadline exceeded|timeout|timed out|operation could not complete/i.test(message)) {
    return "Gemini took too long to answer. Please try again in a moment. Your message is saved, and no calendar changes were made.";
  }
  if (status === 503 || /high demand|temporarily overloaded/i.test(message)) {
    return "Gemini is temporarily overloaded across the available models. Please try again shortly. Your message is saved, and no calendar changes were made.";
  }
  if (status === 429) {
    return "Gemini’s request limit or quota has been reached across Nudg’s available models. Please check your AI Studio limits or try again later. No event was created.";
  }
  try {
    const detail = (JSON.parse(message) as { error?: { message?: unknown } }).error?.message;
    if (typeof detail === "string") {
      return /model .*not available|model .*not found|no longer available/i.test(detail)
        ? `Gemini model “${model}” is unavailable for this API key. Choose a supported model in GEMINI_MODEL.`
        : detail;
    }
  } catch { /* plain-text SDK error */ }
  return message;
}

type Content = { role: "user" | "model"; parts: Array<{ text: string }> };

async function generate(contents: Content[], config: Record<string, unknown>) {
  const ai = client();
  const primary = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const models = [...new Set([primary, ...FALLBACK_MODELS])];
  for (const [index, model] of models.entries()) {
    try {
      const response = await ai.models.generateContent({ model, contents, config });
      return response.text ?? "";
    } catch (error) {
      if (!shouldTryFallback(error) || index === models.length - 1) throw error;
      console.warn(`Gemini model ${model} unavailable; trying a fallback model.`);
    }
  }
  return "";
}

/** Parse and sanity-check a structured reply. Never throws: bad output becomes a plain reply. */
export function parseAssistantTurn(text: string): AssistantTurn {
  try {
    const parsed = JSON.parse(text) as Partial<AssistantTurn>;
    const type = ACTION_TYPES.includes(parsed.action?.type as AssistantActionType) ? parsed.action!.type : "none";
    return {
      reply: typeof parsed.reply === "string" ? parsed.reply : "",
      action: { ...(parsed.action ?? {}), type },
      remember: Array.isArray(parsed.remember) ? parsed.remember.filter((fact): fact is string => typeof fact === "string") : [],
    };
  } catch {
    return { reply: text.trim(), action: { type: "none" }, remember: [] };
  }
}

export async function generateAssistantTurn(systemPrompt: string, history: Array<{ role: string; content: string }>, message: string) {
  const contents: Content[] = [
    ...history.map((entry) => ({ role: entry.role === "assistant" ? "model" as const : "user" as const, parts: [{ text: entry.content.slice(-700) }] })),
    { role: "user", parts: [{ text: message }] },
  ];
  const text = await generate(contents, {
    systemInstruction: systemPrompt,
    responseMimeType: "application/json",
    responseJsonSchema: ASSISTANT_RESPONSE_SCHEMA,
  });
  return parseAssistantTurn(text);
}

/** Fold recent conversation into the long-term summary. */
export async function summarizeConversation(previousSummary: string, recentLog: string) {
  const text = await generate([{
    role: "user",
    parts: [{ text: `Existing summary:\n${previousSummary || "(none)"}\n\nRecent conversation:\n${recentLog}` }],
  }], {
    systemInstruction: "You maintain a scheduling assistant's long-term memory of one user. Merge the recent conversation into the existing summary. Keep what helps future scheduling: routines, recurring commitments, people, workplaces, preferences, ongoing projects. Drop small talk, one-off events already on the calendar and anything outdated. Write at most 8 short bullet points, under 900 characters total. Return only the bullets.",
  });
  return text.trim().slice(0, 1500);
}
