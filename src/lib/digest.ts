import { dateKeyInTimezone, formatAccountClock, localHour } from "@/lib/dates";
import type { PlainMessage } from "@/lib/notifications";

export interface DigestProfile {
  timezone: string | null;
  daily_digest_enabled: boolean | null;
  daily_digest_hour: number | null;
  last_digest_date: string | null;
}

export interface DigestEvent {
  title: string;
  start_time: string;
  end_time: string;
  end_mode?: string | null;
  all_day?: boolean | null;
  location?: string | null;
  priority?: string | null;
  status?: string | null;
}

/** A digest is due once per local day, at or after the user's chosen hour. */
export function digestDue(profile: DigestProfile, now: Date) {
  if (!profile.daily_digest_enabled) return false;
  const timezone = profile.timezone || "UTC";
  const today = dateKeyInTimezone(now, timezone);
  if (profile.last_digest_date && profile.last_digest_date >= today) return false;
  return localHour(now, timezone) >= (profile.daily_digest_hour ?? 7);
}

export function buildDigest(events: DigestEvent[], options: { timezone: string; timeFormat: "12h" | "24h"; name?: string; now: Date; appUrl?: string }): PlainMessage {
  const greeting = options.name ? `Good morning, ${options.name}.` : "Good morning.";
  const active = events.filter((event) => event.status !== "cancelled")
    .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  const dateLabel = options.now.toLocaleDateString("en-US", { timeZone: options.timezone, weekday: "long", month: "long", day: "numeric" });
  if (!active.length) {
    return { subject: `Your day · ${dateLabel}`, markdown: `${greeting}\n\nNothing is scheduled today. Enjoy the open time.`, linkUrl: options.appUrl, linkLabel: "Open nudg" };
  }
  const lines = active.map((event) => {
    const time = event.all_day ? "All day"
      : event.end_mode === "fixed" || !event.end_mode
        ? `${formatAccountClock(event.start_time, options.timezone, options.timeFormat)} – ${formatAccountClock(event.end_time, options.timezone, options.timeFormat)}`
        : formatAccountClock(event.start_time, options.timezone, options.timeFormat);
    const flag = event.priority === "urgent" ? " · Urgent" : event.priority === "high" ? " · High priority" : "";
    return `- **${time}** ${event.title}${flag}${event.location ? ` · ${event.location}` : ""}`;
  });
  const count = `${active.length} event${active.length === 1 ? "" : "s"} today`;
  return {
    subject: `Your day · ${dateLabel}`,
    markdown: `${greeting} You have ${count}:\n\n${lines.join("\n")}`,
    linkUrl: options.appUrl,
    linkLabel: "Open today's agenda",
  };
}
