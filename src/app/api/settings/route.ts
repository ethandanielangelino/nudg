import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { channelDestination, decryptChannelConfig, destinationLookupHash, encryptChannelConfig } from "@/lib/channel-secrets";
import { ensureTelegramWebhook, publicAppOrigin } from "@/lib/telegram";
import type { ReminderChannel } from "@/lib/types";
import { scheduleEventReminders, skipReminders } from "@/lib/reminders";

const CHANNEL_TYPES = ["email", "telegram", "discord", "whatsapp"] as const;
type ChannelType = (typeof CHANNEL_TYPES)[number];
type ChannelValues = {
  email: string;
  telegramChatId: string;
  discordWebhook: string;
  whatsappPhone: string;
};

const EMPTY_VALUES: ChannelValues = {
  email: "",
  telegramChatId: "",
  discordWebhook: "",
  whatsappPhone: "",
};

function hasChannelValue(type: ChannelType, config: Record<string, string>) {
  return Boolean(channelDestination(type, config));
}

function isMissingRelationError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: string; message?: string };
  return record.code === "PGRST205" || record.code === "42P01" ||
    record.message?.includes("Could not find the table") ||
    record.message?.includes("relation \"reminder_channels\" does not exist");
}

async function saveProfilePreferences(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  updates: Record<string, string | number | boolean | null>,
) {
  const fullUpdate = await supabase.from("profiles")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("id", userId);
  if (!fullUpdate.error) return [];

  const warnings: string[] = [];
  for (const [column, value] of Object.entries(updates)) {
    if (column === "timezone") {
      const timezoneUpdate = await supabase.from("profiles")
        .update({ timezone: value, updated_at: new Date().toISOString() })
        .eq("id", userId);
      if (timezoneUpdate.error) throw timezoneUpdate.error;
      continue;
    }
    const fieldUpdate = await supabase.from("profiles")
      .update({ [column]: value, updated_at: new Date().toISOString() })
      .eq("id", userId);
    if (fieldUpdate.error) {
      warnings.push(`${column} preference`);
    }
  }
  return warnings;
}

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const [{ data: profile, error: profileError }, { data: rows, error: channelsError }] = await Promise.all([
      supabase.from("profiles").select("timezone, timezone_auto, reminder_lead_minutes, time_format, preferred_name, full_name, daily_digest_enabled, daily_digest_hour, follow_ups_enabled").eq("id", user.id).maybeSingle(),
      supabase.from("reminder_channels").select("id, channel_type, channel_config, is_active").eq("user_id", user.id),
    ]);
    let profileValues = profile;
    if (profileError) {
      const { data: fallbackProfile, error: fallbackError } = await supabase
        .from("profiles")
        .select("timezone, timezone_auto, reminder_lead_minutes, time_format, full_name")
        .eq("id", user.id)
        .maybeSingle();
      if (fallbackError) {
        const { data: timezoneProfile, error: timezoneError } = await supabase
          .from("profiles")
          .select("timezone, full_name")
          .eq("id", user.id)
          .maybeSingle();
        if (timezoneError) throw timezoneError;
        profileValues = timezoneProfile as typeof profile;
      } else {
        profileValues = fallbackProfile as typeof profile;
      }
    }
    let channelRows = rows;
    if (channelsError) {
      if (!isMissingRelationError(channelsError)) throw channelsError;
      channelRows = null;
    }

    const values: ChannelValues = { ...EMPTY_VALUES, email: user.email ?? "" };
    const activeChannels: Record<ChannelType, boolean> = {
      email: false, telegram: false, discord: false, whatsapp: false,
    };
    const configuredChannels: Record<ChannelType, boolean> = {
      email: false, telegram: false, discord: false, whatsapp: false,
    };

    for (const row of (channelRows ?? []) as Pick<ReminderChannel, "id" | "channel_type" | "channel_config" | "is_active">[]) {
      const type = row.channel_type as ChannelType;
      if (!CHANNEL_TYPES.includes(type)) continue;
      const config = decryptChannelConfig(row.channel_config);
      configuredChannels[type] = hasChannelValue(type, config);
      activeChannels[type] = row.is_active;

      // Migrate legacy plaintext settings into authenticated ciphertext.
      if (!("encrypted" in (row.channel_config ?? {}))) {
        const { error } = await supabase.from("reminder_channels")
          .update({ channel_config: { encrypted: encryptChannelConfig(config) } })
          .eq("id", row.id).eq("user_id", user.id);
        if (error) throw error;
      }

      if (type === "email") values.email = config.email ?? "";
      if (type === "telegram") values.telegramChatId = config.chatId ?? "";
      if (type === "whatsapp") values.whatsappPhone = config.phoneNumber ?? "";
      // Discord webhooks are intentionally never returned to the browser.
    }

    return NextResponse.json({
      values,
      activeChannels,
      configuredChannels,
      timezone: profileValues?.timezone || "UTC",
      timezoneAuto: profileValues?.timezone_auto !== false,
      preferredName: profileValues?.preferred_name?.trim() || profileValues?.full_name?.trim() || user.user_metadata?.full_name || "",
      leadTime: String(profileValues?.reminder_lead_minutes ?? 15),
      timeFormat: profileValues?.time_format === "24h" ? "24h" : "12h",
      dailyDigestEnabled: profileValues?.daily_digest_enabled === true,
      dailyDigestHour: profileValues?.daily_digest_hour ?? 7,
      followUpsEnabled: profileValues?.follow_ups_enabled !== false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load settings.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await request.json();
    const timezone = typeof body.timezone === "string" ? body.timezone : "UTC";
    const timezoneAuto = body.timezoneAuto !== false;
    const preferredName = typeof body.preferredName === "string"
      ? body.preferredName.trim().slice(0, 60)
      : null;

    if (body.values === undefined && body.activeChannels === undefined) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: timezone });
      } catch {
        return NextResponse.json({ error: "Choose a valid timezone." }, { status: 400 });
      }
      const warnings = await saveProfilePreferences(supabase, user.id, {
        timezone,
        timezone_auto: timezoneAuto,
        ...(preferredName !== null ? { preferred_name: preferredName || null } : {}),
      });
      return NextResponse.json({
        success: true,
        preferencesWarning: warnings.length
          ? `Saved timezone, but these preferences need database migrations: ${warnings.join(", ")}.`
          : null,
      });
    }
    const timeFormat = body.timeFormat === "24h" ? "24h" : body.timeFormat === "12h" ? "12h" : null;
    if (!timeFormat) return NextResponse.json({ error: "Choose either 12-hour or 24-hour time." }, { status: 400 });
    const leadTime = Number(body.leadTime);
    const validLeadTimes = [5, 15, 30, 60, 1440];
    if (!validLeadTimes.includes(leadTime)) {
      return NextResponse.json({ error: "Choose a valid reminder lead time." }, { status: 400 });
    }
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      return NextResponse.json({ error: "Choose a valid timezone." }, { status: 400 });
    }

    const values = body.values as ChannelValues | undefined;
    const active = body.activeChannels as Partial<Record<ChannelType, boolean>> | undefined;
    if (!values || !active) return NextResponse.json({ error: "Channel settings are missing." }, { status: 400 });

    const { data: existingRows, error: existingError } = await supabase
      .from("reminder_channels").select("id, channel_type, channel_config")
      .eq("user_id", user.id);
    if (existingError) throw existingError;
    const existing = new Map((existingRows ?? []).map((row) => [row.channel_type as ChannelType, row]));

    const entries: Array<{ type: ChannelType; config: Record<string, string> }> = [
      { type: "email", config: { email: values.email?.trim() ?? "" } },
      { type: "telegram", config: { chatId: values.telegramChatId?.trim() ?? "" } },
      { type: "discord", config: { webhookUrl: values.discordWebhook?.trim() ?? "" } },
      { type: "whatsapp", config: { phoneNumber: values.whatsappPhone?.trim() ?? "" } },
    ];

    for (const entry of entries) {
      const previous = existing.get(entry.type);
      const priorConfig = previous ? decryptChannelConfig(previous.channel_config) : {};
      // An empty Discord field means “keep the saved webhook”; only replace it when a new URL is entered.
      if (entry.type === "discord" && !entry.config.webhookUrl) {
        entry.config.webhookUrl = priorConfig.webhookUrl ?? "";
      }
    }

    const missingDestinations = entries
      .filter((entry) => active[entry.type])
      .filter((entry) => !hasChannelValue(entry.type, entry.config))
      .map((entry) => entry.type);
    if (missingDestinations.length) {
      return NextResponse.json({
        error: `Add destination information for: ${missingDestinations.join(", ")}.`,
        missingDestinations,
      }, { status: 400 });
    }

    const digestHour = Number(body.dailyDigestHour ?? 7);
    if (!Number.isInteger(digestHour) || digestHour < 0 || digestHour > 23) {
      return NextResponse.json({ error: "Choose a valid hour for the daily digest." }, { status: 400 });
    }

    const profileWarnings = await saveProfilePreferences(supabase, user.id, {
      timezone,
      timezone_auto: timezoneAuto,
      preferred_name: preferredName || null,
      reminder_lead_minutes: leadTime,
      time_format: timeFormat,
      daily_digest_enabled: body.dailyDigestEnabled === true,
      daily_digest_hour: digestHour,
      follow_ups_enabled: body.followUpsEnabled !== false,
    });

    for (const entry of entries) {
      const previous = existing.get(entry.type);
      const encrypted = { encrypted: encryptChannelConfig(entry.config) };
      const destination = channelDestination(entry.type, entry.config);
      const channelRow = {
        channel_config: encrypted,
        is_active: Boolean(active[entry.type]),
        // Lets an incoming Telegram message be matched to this account.
        destination_hash: destination ? destinationLookupHash(entry.type, destination) : null,
      };
      const result = previous
        ? await supabase.from("reminder_channels").update(channelRow).eq("id", previous.id).eq("user_id", user.id)
        : await supabase.from("reminder_channels").insert({ ...channelRow, user_id: user.id, channel_type: entry.type });
      if (result.error) throw result.error;
    }

    const { data: savedChannels, error: savedChannelsError } = await supabase.from("reminder_channels")
      .select("id, channel_type, channel_config, is_active").eq("user_id", user.id);
    if (savedChannelsError) throw savedChannelsError;
    const isReady = (channel: { channel_type: string; channel_config: unknown; is_active: boolean }) => {
      if (!channel.is_active || !CHANNEL_TYPES.includes(channel.channel_type as ChannelType)) return false;
      const config = decryptChannelConfig(channel.channel_config);
      return hasChannelValue(channel.channel_type as ChannelType, config);
    };
    const activeIds = (savedChannels ?? []).filter(isReady).map((channel) => channel.id);
    const inactiveIds = (savedChannels ?? []).filter((channel) => !isReady(channel)).map((channel) => channel.id);
    if (inactiveIds.length) {
      const { error } = await skipReminders((status) => supabase.from("reminders").update({
        status, locked_at: null, last_error: "Reminder channel is disabled or has no destination.",
      }).eq("user_id", user.id).eq("status", "pending").in("channel_id", inactiveIds));
      if (error) throw error;
    }

    let reminderWarning: string | null = null;
    const { data: upcomingEvents, error: eventsError } = await supabase.from("events")
      .select("id, start_time, reminder_lead_minutes, reminder_enabled").eq("user_id", user.id)
      .eq("status", "scheduled").gt("start_time", new Date().toISOString()).order("start_time", { ascending: true }).limit(500);
    if (eventsError) {
      reminderWarning = "Preferences saved, but nudg could not update reminders for existing events.";
    } else {
      try {
        for (const event of upcomingEvents ?? []) {
          if (event.reminder_enabled === false) {
            await scheduleEventReminders(supabase, user.id, event, true);
            continue;
          }
          const start = new Date(event.start_time).getTime();
          const eventLeadTime = event.reminder_lead_minutes ?? leadTime;
          const remindAt = new Date(Math.max(Date.now(), start - eventLeadTime * 60_000)).toISOString();
          if (activeIds.length) {
            const { error } = await supabase.from("reminders").update({
              status: "pending", remind_at: remindAt, attempts: 0, last_error: null, locked_at: null,
            }).eq("user_id", user.id).eq("event_id", event.id)
              .in("channel_id", activeIds).in("status", ["pending", "failed", "skipped"]);
            if (error) throw error;
          }
          await scheduleEventReminders(supabase, user.id, event, true);
        }
      } catch (error) {
        console.error("Could not update reminders for existing events:", error);
        reminderWarning = "Preferences saved, but nudg could not update reminders for existing events.";
      }
    }

    let telegramWarning: string | null = null;
    if (active.telegram && process.env.TELEGRAM_BOT_TOKEN) {
      try {
        const ready = await ensureTelegramWebhook(publicAppOrigin(request.url), true);
        if (!ready) telegramWarning = "Telegram buttons and chat need a public HTTPS address; set NEXT_PUBLIC_APP_URL to your deployed site.";
      } catch (error) {
        telegramWarning = `Telegram is saved, but its webhook could not be registered: ${error instanceof Error ? error.message : "unknown error"}.`;
      }
    }

    const preferencesWarning = profileWarnings.length
      ? `These preferences could not be saved and need database migrations: ${profileWarnings.join(", ")}.`
      : null;
    const combinedWarning = [preferencesWarning, reminderWarning, telegramWarning].filter(Boolean).join(" ");
    return NextResponse.json({ success: true, reminderWarning: combinedWarning || null, preferencesWarning });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save settings.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
