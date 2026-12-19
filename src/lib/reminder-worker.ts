import type { SupabaseClient } from "@supabase/supabase-js";
import { channelDestination, decryptChannelConfig } from "@/lib/channel-secrets";
import { dateKeyInTimezone, localDateRangeFromKey } from "@/lib/dates";
import { buildDigest, digestDue, type DigestProfile } from "@/lib/digest";
import { createEventActionToken, createTelegramButton, eventButtonExpiry } from "@/lib/event-actions";
import { primaryOutcome } from "@/lib/event-kind";
import { skipReminders } from "@/lib/reminders";
import { followUpNote, nextFollowUpAt } from "@/lib/follow-ups";
import {
  sendDiscordReminder, sendEmailReminder, sendPlainMessage, sendTelegramReminder, sendWhatsAppReminder,
  type NotificationPayload,
} from "@/lib/notifications";

type DueReminder = {
  id: string; event_id: string; user_id: string; channel_id: string;
  remind_at: string; attempts: number; follow_up_count: number; status: string;
};

export interface WorkerResult { sent: number; followUps: number; retried: number; failed: number; skipped: number }

const BATCH_SIZE = 50;
const CONCURRENCY = 5;
const RETRY_DELAYS_MINUTES = [2, 10, 30];
const MAX_ATTEMPTS = 3;
const STALE_LOCK_MS = 10 * 60_000;

async function deliver(channelType: string, payload: NotificationPayload): Promise<{ success: boolean; error?: string }> {
  switch (channelType) {
    case "email": return sendEmailReminder(payload);
    case "telegram": return sendTelegramReminder(payload);
    case "discord": return sendDiscordReminder(payload);
    case "whatsapp": return sendWhatsAppReminder(payload);
    default: return { success: false, error: "Unsupported reminder channel." };
  }
}

function describeError(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "Notification delivery failed.";
}

/** Run `task` over `items` with at most `limit` in flight. */
async function runPool<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await task(item);
    }
  });
  await Promise.all(workers);
}

/**
 * Send due reminders and follow-ups. Keeps claiming batches until the queue is
 * empty or `budgetMs` is spent, so a busy minute does not fall behind.
 */
export async function processDueReminders(supabase: SupabaseClient, appOrigin: string, budgetMs = 45_000): Promise<WorkerResult> {
  const startedAt = Date.now();
  const result: WorkerResult = { sent: 0, followUps: 0, retried: 0, failed: 0, skipped: 0 };

  const { error: unlockError } = await supabase.from("reminders")
    .update({ status: "pending", locked_at: null })
    .eq("status", "processing").lt("locked_at", new Date(startedAt - STALE_LOCK_MS).toISOString());
  if (unlockError) throw unlockError;

  const profileCache = new Map<string, Promise<{ timezone?: string; time_format?: string; follow_ups_enabled?: boolean } | null>>();
  const loadProfile = (userId: string) => {
    if (!profileCache.has(userId)) {
      profileCache.set(userId, Promise.resolve(supabase.from("profiles").select("timezone,time_format,follow_ups_enabled").eq("id", userId).maybeSingle()).then(({ data }) => data));
    }
    return profileCache.get(userId)!;
  };

  while (Date.now() - startedAt < budgetMs) {
    const now = new Date();
    const { data: due, error: dueError } = await supabase.from("reminders")
      .select("id, event_id, user_id, channel_id, remind_at, attempts, follow_up_count, status")
      .or("status.eq.pending,and(status.eq.sent,repeat_until_action.eq.true)")
      .lte("remind_at", now.toISOString())
      .order("remind_at", { ascending: true }).limit(BATCH_SIZE);
    if (dueError) throw dueError;
    if (!due?.length) break;

    let claimedAny = false;
    await runPool(due as DueReminder[], CONCURRENCY, async (reminder) => {
      // The conditional update is the claim lock that stops overlapping runs from double sending.
      let claimQuery = supabase.from("reminders")
        .update({ status: "processing", locked_at: new Date().toISOString() })
        .eq("id", reminder.id).eq("status", reminder.status).lte("remind_at", now.toISOString());
      // A follow-up stopped since it was listed (event marked attended) must not be claimed.
      if (reminder.status === "sent") claimQuery = claimQuery.eq("repeat_until_action", true);
      const { data: claim, error: claimError } = await claimQuery.select("id").maybeSingle();
      if (claimError) throw claimError;
      if (!claim) return;
      claimedAny = true;
      const outcome = await sendOne(supabase, reminder, appOrigin, loadProfile);
      result[outcome] += 1;
    });
    // Everything in the batch was claimed by another run; let it finish.
    if (!claimedAny || due.length < BATCH_SIZE) break;
  }
  return result;
}

async function sendOne(
  supabase: SupabaseClient,
  reminder: DueReminder,
  appOrigin: string,
  loadProfile: (userId: string) => Promise<{ timezone?: string; time_format?: string; follow_ups_enabled?: boolean } | null>,
): Promise<keyof WorkerResult> {
  const isFollowUp = reminder.status === "sent";
  try {
    const [{ data: event, error: eventError }, { data: channel, error: channelError }, profile] = await Promise.all([
      supabase.from("events").select("*").eq("id", reminder.event_id).eq("user_id", reminder.user_id).maybeSingle(),
      supabase.from("reminder_channels").select("channel_type, channel_config, is_active").eq("id", reminder.channel_id).eq("user_id", reminder.user_id).maybeSingle(),
      loadProfile(reminder.user_id),
    ]);
    if (eventError) throw eventError;
    if (channelError) throw channelError;
    if (!event || event.status !== "scheduled" || !channel || !channel.is_active || event.reminder_enabled === false) {
      const reason = !event ? "Event no longer exists."
        : event.status !== "scheduled" ? `Event ${String(event.status).replaceAll("_", " ")}.`
        : event.reminder_enabled === false ? "No reminder requested for this event."
        : "Reminder channel is disabled or has no destination.";
      const { error: stopError } = isFollowUp
        ? await supabase.from("reminders").update({ status: "sent", repeat_until_action: false, locked_at: null }).eq("id", reminder.id)
        : await skipReminders((status) => supabase.from("reminders").update({
          status, repeat_until_action: false, locked_at: null, last_error: reason,
        }).eq("id", reminder.id));
      if (stopError) console.error("Could not mark reminder as not needed:", stopError.message);
      return "skipped";
    }

    const to = channelDestination(channel.channel_type, decryptChannelConfig(channel.channel_config));
    if (!to) throw new Error("No destination is configured for this channel.");

    const manageUrl = new URL("/event-action", appOrigin);
    manageUrl.searchParams.set("token", createEventActionToken(event.id, reminder.user_id, event.start_time));
    const buttonExpiry = eventButtonExpiry(event.start_time);
    const followUpsEnabled = profile?.follow_ups_enabled !== false;
    const nowMs = Date.now();
    const nextAt = followUpsEnabled ? nextFollowUpAt({
      channelType: channel.channel_type,
      followUpsSent: isFollowUp ? reminder.follow_up_count + 1 : 0,
      eventStart: event.start_time, eventEnd: event.end_time, endMode: event.end_mode, now: nowMs,
    }) : null;

    const delivery = await deliver(channel.channel_type, {
      to,
      title: event.title,
      description: event.description ?? undefined,
      startTime: event.start_time,
      endTime: event.end_time,
      endMode: event.end_mode,
      allDay: event.all_day,
      timezone: profile?.timezone || "UTC",
      timeFormat: profile?.time_format === "24h" ? "24h" : "12h",
      priority: event.priority,
      category: event.category,
      organization: event.organization ?? undefined,
      project: event.project ?? undefined,
      location: event.location ?? undefined,
      manageUrl: manageUrl.toString(),
      telegramWebhookOrigin: appOrigin,
      telegramButtons: [
        [
          primaryOutcome(event) === "completed"
            ? { text: "✓ Done", callback_data: createTelegramButton({ kind: "completed", eventId: event.id }, buttonExpiry) }
            : { text: "✓ Attended", callback_data: createTelegramButton({ kind: "attended", eventId: event.id }, buttonExpiry) },
          { text: "✕ Cancel event", callback_data: createTelegramButton({ kind: "cancelled", eventId: event.id }, buttonExpiry) },
        ],
        [
          { text: "⏱ Snooze 10 min", callback_data: createTelegramButton({ kind: "snooze", eventId: event.id, minutes: 10 }, buttonExpiry) },
          { text: "⏱ Snooze 1 hour", callback_data: createTelegramButton({ kind: "snooze", eventId: event.id, minutes: 60 }, buttonExpiry) },
        ],
      ],
      isFollowUp,
      followUpNote: nextAt ? followUpNote(channel.channel_type) : undefined,
    });
    if (!delivery.success) throw new Error(delivery.error || "Notification provider rejected the message.");

    const { error } = await supabase.from("reminders").update({
      status: "sent", attempts: 0, last_error: null, locked_at: null,
      repeat_until_action: Boolean(nextAt),
      follow_up_count: isFollowUp ? reminder.follow_up_count + 1 : 0,
      ...(nextAt ? { remind_at: nextAt.toISOString() } : {}),
      ...(isFollowUp ? {} : { sent_at: new Date().toISOString() }),
    }).eq("id", reminder.id);
    if (error) throw error;
    return isFollowUp ? "followUps" : "sent";
  } catch (error) {
    const message = describeError(error).slice(0, 500);
    if (isFollowUp) {
      // A failed follow-up is not worth retrying; stop nagging on this channel.
      await supabase.from("reminders").update({ status: "sent", repeat_until_action: false, locked_at: null, last_error: message }).eq("id", reminder.id);
      return "failed";
    }
    const attempts = reminder.attempts + 1;
    const isFinal = attempts >= MAX_ATTEMPTS;
    const delayMinutes = RETRY_DELAYS_MINUTES[attempts - 1] ?? 30;
    const { error: updateError } = await supabase.from("reminders").update({
      status: isFinal ? "failed" : "pending", attempts, last_error: message, locked_at: null,
      ...(isFinal ? {} : { remind_at: new Date(Date.now() + delayMinutes * 60_000).toISOString() }),
    }).eq("id", reminder.id);
    if (updateError) console.error("Could not record reminder failure:", updateError.message);
    return isFinal ? "failed" : "retried";
  }
}

/** Send each opted-in user their morning agenda once per local day. */
export async function sendDailyDigests(supabase: SupabaseClient, appOrigin: string, now = new Date()) {
  const { data: profiles, error } = await supabase.from("profiles")
    .select("id,timezone,time_format,preferred_name,full_name,daily_digest_enabled,daily_digest_hour,last_digest_date")
    .eq("daily_digest_enabled", true).limit(500);
  if (error) throw error;
  let sent = 0;
  for (const profile of (profiles ?? []) as Array<DigestProfile & { id: string; time_format?: string; preferred_name?: string; full_name?: string }>) {
    if (!digestDue(profile, now)) continue;
    const timezone = profile.timezone || "UTC";
    const today = dateKeyInTimezone(now, timezone);
    // Claim today's digest first so overlapping runs never send it twice.
    const { data: claim } = await supabase.from("profiles").update({ last_digest_date: today })
      .eq("id", profile.id).or(`last_digest_date.is.null,last_digest_date.lt.${today}`).select("id").maybeSingle();
    if (!claim) continue;

    const range = localDateRangeFromKey(today, timezone);
    const [{ data: events }, { data: channels }] = await Promise.all([
      supabase.from("events").select("title,start_time,end_time,end_mode,all_day,location,priority,status")
        .eq("user_id", profile.id).gte("start_time", range.start).lt("start_time", range.end).order("start_time").limit(50),
      supabase.from("reminder_channels").select("channel_type,channel_config").eq("user_id", profile.id).eq("is_active", true),
    ]);
    const message = buildDigest(events ?? [], {
      timezone, timeFormat: profile.time_format === "24h" ? "24h" : "12h",
      name: profile.preferred_name?.trim() || profile.full_name?.trim()?.split(" ")[0] || undefined,
      now, appUrl: new URL("/dashboard", appOrigin).toString(),
    });
    let delivered = false;
    for (const channel of channels ?? []) {
      const to = channelDestination(channel.channel_type, decryptChannelConfig(channel.channel_config));
      if (!to) continue;
      const outcome = await sendPlainMessage(channel.channel_type, to, message);
      if (outcome.success) delivered = true;
      else console.warn(`Daily digest via ${channel.channel_type} failed:`, outcome.error);
    }
    // One attempt per day: a failing provider should not be retried every minute.
    if (delivered) sent += 1;
  }
  return sent;
}
