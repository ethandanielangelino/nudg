import { priorityColor } from "@/lib/priority-color";
import { normalizeRecurrenceRule, type RecurrenceRule } from "@/lib/recurrence";

export type EndMode = "fixed" | "finish" | "none";
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

/** The columns of `events` that a user (or the assistant) may set. */
export interface EventFields {
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  end_mode: EndMode;
  all_day: boolean;
  color: string;
  location: string | null;
  priority: (typeof PRIORITIES)[number];
  category: string;
  organization: string | null;
  project: string | null;
  reminder_lead_minutes: number | null;
  reminder_enabled: boolean;
}

export type EventInputResult =
  | { ok: true; fields: EventFields; recurrence: RecurrenceRule | null }
  | { ok: false; error: string };

function optionalText(value: unknown, max: number) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

/**
 * Validate and normalize event input from a form, an API call or an AI draft.
 * A fixed event without a usable end gets a one-hour duration.
 */
export function normalizeEventInput(raw: Record<string, unknown>): EventInputResult {
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 160) : "";
  if (!title) return { ok: false, error: "Give the event a title." };

  const endMode = (raw.end_mode ?? "fixed") as EndMode;
  if (!["fixed", "finish", "none"].includes(endMode)) return { ok: false, error: "Choose a valid end-time option." };

  const start = new Date(String(raw.start_time ?? ""));
  if (!Number.isFinite(start.getTime())) return { ok: false, error: "Choose a valid start date and time." };
  let end = new Date(String(raw.end_time ?? ""));
  if (endMode !== "fixed") end = start;
  else if (!Number.isFinite(end.getTime())) end = new Date(start.getTime() + 60 * 60_000);
  if (endMode === "fixed" && end <= start) return { ok: false, error: "End time must be after start time." };

  const priority = PRIORITIES.includes(raw.priority as never) ? raw.priority as EventFields["priority"] : "normal";
  if (raw.priority != null && raw.priority !== "" && priority !== raw.priority) return { ok: false, error: "Choose a valid priority." };

  const leadRaw = raw.reminder_lead_minutes;
  const lead = leadRaw === "default" || leadRaw === "" || leadRaw == null ? null : Number(leadRaw);
  if (lead !== null && (!Number.isInteger(lead) || lead < 0 || lead > 10080)) {
    return { ok: false, error: "Reminder time must be between 0 minutes and 7 days." };
  }

  let recurrence: RecurrenceRule | null = null;
  if (raw.recurrence != null && raw.recurrence !== "" && raw.recurrence !== false) {
    recurrence = normalizeRecurrenceRule(raw.recurrence);
    if (!recurrence) return { ok: false, error: "Choose a valid repeat rule." };
  }

  return {
    ok: true,
    recurrence,
    fields: {
      title,
      description: optionalText(raw.description, 2000),
      start_time: start.toISOString(),
      end_time: end.toISOString(),
      end_mode: endMode,
      all_day: Boolean(raw.all_day),
      color: priorityColor(priority),
      location: optionalText(raw.location, 200),
      priority,
      category: optionalText(raw.category, 60) ?? "general",
      organization: optionalText(raw.organization, 120),
      project: optionalText(raw.project, 120),
      reminder_lead_minutes: lead,
      reminder_enabled: raw.reminder_enabled !== false,
    },
  };
}
