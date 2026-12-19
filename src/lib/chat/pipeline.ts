import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toActionResult, type ActionResult } from "@/lib/chat/actions";
import { describeGeminiError, generateAssistantTurn, geminiConfigured, DEFAULT_MODEL } from "@/lib/chat/ai";
import { memoryPromptSection, recordTurn, type SavedMemory } from "@/lib/chat/memory";
import { dateKeyInTimezone, formatAccountClock, requestedLocalDate, requestedScheduleRange, upcomingRange } from "@/lib/dates";

export interface ChatProfile { timezone: string; timeFormat: "12h" | "24h"; preferredName: string }

export interface ChatTurnResult {
  message: string;
  action: ActionResult | null;
  /** True when the memory log is long enough to summarize after responding. */
  summarizeMemory: boolean;
}

/* ---------- Intent detection (plain code, before any AI call) ---------- */

const DATE_WORDS = /\b(?:today|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec|\d{1,2}(?:st|nd|rd|th)?(?:\s+of)?\s+(?:january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}(?:[/-]\d{4})?)\b/i;

export function detectIntent(message: string) {
  const normalized = message.toLowerCase().replaceAll(".", "");
  const bulkDelete = /\b(delete|remove|cancel)\s+(?:(?:all)\s+)?(?:the\s+)?events?\s+(?:on|in|for)\b/i.test(message);
  const explicitMutation = /\b(?:can|could) you\s+(?:please\s+)?(?:schedule|add|create|book|edit|update|delete|remove|cancel|reschedule|move)\b|^\s*(?:please\s+)?(?:schedule|add|create|book|edit|update|delete|remove|cancel|reschedule|move)\b/i.test(message);
  const scheduleQuestion = /\b(?:what|show|list|check|see|find|did i have|do i have|have i|am i free|anything|happening|scheduled|appointments?|meetings?|plans?|events?)\b/i.test(normalized);
  // "I mean <event> (event ID …)" answers a "which event?" question; it is not a lookup.
  const continuation = /\bevent id\b|^\s*i mean\b/i.test(message);
  const lookup = !bulkDelete && !explicitMutation && !continuation && scheduleQuestion
    && (DATE_WORDS.test(normalized) || /\b(?:schedule|calendar|today|tomorrow|yesterday|this week|next week|last week|this month|next month|upcoming|free)\b/i.test(message));
  const wantsChange = /\b(add|create|schedule|book|put|set up|edit|update|change|delete|remove|cancel|reschedule|move)\b/i.test(message)
    || /\b(i have|i've got|remind me about|remind me to)\b.{0,80}\b(appointment|meeting|call|lunch|dinner|event|dentist|interview)\b/i.test(message);
  return { bulkDelete, lookup, wantsChange };
}

/** Words that mean the user asked for a repeating event. */
const REPEAT_WORDS = /\b(every|each|daily|weekly|monthly|weekdays|weekends|repeat(?:s|ing)?|recurring|biweekly|fortnightly|(?:mon|tues|wednes|thurs|fri|satur|sun)days)\b/i;

export function mentionsRepetition(message: string) {
  return REPEAT_WORDS.test(message);
}

/* ---------- System prompt ---------- */

export function buildSystemPrompt(input: { now: Date; profile: ChatProfile; events: unknown[]; memory: SavedMemory | null }) {
  const { now, profile } = input;
  const localNow = now.toLocaleString("en-US", { timeZone: profile.timezone, dateStyle: "full", timeStyle: "long" });
  return `You are nudg, a personal scheduling assistant. Your name is always written in lowercase ("nudg"), even at the start of a sentence. Always answer with JSON matching the response schema: "reply" is what the user reads, "action" is the calendar change you propose (type "none" when there is nothing to change), and "remember" lists new lasting facts about the user.

The current UTC time is ${now.toISOString()}. The user's timezone is ${profile.timezone}; their local date and time is ${localNow}. Interpret dates and times in that timezone and return every timestamp as ISO 8601 UTC.
${profile.preferredName ? `Address the user as "${profile.preferredName}" when a greeting or name is natural. Do not repeat the name in every response.` : "Do not invent or assume the user's name."}
Show times in the user's ${profile.timeFormat === "24h" ? "24-hour clock (for example 15:00)" : "12-hour clock (for example 3:00 PM)"}.

Reply style: concise, professional, plain language, normal Markdown only. When listing events give each its own block: bold title, then date and time, then only relevant labelled details. Never emit HTML.

The user's events (recent and upcoming, with exact IDs):
${JSON.stringify(input.events)}

Long-term memory about this user:
${memoryPromptSection(input.memory)}

Scheduling rules:
- You never change the calendar yourself. You propose an action; the user confirms it with a button.
- To schedule, the date and start time are required. If either is missing or ambiguous, use action "clarify_event" with one short "question" and up to 5 quick-answer "options". Never guess an essential detail.
- Events always go in the "events" array. With everything present, use "confirm_event" with the one complete event as the only item in "events". Extract a concise title (never the whole prompt) and put every detail the user gave into the matching field: description, location, organization, project, priority, category, reminder. Do not drop names, companies, places or deadlines. Infer an end time only when none was given.
- Defaults: priority normal, category general, end_mode fixed, reminder_enabled true, reminder_lead_minutes omitted (account default; otherwise 0-10080). Every start_time and end_time is ISO 8601 UTC. "No fixed end" or "until done" means end_mode finish; a one-time item with no duration means end_mode none. Respect a request for no reminder.
- Omit "recurrence" entirely for one-off events. Repeating events ("every Monday", "weekdays at 9", "daily standup", "every 2 weeks", "monthly on the 1st") are ONE event with a "recurrence" rule; start_time is the first occurrence. Use by_weekday for specific weekdays (0 = Sunday ... 6 = Saturday) and interval for "every N" (1-12). Add until (YYYY-MM-DD) or count only if the user gave an end.
- Separate dates that do not follow a simple pattern ("16-18 & 21-23 December") use "confirm_events" with one event per actual date. A detail that applies to only some dates (for example 24 December 9 AM–12 PM) belongs only on those events.
- To edit or delete, match the user's request against the event list by title and date. Never invent an ID. If several events could match, use "select_event" with up to 5 "event_options" holding their exact IDs and readable labels. For one clear match use "confirm_event_edit" (event_id, plus one item in "events" holding only the fields that change) or "confirm_event_delete" (event_id). Cancelling an event means deleting it.
- "remember" (at most 5 items): add only lasting facts that will help future scheduling (routines, workplaces, key people, preferences). Leave it empty otherwise. Do not repeat facts already in memory.`;
}

/* ---------- The turn ---------- */

function scheduleSummary(range: { label: string }, events: Array<Record<string, unknown>>, timezone: string): ActionResult {
  const visible = events.filter((event) => event.status !== "cancelled")
    .sort((a, b) => Date.parse(String(a.start_time)) - Date.parse(String(b.start_time)));
  return { type: "schedule_summary", period_label: range.label, timezone, total_count: visible.length, events: visible };
}

const CLAIMS_CHANGE = /\b(i(?:'ve| have)\s+)?(scheduled|added|created|updated|deleted|booked|moved|cancelled)\b/i;

/**
 * Handle one user message end to end: answer lookups directly, otherwise ask
 * Gemini, validate its proposal, and save both messages and memory.
 */
export async function runChatTurn(supabase: SupabaseClient, userId: string, message: string, profile: ChatProfile, now = new Date()): Promise<ChatTurnResult> {
  const intent = detectIntent(message);
  const { timezone, timeFormat } = profile;

  const [{ data: memory }, { data: knownEvents }, { data: history }] = await Promise.all([
    supabase.from("conversation_memory").select("summary,key_facts,recent_log").eq("user_id", userId).maybeSingle(),
    supabase.from("events").select("*").eq("user_id", userId)
      .gte("start_time", new Date(now.getTime() - 30 * 86_400_000).toISOString())
      .lte("start_time", new Date(now.getTime() + 60 * 86_400_000).toISOString())
      .order("start_time", { ascending: true }).limit(40),
    supabase.from("chat_messages").select("role,content").eq("user_id", userId).order("created_at", { ascending: false }).limit(12),
  ]);

  const { data: persisted, error: persistError } = await supabase.from("chat_messages")
    .insert({ user_id: userId, role: "user", content: message.slice(0, 4000), metadata: { status: "processing" } }).select("id").single();
  if (persistError) throw persistError;

  try {
    let action: ActionResult | null = null;
    let reply = "";
    let remember: string[] = [];
    let proposalDropped = false;

    if (intent.bulkDelete) {
      const date = requestedLocalDate(message, timezone, now);
      if (!date) {
        reply = "Which date should I use? For example, “delete all events on November 15.”";
      } else {
        const { data: matching, error } = await supabase.from("events").select("id,title,start_time,end_time,status")
          .eq("user_id", userId).gte("start_time", date.start).lt("start_time", date.end).order("start_time").limit(100);
        if (error) throw error;
        const onDate = (matching ?? []).filter((event) => event.status !== "cancelled" && dateKeyInTimezone(event.start_time, timezone) === date.dateKey);
        if (!onDate.length) {
          reply = `I couldn’t find any events on ${date.dateKey}. Nothing was deleted.`;
        } else {
          const list = onDate.map(({ id, title, start_time, end_time }) => ({ id, title, start_time, end_time }));
          action = { type: "confirm_event_bulk_delete", confirmation_id: randomUUID(), confirmation_status: "pending", date: date.dateKey, event_ids: list.map((event) => event.id), events: list };
          reply = `I found ${list.length} event${list.length === 1 ? "" : "s"} on ${date.dateKey}:\n\n${list.map((event) => `- **${event.title}** — ${formatAccountClock(event.start_time, timezone, timeFormat)}`).join("\n")}\n\nReview the list and use the confirmation button below to delete them.`;
        }
      }
    } else if (intent.lookup) {
      const range = requestedScheduleRange(message, timezone, now) ?? upcomingRange(now, timezone);
      const { data: matching, error } = await supabase.from("events").select("*").eq("user_id", userId)
        .gte("start_time", range.start).lt("start_time", range.end).order("start_time").limit(50);
      if (error) throw error;
      action = scheduleSummary(range, matching ?? [], timezone);
      reply = action.total_count === 0 ? `No events are scheduled for ${range.label}.` : `Here are your scheduled events for ${range.label}.`;
    } else if (geminiConfigured()) {
      try {
        const turn = await generateAssistantTurn(
          buildSystemPrompt({ now, profile, events: knownEvents ?? [], memory }),
          (history ?? []).reverse(),
          message,
        );
        remember = turn.remember ?? [];
        // Models sometimes attach a repeat rule to a one-off event; keep it only when the user asked.
        if (!mentionsRepetition(message)) {
          turn.action.events = turn.action.events?.map(({ recurrence: _ignored, ...event }) => { void _ignored; return event; });
          if (turn.action.event) delete turn.action.event.recurrence;
        }
        action = await toActionResult(turn.action, {
          knownEvents: knownEvents ?? [],
          lookupEvent: async (id) => (await supabase.from("events").select("*").eq("id", id).eq("user_id", userId).maybeSingle()).data,
        });
        proposalDropped = !action && turn.action.type !== "none";
        reply = turn.reply.trim();
      } catch (error) {
        console.error("Gemini API call failed:", error);
        reply = `I couldn’t reach the AI assistant: ${describeGeminiError(error, process.env.GEMINI_MODEL || DEFAULT_MODEL)}`;
      }
    } else {
      // Never invent an event when the AI provider is not configured.
      reply = intent.wantsChange
        ? "AI scheduling is not connected yet. Add a Gemini API key to enable natural-language scheduling, or use the New Event form to add this plan with an exact time."
        : `Hello! I'm nudg, your scheduling assistant. You have ${knownEvents?.length ?? 0} event${knownEvents?.length === 1 ? "" : "s"} around now. Try “Schedule a team sync tomorrow at 3pm” or “What's on this week?”.`;
    }

    // Consistent card captions, and never let the assistant claim a change that did not happen.
    const captions: Record<string, string> = {
      confirm_event: "Review the event details below. Confirm the draft to add it to your calendar.",
      confirm_events: "Review the events below. Confirm to add them all to your calendar.",
      confirm_event_edit: "Review the updated event details below. Confirm to save these changes.",
      confirm_event_delete: "Review the event below. Confirm to delete it from your calendar.",
      select_event: "Choose the event you mean below, and I’ll prepare the requested change.",
    };
    // The card shows the details, so the caption replaces the model's restatement of them.
    if (action && captions[action.type]) reply = captions[action.type];
    if (proposalDropped) {
      // The reply talks about a card that does not exist, so it must not be shown.
      reply = "I couldn’t prepare that change, so your calendar is unchanged. Please try again, naming the event and the new date and time.";
    } else if (!action && intent.wantsChange && (!reply || CLAIMS_CHANGE.test(reply))) {
      reply = "I haven’t changed your calendar yet. Please include the event date and start time so I can prepare a reviewable draft, or use the calendar form.";
    }
    if (!reply) reply = action?.type === "clarify_event" ? String(action.question) : "Done.";

    await supabase.from("chat_messages").insert({ user_id: userId, role: "assistant", content: reply, metadata: action });
    await supabase.from("chat_messages").update({ metadata: { status: "received" } }).eq("id", persisted.id).eq("user_id", userId);
    const summarize = await recordTurn(supabase, userId, memory, { user: message, assistant: reply }, remember);
    return { message: reply, action, summarizeMemory: summarize };
  } catch (error) {
    await supabase.from("chat_messages").update({ metadata: { status: "failed" } }).eq("id", persisted.id).eq("user_id", userId);
    await supabase.from("chat_messages").insert({ user_id: userId, role: "assistant", content: "I couldn’t finish processing that request. Your message is saved; please try again.", metadata: null });
    throw error;
  }
}

/** Load the profile fields the assistant needs. */
export async function loadChatProfile(supabase: SupabaseClient, userId: string): Promise<ChatProfile> {
  const { data } = await supabase.from("profiles").select("timezone,time_format,preferred_name,full_name").eq("id", userId).maybeSingle();
  return {
    timezone: data?.timezone || "UTC",
    timeFormat: data?.time_format === "24h" ? "24h" : "12h",
    preferredName: data?.preferred_name?.trim() || data?.full_name?.trim() || "",
  };
}
