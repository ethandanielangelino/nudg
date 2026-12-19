import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { scheduleEventReminders, startTimeMoved } from "@/lib/reminders";
import { normalizeEventInput } from "@/lib/event-input";
import { createEventSeries, endEventSeries } from "@/lib/series";
import type { CalendarEvent } from "@/lib/types";

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const start = searchParams.get("start");
  const end = searchParams.get("end");

  let query = supabase
    .from("events")
    .select("*")
    .eq("user_id", user.id)
    .order("start_time", { ascending: true });

  if (start) {
    query = query.gte("start_time", start);
  }
  if (end) {
    query = query.lte("end_time", end);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Optional workflow fields are added by a later migration. Do not let a missing
  // reminder delivery column make the entire calendar disappear.
  // Attach each recurring occurrence's rule so the UI can say how it repeats.
  const seriesIds = [...new Set((data ?? []).map((event) => event.series_id).filter(Boolean))];
  const { data: seriesRows } = seriesIds.length
    ? await supabase.from("event_series").select("id,rule,active").eq("user_id", user.id).in("id", seriesIds)
    : { data: [] as Array<{ id: string; rule: unknown; active: boolean }> };
  const rules = new Map((seriesRows ?? []).map((series) => [series.id, series.rule]));
  const visibleEvents = (data ?? []).map((event) => ({ ...event, recurrence: event.series_id ? rules.get(event.series_id) ?? null : null }));
  const eventIds = visibleEvents.map((event) => event.id);
  if (!eventIds.length) return NextResponse.json({ events: [] });
  const { data: reminders, error: reminderError } = await supabase.from("reminders")
    .select("event_id,channel_id,status,remind_at,sent_at,repeat_until_action").eq("user_id", user.id).in("event_id", eventIds);
  if (reminderError) {
    console.warn("Reminder delivery details are unavailable; returning calendar events:", reminderError.message);
    return NextResponse.json({ events: visibleEvents.map((event) => ({ ...event, reminder_deliveries: [] })) });
  }
  const channelIds = [...new Set((reminders ?? []).map((reminder) => reminder.channel_id))];
  const { data: channels, error: channelError } = channelIds.length
    ? await supabase.from("reminder_channels").select("id,channel_type").eq("user_id", user.id).in("id", channelIds)
    : { data: [], error: null };
  if (channelError) {
    console.warn("Reminder channel labels are unavailable; returning calendar events:", channelError.message);
    return NextResponse.json({ events: visibleEvents.map((event) => ({ ...event, reminder_deliveries: [] })) });
  }
  const channelNames = new Map((channels ?? []).map((channel) => [channel.id, channel.channel_type]));
  const deliveriesByEvent = new Map<string, NonNullable<CalendarEvent["reminder_deliveries"]>>();
  for (const reminder of reminders ?? []) {
    const deliveries = deliveriesByEvent.get(reminder.event_id) ?? [];
    deliveries.push({ channel_type: channelNames.get(reminder.channel_id) ?? "notification", status: reminder.status, remind_at: reminder.remind_at, sent_at: reminder.sent_at, repeat_until_action: reminder.repeat_until_action });
    deliveriesByEvent.set(reminder.event_id, deliveries);
  }
  return NextResponse.json({ events: visibleEvents.map((event) => ({ ...event, reminder_deliveries: deliveriesByEvent.get(event.id) ?? [] })) });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const normalized = normalizeEventInput(await request.json());
    if (!normalized.ok) return NextResponse.json({ error: normalized.error }, { status: 400 });

    if (normalized.recurrence) {
      const { data: profile } = await supabase.from("profiles").select("timezone").eq("id", user.id).maybeSingle();
      const { series, events } = await createEventSeries(supabase, user.id, normalized.fields, normalized.recurrence, profile?.timezone || "UTC");
      return NextResponse.json({ event: events[0] ?? null, series, occurrenceCount: events.length });
    }

    const { data, error } = await supabase.from("events").insert({ ...normalized.fields, user_id: user.id }).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    let reminderWarning: string | null = null;
    try {
      await scheduleEventReminders(supabase, user.id, data);
    } catch (reminderError) {
      reminderWarning = reminderError instanceof Error ? reminderError.message : "Could not schedule reminders.";
      console.error("Reminder scheduling failed after event creation:", reminderError);
    }
    return NextResponse.json({ event: data, reminderWarning });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not create event." }, { status: 500 });
  }
}

/** Edits one event. For a recurring event this changes only that occurrence. */
export async function PUT(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json();
    if (!body.id) return NextResponse.json({ error: "Event ID is required." }, { status: 400 });
    const normalized = normalizeEventInput({ ...body, recurrence: null });
    if (!normalized.ok) return NextResponse.json({ error: normalized.error }, { status: 400 });
    const { data: previous, error: previousError } = await supabase.from("events").select("start_time")
      .eq("id", body.id).eq("user_id", user.id).maybeSingle();
    if (previousError) return NextResponse.json({ error: previousError.message }, { status: 500 });
    const { data, error } = await supabase.from("events").update({ ...normalized.fields, updated_at: new Date().toISOString() })
      .eq("id", body.id).eq("user_id", user.id).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    let reminderWarning: string | null = null;
    try { await scheduleEventReminders(supabase, user.id, data, true, startTimeMoved(previous?.start_time, data.start_time)); }
    catch (err) { reminderWarning = err instanceof Error ? err.message : "Could not update reminders."; }
    return NextResponse.json({ event: data, reminderWarning });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not update event." }, { status: 500 });
  }
}

/**
 * DELETE /api/events?id=…            deletes one event (or one occurrence).
 * DELETE /api/events?id=…&scope=series  deletes this occurrence and every later
 *                                      one, and stops the series from repeating.
 */
export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Event ID is required" }, { status: 400 });

  try {
    if (searchParams.get("scope") === "series") {
      const { data: event, error } = await supabase.from("events").select("series_id,start_time").eq("id", id).eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      if (!event) return NextResponse.json({ error: "Event not found." }, { status: 404 });
      if (!event.series_id) return NextResponse.json({ error: "This event does not repeat." }, { status: 400 });
      // Remove this occurrence too, even if it was already marked attended.
      await supabase.from("events").delete().eq("id", id).eq("user_id", user.id);
      const removed = await endEventSeries(supabase, user.id, event.series_id, event.start_time);
      return NextResponse.json({ success: true, removed: removed + 1 });
    }
    const { error } = await supabase.from("events").delete().eq("id", id).eq("user_id", user.id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not delete event." }, { status: 500 });
  }
}
