import type { SupabaseClient } from "@supabase/supabase-js";
import { scheduleEventReminders, skipReminders } from "@/lib/reminders";

export type RequestedStatus = "attended" | "completed" | "cancelled";
export type EventStatus = RequestedStatus | "attended_late" | "scheduled";

export type StatusOutcome =
  | { kind: "updated"; status: EventStatus; event: { id: string; title: string; status: EventStatus } }
  | { kind: "unchanged"; status: EventStatus; event: { id: string; title: string; status: EventStatus } }
  | { kind: "missing" };

/**
 * How long after the start an "Attended" tap still counts as on time. People
 * often tap a reminder a few minutes after they actually arrived.
 */
export const ON_TIME_GRACE_MINUTES = 15;

/** "Attended" more than the grace period after the start becomes "attended_late". */
export function resolveRequestedStatus(requested: RequestedStatus, startTime: string, now = Date.now()): EventStatus {
  if (requested !== "attended") return requested;
  const start = Date.parse(startTime);
  if (!Number.isFinite(start)) return "attended";
  return now > start + ON_TIME_GRACE_MINUTES * 60_000 ? "attended_late" : "attended";
}

/**
 * Mark a scheduled event attended, completed or cancelled, then stop its
 * reminders and follow-ups. "Attended" well after the start time becomes
 * "attended_late" (see resolveRequestedStatus). Only a scheduled event can
 * change, so repeated taps are harmless.
 */
export async function applyEventStatus(supabase: SupabaseClient, userId: string, eventId: string, requested: RequestedStatus, now = Date.now()): Promise<StatusOutcome> {
  const { data: current, error: currentError } = await supabase.from("events").select("id,title,start_time,status")
    .eq("id", eventId).eq("user_id", userId).maybeSingle();
  if (currentError) throw currentError;
  if (!current) return { kind: "missing" };
  if (current.status !== "scheduled") return { kind: "unchanged", status: current.status, event: current };

  const status = resolveRequestedStatus(requested, current.start_time, now);
  const { data: updated, error } = await supabase.from("events").update({ status, updated_at: new Date(now).toISOString() })
    .eq("id", eventId).eq("user_id", userId).eq("status", "scheduled").select("id,title,status").maybeSingle();
  if (error) throw error;
  if (!updated) {
    const { data: latest } = await supabase.from("events").select("id,title,status").eq("id", eventId).eq("user_id", userId).maybeSingle();
    return latest ? { kind: "unchanged", status: latest.status, event: latest } : { kind: "missing" };
  }

  const { error: reminderError } = await supabase.from("reminders").update({
    repeat_until_action: false, locked_at: null,
  }).eq("event_id", eventId).eq("user_id", userId);
  if (reminderError) console.error("Could not stop follow-ups for updated event:", reminderError.message);
  const { error: queueError } = await skipReminders((reminderStatus) => supabase.from("reminders").update({
    status: reminderStatus, last_error: `Event ${status.replaceAll("_", " ")}.`,
  }).eq("event_id", eventId).eq("user_id", userId).in("status", ["pending", "processing"]));
  if (queueError) console.error("Could not cancel queued reminders for updated event:", queueError.message);
  return { kind: "updated", status, event: updated };
}

/**
 * Undo a status change: the event goes back to "scheduled". If it has not
 * started yet its reminders are queued again; if it already started they stay off.
 */
export async function resetEventStatus(supabase: SupabaseClient, userId: string, eventId: string): Promise<StatusOutcome & { reminderWarning?: string | null }> {
  const { data: current, error: currentError } = await supabase.from("events")
    .select("id,title,status,start_time,reminder_lead_minutes,reminder_enabled").eq("id", eventId).eq("user_id", userId).maybeSingle();
  if (currentError) throw currentError;
  if (!current) return { kind: "missing" };
  if (current.status === "scheduled") return { kind: "unchanged", status: "scheduled", event: current };

  const { data: updated, error } = await supabase.from("events").update({ status: "scheduled", updated_at: new Date().toISOString() })
    .eq("id", eventId).eq("user_id", userId).eq("status", current.status).select("id,title,status").maybeSingle();
  if (error) throw error;
  if (!updated) {
    const { data: latest } = await supabase.from("events").select("id,title,status").eq("id", eventId).eq("user_id", userId).maybeSingle();
    return latest ? { kind: "unchanged", status: latest.status, event: latest } : { kind: "missing" };
  }

  let reminderWarning: string | null = null;
  try { await scheduleEventReminders(supabase, userId, current, true); }
  catch (cause) { reminderWarning = cause instanceof Error ? cause.message : "Could not restore reminders."; }
  return { kind: "updated", status: "scheduled", event: updated, reminderWarning };
}

/**
 * Push this event's next reminder on one channel back by `minutes`. Works for
 * both a not-yet-sent reminder and an active follow-up.
 */
export async function snoozeEventReminder(supabase: SupabaseClient, userId: string, eventId: string, channelId: string, minutes: number, now = Date.now()) {
  const { data: event } = await supabase.from("events").select("status").eq("id", eventId).eq("user_id", userId).maybeSingle();
  if (!event || event.status !== "scheduled") return false;
  const { data, error } = await supabase.from("reminders").update({
    remind_at: new Date(now + minutes * 60_000).toISOString(),
    repeat_until_action: true,
    locked_at: null,
  }).eq("event_id", eventId).eq("user_id", userId).eq("channel_id", channelId).in("status", ["pending", "sent"]).select("id");
  if (error) throw error;
  return Boolean(data?.length);
}
