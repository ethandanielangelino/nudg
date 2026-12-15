import { NextResponse } from "next/server";
import { verifyEventActionToken } from "@/lib/event-actions";
import { applyEventStatus } from "@/lib/event-status";
import { adminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const token = new URL(request.url).searchParams.get("token") || "";
    const claims = verifyEventActionToken(token);
    if (!claims) return NextResponse.json({ error: "This event link is invalid or expired." }, { status: 401 });
    const supabase = adminClient();
    const { data: rawEvent, error } = await supabase.from("events")
      .select("*")
      .eq("id", claims.eventId).eq("user_id", claims.userId).maybeSingle();
    if (error) throw error;
    if (!rawEvent) return NextResponse.json({ error: "This event is no longer available." }, { status: 404 });
    const data = {
      id: rawEvent.id,
      title: rawEvent.title,
      description: rawEvent.description,
      start_time: rawEvent.start_time,
      end_time: rawEvent.end_time,
      all_day: rawEvent.all_day,
      end_mode: rawEvent.end_mode ?? "fixed",
      location: rawEvent.location,
      priority: rawEvent.priority ?? "normal",
      category: rawEvent.category ?? "general",
      organization: rawEvent.organization,
      project: rawEvent.project,
      status: rawEvent.status ?? "scheduled",
      reminder_enabled: rawEvent.reminder_enabled !== false,
    };
    const { data: reminders, error: reminderError } = await supabase.from("reminders")
      .select("channel_id,status,remind_at,sent_at,attempts")
      .eq("event_id", claims.eventId).eq("user_id", claims.userId).order("remind_at", { ascending: true });
    if (reminderError) throw reminderError;
    const channelIds = [...new Set((reminders ?? []).map((reminder) => reminder.channel_id))];
    const { data: channels, error: channelError } = channelIds.length
      ? await supabase.from("reminder_channels").select("id,channel_type").in("id", channelIds).eq("user_id", claims.userId)
      : { data: [], error: null };
    if (channelError) throw channelError;
    const channelNames = new Map((channels ?? []).map((channel) => [channel.id, channel.channel_type]));
    const { data: profile } = await supabase.from("profiles").select("time_format, timezone").eq("id", claims.userId).maybeSingle();
    return NextResponse.json({ event: data, timeFormat: profile?.time_format === "24h" ? "24h" : "12h", timezone: typeof profile?.timezone === "string" ? profile.timezone : null, reminders: (reminders ?? []).map((reminder) => ({ ...reminder, sent_at: reminder.sent_at ?? null, attempts: reminder.attempts ?? 0, channel_type: channelNames.get(reminder.channel_id) ?? "notification" })) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load event." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const claims = verifyEventActionToken(typeof body.token === "string" ? body.token : "");
    const status = body.status;
    if (!claims) return NextResponse.json({ error: "This event link is invalid or expired." }, { status: 401 });
    if (!["attended", "completed", "cancelled"].includes(status)) return NextResponse.json({ error: "Choose a valid event action." }, { status: 400 });
    const outcome = await applyEventStatus(adminClient(), claims.userId, claims.eventId, status);
    if (outcome.kind === "missing") return NextResponse.json({ error: "This event is no longer available." }, { status: 404 });
    if (outcome.kind === "unchanged") {
      const sameAction = outcome.status === status || (status === "attended" && outcome.status === "attended_late");
      if (!sameAction) return NextResponse.json({ error: "This event has already been updated." }, { status: 409 });
    }
    return NextResponse.json({ event: outcome.event });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update event." }, { status: 500 });
  }
}
