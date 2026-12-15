import type { SupabaseClient } from "@supabase/supabase-js";

export type RequestedStatus = "attended" | "completed" | "cancelled";
export type EventStatus = RequestedStatus | "attended_late" | "scheduled";

export type StatusOutcome =
  | { kind: "updated"; status: EventStatus; event: { id: string; title: string; status: EventStatus } }
  | { kind: "unchanged"; status: EventStatus; event: { id: string; title: string; status: EventStatus } }
  | { kind: "missing" };

/**
 * Mark a scheduled event attended, completed or cancelled, then stop its
 * reminders and follow-ups. "Attended" after the start time becomes
 * "attended_late". Only a scheduled event can change, so repeated taps are harmless.
 */
export async function applyEventStatus(supabase: SupabaseClient, userId: string, eventId: string, requested: RequestedStatus, now = Date.now()): Promise<StatusOutcome> {
  const { data: current, error: currentError } = await supabase.from("events").select("id,title,start_time,status")
    .eq("id", eventId).eq("user_id", userId).maybeSingle();
  if (currentError) throw currentError;
  if (!current) return { kind: "missing" };
  if (current.status !== "scheduled") return { kind: "unchanged", status: current.status, event: current };

  const status: EventStatus = requested === "attended" && now > Date.parse(current.start_time) ? "attended_late" : requested;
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
  const { error: queueError } = await supabase.from("reminders").update({
    status: "failed", last_error: `Event ${status.replaceAll("_", " ")}.`,
  }).eq("event_id", eventId).eq("user_id", userId).in("status", ["pending", "processing"]);
  if (queueError) console.error("Could not cancel queued reminders for updated event:", queueError.message);
  return { kind: "updated", status, event: updated };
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
