import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeEventInput } from "@/lib/event-input";
import { describeRecurrence } from "@/lib/recurrence";
import { scheduleEventReminders, startTimeMoved } from "@/lib/reminders";
import { createEventSeries, endEventSeries } from "@/lib/series";

/**
 * The assistant only proposes changes; they happen here, when the user presses
 * a confirmation button (on the web or in Telegram). Each proposal is locked
 * pending → processing → confirmed so a double tap cannot apply it twice.
 */
export type ConfirmationKind = "event" | "events" | "edit" | "delete" | "bulk_delete" | "discard";

export interface ConfirmationRequest {
  kind: ConfirmationKind;
  confirmationId: string;
  /** The (possibly user-edited) draft. Defaults to the draft stored with the proposal. */
  payload?: unknown;
  /** For deletes: also stop the recurring series from this occurrence on. */
  deleteSeries?: boolean;
}

export interface ConfirmationOutcome {
  status: number;
  body: { message?: string; action?: Record<string, unknown>; error?: string };
}

const EXPECTED_TYPE: Record<Exclude<ConfirmationKind, "discard">, string> = {
  event: "confirm_event", events: "confirm_events", edit: "confirm_event_edit", delete: "confirm_event_delete", bulk_delete: "confirm_event_bulk_delete",
};

/** The confirmation kind for a stored proposal type, e.g. "confirm_event" → "event". */
export function kindForProposalType(type: unknown): Exclude<ConfirmationKind, "discard"> | null {
  const entry = Object.entries(EXPECTED_TYPE).find(([, value]) => value === type);
  return entry ? entry[0] as Exclude<ConfirmationKind, "discard"> : null;
}

const fail = (status: number, error: string): ConfirmationOutcome => ({ status, body: { error } });

export async function applyConfirmation(supabase: SupabaseClient, userId: string, request: ConfirmationRequest, timezone: string): Promise<ConfirmationOutcome> {
  if (!request.confirmationId) return fail(400, "This confirmation is missing or expired.");
  const { data: source, error: sourceError } = await supabase.from("chat_messages")
    .select("id,metadata").eq("user_id", userId).contains("metadata", { confirmation_id: request.confirmationId }).maybeSingle();
  if (sourceError) throw sourceError;
  if (!source) return fail(404, "This proposal is no longer available. Ask nudg to prepare it again.");
  const metadata = source.metadata as Record<string, unknown>;

  // A repeated "confirm" on an event that was already added is a success, not an error.
  if (request.kind === "event" && metadata.confirmation_status === "confirmed" && typeof metadata.event_id === "string") {
    const { data: existing } = await supabase.from("events").select("*").eq("id", metadata.event_id).eq("user_id", userId).maybeSingle();
    if (existing) return { status: 200, body: { message: `“${existing.title}” is already on your calendar.`, action: { type: "event_created", event: existing } } };
  }
  if (request.kind !== "discard" && metadata.type !== EXPECTED_TYPE[request.kind]) return fail(400, "This confirmation does not match the requested action.");
  if (metadata.confirmation_status !== "pending") return fail(409, "This proposal was already handled or has expired.");

  const { data: lock } = await supabase.from("chat_messages")
    .update({ metadata: { ...metadata, confirmation_status: "processing" } })
    .eq("id", source.id).eq("user_id", userId).contains("metadata", { confirmation_status: "pending" }).select("id").maybeSingle();
  if (!lock) return fail(409, "This proposal is already being processed. Refresh to see its status.");

  const release = () => supabase.from("chat_messages").update({ metadata: { ...metadata, confirmation_status: "pending" } }).eq("id", source.id).eq("user_id", userId);
  const finish = async (content: string, action: Record<string, unknown>, replaceCard: boolean) => {
    if (replaceCard) {
      // The proposal card becomes the saved result.
      await supabase.from("chat_messages").update({ content, metadata: { ...action, confirmation_id: request.confirmationId, confirmation_status: "confirmed" } }).eq("id", source.id).eq("user_id", userId);
    } else {
      await supabase.from("chat_messages").update({ metadata: { ...metadata, confirmation_status: "confirmed" } }).eq("id", source.id).eq("user_id", userId);
      await supabase.from("chat_messages").insert({ user_id: userId, role: "assistant", content, metadata: action });
    }
    return { status: 200, body: { message: content, action } };
  };

  try {
    switch (request.kind) {
      case "discard": {
        await supabase.from("chat_messages").update({ metadata: { ...metadata, confirmation_status: "discarded" } }).eq("id", source.id).eq("user_id", userId);
        return { status: 200, body: { message: "Discarded. Your calendar was not changed." } };
      }

      case "event": {
        const normalized = normalizeEventInput((request.payload ?? metadata.event ?? {}) as Record<string, unknown>);
        if (!normalized.ok) { await release(); return fail(400, normalized.error); }
        if (normalized.recurrence) {
          const { series, events } = await createEventSeries(supabase, userId, normalized.fields, normalized.recurrence, timezone);
          const first = events[0] ?? { ...normalized.fields, series_id: series.id };
          const content = `Scheduled “${normalized.fields.title}” (${describeRecurrence(normalized.recurrence).toLowerCase()}) and added ${events.length} upcoming occurrence${events.length === 1 ? "" : "s"} to your calendar.`;
          return finish(content, { type: "event_created", event: first, event_id: (first as { id?: string }).id, recurrence: normalized.recurrence, occurrence_count: events.length }, true);
        }
        const { data: event, error } = await supabase.from("events").insert({ ...normalized.fields, user_id: userId }).select().single();
        if (error) { await release(); return fail(500, "Could not add that event to your calendar."); }
        try { await scheduleEventReminders(supabase, userId, event); }
        catch (reminderError) { console.error("Reminder scheduling failed after chat confirmation:", reminderError); }
        return finish(`Scheduled “${event.title}” and added it to your calendar.`, { type: "event_created", event, event_id: event.id }, true);
      }

      case "events": {
        const drafts = Array.isArray(request.payload) ? request.payload : Array.isArray(metadata.events) ? metadata.events : [];
        const normalized = drafts.map((draft) => normalizeEventInput(draft as Record<string, unknown>));
        const invalid = normalized.find((result) => !result.ok);
        if (!drafts.length || invalid) { await release(); return fail(400, invalid && !invalid.ok ? invalid.error : "These event details are missing."); }
        const rows = normalized.map((result) => ({ ...(result as Extract<typeof result, { ok: true }>).fields, user_id: userId }));
        const { data: created, error } = await supabase.from("events").insert(rows).select();
        if (error) { await release(); return fail(500, "Could not add those events to your calendar."); }
        for (const event of created ?? []) {
          try { await scheduleEventReminders(supabase, userId, event); }
          catch (reminderError) { console.error("Reminder scheduling failed after chat range confirmation:", reminderError); }
        }
        return finish(`Scheduled ${created?.length ?? 0} events and added them to your calendar.`, { type: "events_created", events: created ?? [] }, true);
      }

      case "edit": {
        const eventId = String(metadata.event_id ?? "");
        const normalized = normalizeEventInput({ ...((request.payload ?? metadata.event ?? {}) as Record<string, unknown>), recurrence: null });
        if (!normalized.ok) { await release(); return fail(400, normalized.error); }
        const { data: previous, error: previousError } = await supabase.from("events").select("start_time")
          .eq("id", eventId).eq("user_id", userId).maybeSingle();
        if (previousError) { await release(); return fail(500, previousError.message); }
        const { data: event, error } = await supabase.from("events").update({ ...normalized.fields, updated_at: new Date().toISOString() })
          .eq("id", eventId).eq("user_id", userId).select().maybeSingle();
        if (error || !event) { await release(); return fail(error ? 500 : 404, error?.message ?? "That event could not be found on your calendar."); }
        try { await scheduleEventReminders(supabase, userId, event, true, startTimeMoved(previous?.start_time, event.start_time)); }
        catch (reminderError) { console.error("Reminder scheduling failed after chat edit:", reminderError); }
        return finish(`Updated “${event.title}” on your calendar.`, { type: "event_updated", event }, false);
      }

      case "delete": {
        const eventId = String(metadata.event_id ?? "");
        const { data: existing } = await supabase.from("events").select("id,title,start_time,series_id").eq("id", eventId).eq("user_id", userId).maybeSingle();
        if (!existing) { await release(); return fail(404, "That event could not be found on your calendar."); }
        if (request.deleteSeries && existing.series_id) {
          const count = await endEventSeries(supabase, userId, existing.series_id, existing.start_time);
          return finish(`Stopped “${existing.title}” from repeating and removed ${count} upcoming occurrence${count === 1 ? "" : "s"}.`, { type: "event_deleted", event: { id: eventId, title: existing.title }, series_ended: true }, false);
        }
        const { error } = await supabase.from("events").delete().eq("id", eventId).eq("user_id", userId);
        if (error) { await release(); return fail(500, error.message); }
        return finish(`Deleted “${existing.title}” from your calendar.`, { type: "event_deleted", event: { id: eventId, title: existing.title } }, false);
      }

      case "bulk_delete": {
        const eventIds = Array.isArray(metadata.event_ids) ? metadata.event_ids.filter((id): id is string => typeof id === "string").slice(0, 100) : [];
        if (!eventIds.length) { await release(); return fail(400, "There are no events to delete."); }
        const { data: deleted, error } = await supabase.from("events").delete().eq("user_id", userId).in("id", eventIds).select("id");
        if (error) { await release(); return fail(500, error.message); }
        const count = deleted?.length ?? 0;
        return finish(`Deleted ${count} event${count === 1 ? "" : "s"} from your calendar.`, { type: "event_bulk_deleted", count }, false);
      }
    }
  } catch (error) {
    await release();
    throw error;
  }
}
