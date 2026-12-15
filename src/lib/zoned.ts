/**
 * Show times in the account's time zone instead of the device's.
 *
 * `toZoned` turns a real instant into a "wall clock" Date whose local fields
 * (year, month, day, hours, minutes) read as the time in `timezone`. date-fns
 * helpers such as format, isSameDay and startOfWeek then work unchanged.
 * `fromZoned` turns a wall-clock date and time typed by the user back into
 * the real instant to save.
 */
import { zonedWallTimeToUtc } from "@/lib/dates";

export function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function isValidTimezone(timezone: unknown): timezone is string {
  if (typeof timezone !== "string" || !timezone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

const partsFormatter = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timezone: string) {
  let formatter = partsFormatter.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    partsFormatter.set(timezone, formatter);
  }
  return formatter;
}

/** A Date whose local fields show the wall-clock time of `value` in `timezone`. */
export function toZoned(value: string | Date | number, timezone: string): Date {
  const instant = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(instant.getTime())) return new Date(NaN);
  const parts = Object.fromEntries(formatterFor(timezone).formatToParts(instant).map((part) => [part.type, Number(part.value)]));
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, instant.getMilliseconds());
}

/** The current wall-clock time in `timezone`. */
export function zonedNow(timezone: string, now = Date.now()) {
  return toZoned(now, timezone);
}

/** The real instant for a date (YYYY-MM-DD) and time (HH:mm) typed in `timezone`. */
export function fromZoned(dateKey: string, time: string, timezone: string): Date {
  return zonedWallTimeToUtc(dateKey, time, timezone);
}

/** A readable name for a time zone, like "Asia/Singapore" → "Singapore". */
export function timezoneLabel(timezone: string) {
  return (timezone.split("/").pop() || timezone).replaceAll("_", " ");
}
