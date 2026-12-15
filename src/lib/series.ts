import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventFields } from "@/lib/event-input";
import { expandOccurrences, MATERIALIZE_DAYS, normalizeRecurrenceRule, seriesHasMore, type RecurrenceRule } from "@/lib/recurrence";
import { scheduleEventReminders } from "@/lib/reminders";

type SeriesTemplate = Omit<EventFields, "start_time" | "end_time"> & { duration_minutes: number };

export interface SeriesRow {
  id: string;
  user_id: string;
  rule: RecurrenceRule;
  timezone: string;
  first_start: string;
  template: SeriesTemplate;
  materialized_until: string;
}

function occurrenceRows(series: SeriesRow, fromMs: number, toMs: number) {
  const rule = normalizeRecurrenceRule(series.rule);
  if (!rule) return [];
  const { duration_minutes: duration, ...fields } = series.template;
  return expandOccurrences(rule, { firstStart: series.first_start, timezone: series.timezone }, fromMs, toMs).map((occurrence) => ({
    ...fields,
    user_id: series.user_id,
    series_id: series.id,
    series_index: occurrence.index,
    start_time: occurrence.start.toISOString(),
    end_time: new Date(occurrence.start.getTime() + duration * 60_000).toISOString(),
  }));
}

async function insertOccurrences(supabase: SupabaseClient, series: SeriesRow, fromMs: number, toMs: number) {
  const rows = occurrenceRows(series, fromMs, toMs);
  if (!rows.length) return [];
  // The (series_id, series_index) unique index makes this safe to repeat.
  const { data, error } = await supabase.from("events")
    .upsert(rows, { onConflict: "series_id,series_index", ignoreDuplicates: true }).select();
  if (error) throw error;
  for (const event of data ?? []) {
    try { await scheduleEventReminders(supabase, series.user_id, event); }
    catch (reminderError) { console.error("Reminder scheduling failed for a recurring occurrence:", reminderError); }
  }
  return data ?? [];
}

/** Create a series and write its occurrences for the next MATERIALIZE_DAYS. */
export async function createEventSeries(supabase: SupabaseClient, userId: string, fields: EventFields, rule: RecurrenceRule, timezone: string) {
  const durationMinutes = Math.max(0, Math.round((Date.parse(fields.end_time) - Date.parse(fields.start_time)) / 60_000));
  const { start_time: firstStart, end_time: _end, ...rest } = fields;
  void _end;
  const horizon = Date.now() + MATERIALIZE_DAYS * 86_400_000;
  const { data: series, error } = await supabase.from("event_series").insert({
    user_id: userId, rule, timezone, first_start: firstStart,
    template: { ...rest, duration_minutes: durationMinutes },
    materialized_until: new Date(horizon).toISOString(),
  }).select().single();
  if (error) throw error;
  const events = await insertOccurrences(supabase, series as SeriesRow, Date.parse(firstStart), horizon);
  return { series: series as SeriesRow, events };
}

/** Called by the worker: keep every active series written MATERIALIZE_DAYS ahead. */
export async function extendDueSeries(supabase: SupabaseClient, limit = 50) {
  const horizon = Date.now() + MATERIALIZE_DAYS * 86_400_000;
  // Only extend once a day per series, by waiting until it is a day short of the horizon.
  const threshold = new Date(horizon - 86_400_000).toISOString();
  const { data, error } = await supabase.from("event_series").select("*")
    .eq("active", true).lt("materialized_until", threshold).limit(limit);
  if (error) throw error;
  let created = 0;
  for (const series of (data ?? []) as SeriesRow[]) {
    const events = await insertOccurrences(supabase, series, Date.parse(series.materialized_until), horizon);
    created += events.length;
    // A series that has reached its count or end date stops being checked.
    const rule = normalizeRecurrenceRule(series.rule);
    const finished = !rule || !seriesHasMore(rule, { firstStart: series.first_start, timezone: series.timezone }, horizon);
    const { error: updateError } = await supabase.from("event_series")
      .update({ materialized_until: new Date(horizon).toISOString(), ...(finished ? { active: false } : {}) }).eq("id", series.id);
    if (updateError) throw updateError;
  }
  return created;
}

/**
 * Stop a series from `fromStart` onward: delete those occurrences that have not
 * been attended or completed, and stop generating new ones. Earlier
 * occurrences keep their history.
 */
export async function endEventSeries(supabase: SupabaseClient, userId: string, seriesId: string, fromStart: string) {
  const { data: deleted, error } = await supabase.from("events").delete()
    .eq("user_id", userId).eq("series_id", seriesId).gte("start_time", fromStart).eq("status", "scheduled").select("id");
  if (error) throw error;
  const { data: remaining } = await supabase.from("events").select("id").eq("user_id", userId).eq("series_id", seriesId).limit(1);
  const update = remaining?.length
    ? supabase.from("event_series").update({ active: false }).eq("id", seriesId).eq("user_id", userId)
    : supabase.from("event_series").delete().eq("id", seriesId).eq("user_id", userId);
  const { error: seriesError } = await update;
  if (seriesError) throw seriesError;
  return deleted?.length ?? 0;
}
