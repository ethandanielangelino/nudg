import { describe, expect, it } from "vitest";
import { format, isSameDay } from "date-fns";
import { fromZoned, isValidTimezone, toZoned, zonedNow } from "@/lib/zoned";

// 2026-12-15 14:30 UTC is 22:30 in Singapore, 09:30 in New York and 14:30 in London.
const instant = "2026-12-15T14:30:00.000Z";

describe("toZoned", () => {
  it("shows the wall clock of the account zone, whatever the device zone is", () => {
    expect(format(toZoned(instant, "Asia/Singapore"), "yyyy-MM-dd HH:mm")).toBe("2026-12-15 22:30");
    expect(format(toZoned(instant, "America/New_York"), "yyyy-MM-dd HH:mm")).toBe("2026-12-15 09:30");
    expect(format(toZoned(instant, "Europe/London"), "yyyy-MM-dd HH:mm")).toBe("2026-12-15 14:30");
  });

  it("moves to the next day when the zone is ahead", () => {
    expect(format(toZoned("2026-12-15T20:00:00.000Z", "Asia/Singapore"), "yyyy-MM-dd HH:mm")).toBe("2026-12-16 04:00");
    expect(isSameDay(toZoned("2026-12-15T20:00:00.000Z", "Asia/Singapore"), new Date(2026, 11, 16))).toBe(true);
  });

  it("follows daylight saving in the account zone", () => {
    expect(format(toZoned("2026-07-01T12:00:00.000Z", "America/New_York"), "HH:mm")).toBe("08:00");
    expect(format(toZoned("2026-01-01T12:00:00.000Z", "America/New_York"), "HH:mm")).toBe("07:00");
  });

  it("returns an invalid date for bad input instead of throwing", () => {
    expect(Number.isNaN(toZoned("nope", "UTC").getTime())).toBe(true);
  });
});

describe("fromZoned", () => {
  it("reads typed times in the account zone", () => {
    expect(fromZoned("2026-12-15", "22:30", "Asia/Singapore").toISOString()).toBe(instant);
    expect(fromZoned("2026-12-15", "09:30", "America/New_York").toISOString()).toBe(instant);
  });

  it("round-trips with toZoned", () => {
    for (const zone of ["Asia/Singapore", "America/Los_Angeles", "Europe/Berlin", "Australia/Sydney", "UTC"]) {
      const wall = toZoned(instant, zone);
      expect(fromZoned(format(wall, "yyyy-MM-dd"), format(wall, "HH:mm"), zone).toISOString()).toBe(instant);
    }
  });
});

describe("zonedNow and isValidTimezone", () => {
  it("gives today's date in the account zone", () => {
    const now = Date.parse("2026-12-15T23:30:00.000Z");
    expect(format(zonedNow("Asia/Singapore", now), "yyyy-MM-dd")).toBe("2026-12-16");
    expect(format(zonedNow("America/Los_Angeles", now), "yyyy-MM-dd")).toBe("2026-12-15");
  });

  it("checks time zone names", () => {
    expect(isValidTimezone("Asia/Singapore")).toBe(true);
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
    expect(isValidTimezone("")).toBe(false);
  });
});
