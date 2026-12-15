import { addDaysToKey, dateKeyInTimezone, wallClockInTimezone, zonedWallTimeToUtc } from "@/lib/dates";

/**
 * Recurring events are stored as a rule on `event_series` and expanded into
 * ordinary `events` rows a rolling window ahead. Each occurrence then gets its
 * own reminders, status and edits exactly like a one-off event.
 */
export type RecurrenceFrequency = "daily" | "weekly" | "monthly";

export interface RecurrenceRule {
  freq: RecurrenceFrequency;
  /** Repeat every N days/weeks/months. */
  interval: number;
  /** Weekly only: weekdays 0 (Sunday) – 6 (Saturday). Defaults to the first occurrence's weekday. */
  by_weekday?: number[];
  /** Last date (inclusive, user's local calendar) an occurrence may fall on. */
  until?: string | null;
  /** Total number of occurrences including the first. */
  count?: number | null;
}

/** How far ahead occurrences are written to the calendar. */
export const MATERIALIZE_DAYS = 90;
const MAX_OCCURRENCES = 500;
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function normalizeRecurrenceRule(input: unknown): RecurrenceRule | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const freq = raw.freq;
  if (freq !== "daily" && freq !== "weekly" && freq !== "monthly") return null;
  const interval = Math.round(Number(raw.interval ?? 1));
  if (!Number.isFinite(interval) || interval < 1 || interval > 12) return null;
  const rule: RecurrenceRule = { freq, interval };
  if (freq === "weekly" && Array.isArray(raw.by_weekday)) {
    const days = [...new Set(raw.by_weekday.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort();
    if (days.length) rule.by_weekday = days;
  }
  if (typeof raw.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.until)) rule.until = raw.until;
  const count = raw.count == null ? null : Math.round(Number(raw.count));
  if (count !== null && Number.isFinite(count) && count >= 1) rule.count = Math.min(count, MAX_OCCURRENCES);
  return rule;
}

export interface SeriesAnchor {
  /** First occurrence start as an ISO instant. */
  firstStart: string;
  timezone: string;
}

export interface Occurrence {
  index: number;
  dateKey: string;
  start: Date;
}

function daysBetween(fromKey: string, toKey: string) {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000);
}

function weekdayOf(dateKey: string) {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

/**
 * Every occurrence that starts within [fromMs, toMs). Counting always begins at
 * the first occurrence, so `count` and `index` stay stable as the window moves.
 * Occurrences keep their local wall-clock time across daylight-saving changes.
 */
export function expandOccurrences(rule: RecurrenceRule, anchor: SeriesAnchor, fromMs: number, toMs: number): Occurrence[] {
  const startKey = dateKeyInTimezone(anchor.firstStart, anchor.timezone);
  const time = wallClockInTimezone(anchor.firstStart, anchor.timezone);
  const lastKey = rule.until ?? null;
  const maxCount = rule.count ?? MAX_OCCURRENCES;
  const startDay = Number(startKey.slice(8, 10));
  const weekdays = rule.by_weekday?.length ? rule.by_weekday : [weekdayOf(startKey)];
  const startWeek = addDaysToKey(startKey, -weekdayOf(startKey));

  const matches = (key: string) => {
    if (rule.freq === "daily") return daysBetween(startKey, key) % rule.interval === 0;
    if (rule.freq === "weekly") {
      const week = Math.floor(daysBetween(startWeek, key) / 7);
      return week % rule.interval === 0 && weekdays.includes(weekdayOf(key));
    }
    const months = (Number(key.slice(0, 4)) - Number(startKey.slice(0, 4))) * 12 + Number(key.slice(5, 7)) - Number(startKey.slice(5, 7));
    // Months without that day (e.g. the 31st) are skipped rather than shifted.
    return months % rule.interval === 0 && Number(key.slice(8, 10)) === startDay;
  };

  const occurrences: Occurrence[] = [];
  let index = 0;
  // Hard stop: never walk more than ~5 years of days.
  for (let offset = 0; offset < 1900 && index < maxCount; offset += 1) {
    const key = addDaysToKey(startKey, offset);
    if (lastKey && key > lastKey) break;
    if (!matches(key)) continue;
    const start = zonedWallTimeToUtc(key, time, anchor.timezone);
    if (start.getTime() >= toMs) break;
    if (start.getTime() >= fromMs) occurrences.push({ index, dateKey: key, start });
    index += 1;
  }
  return occurrences;
}

/** Whether the rule can still produce occurrences after `afterMs`. */
export function seriesHasMore(rule: RecurrenceRule, anchor: SeriesAnchor, afterMs: number) {
  return expandOccurrences(rule, anchor, afterMs, afterMs + 400 * 86_400_000).length > 0;
}

export function describeRecurrence(rule: RecurrenceRule | null | undefined) {
  if (!rule) return "Does not repeat";
  const unit = rule.freq === "daily" ? "day" : rule.freq === "weekly" ? "week" : "month";
  let text = rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
  if (rule.freq === "weekly" && rule.by_weekday?.length) {
    const weekdays = rule.by_weekday.join(",");
    text += weekdays === "1,2,3,4,5" ? " on weekdays" : ` on ${rule.by_weekday.map((day) => WEEKDAY_SHORT[day]).join(", ")}`;
  }
  if (rule.until) text += ` until ${rule.until}`;
  else if (rule.count) text += `, ${rule.count} times`;
  return text;
}
