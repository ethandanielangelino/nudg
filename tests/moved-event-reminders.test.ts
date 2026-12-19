import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { scheduleEventReminders, startTimeMoved } from "@/lib/reminders";

type Row = { event_id: string; user_id: string; channel_id: string; status: string; remind_at: string } & Record<string, unknown>;

/** A tiny in-memory stand-in covering only the queries scheduleEventReminders makes. */
function fakeSupabase(reminders: Row[]) {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    profiles: [{ id: "user", reminder_lead_minutes: 15 }],
    reminder_channels: [{ id: "channel", user_id: "user", channel_type: "telegram", channel_config: { chatId: "1" }, is_active: true }],
    reminders,
  };
  const from = (table: string) => {
    let rows = tables[table];
    let changes: Record<string, unknown> | null = null;
    const query = {
      select: () => query,
      update: (values: Record<string, unknown>) => { changes = values; return query; },
      eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return query; },
      in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[column])); return query; },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      // Every reminder in these tests already exists, so ignoreDuplicates makes this a no-op.
      upsert: async () => ({ error: null }),
      then: (resolve: (value: unknown) => void) => {
        if (changes) rows.forEach((row) => Object.assign(row, changes));
        resolve({ data: rows, error: null });
      },
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

const sentReminder = (): Row => ({
  event_id: "event", user_id: "user", channel_id: "channel", status: "sent",
  remind_at: "2020-01-01T00:00:00.000Z", repeat_until_action: true, follow_up_count: 4,
});
const start = new Date(Date.now() + 86_400_000).toISOString();
const event = { id: "event", start_time: start, reminder_lead_minutes: null, reminder_enabled: true };

describe("reminders for an edited event", () => {
  it("queues a fresh reminder when the event moves after its reminder was sent", async () => {
    const reminder = sentReminder();
    await scheduleEventReminders(fakeSupabase([reminder]), "user", event, true, true);
    expect(reminder).toMatchObject({
      status: "pending", follow_up_count: 0, repeat_until_action: false,
      remind_at: new Date(Date.parse(start) - 15 * 60_000).toISOString(),
    });
  });

  it("does not resend when the start time is unchanged", async () => {
    const reminder = sentReminder();
    await scheduleEventReminders(fakeSupabase([reminder]), "user", event, true);
    expect(reminder).toEqual(sentReminder());
  });

  it("compares instants, not timestamp formatting", () => {
    expect(startTimeMoved("2026-12-20T10:00:00+00:00", "2026-12-20T10:00:00.000Z")).toBe(false);
    expect(startTimeMoved("2026-12-20T10:00:00+00:00", "2026-12-20T11:00:00.000Z")).toBe(true);
    expect(startTimeMoved(undefined, "2026-12-20T11:00:00.000Z")).toBe(false);
  });
});
