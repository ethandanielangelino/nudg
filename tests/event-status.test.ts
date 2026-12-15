import { describe, expect, it } from "vitest";
import { ON_TIME_GRACE_MINUTES, resolveRequestedStatus } from "@/lib/event-status";

const start = "2026-12-16T15:00:00.000Z";
const at = (minutesAfterStart: number) => Date.parse(start) + minutesAfterStart * 60_000;

describe("resolveRequestedStatus", () => {
  it("counts attended before the start as on time", () => {
    expect(resolveRequestedStatus("attended", start, at(-10))).toBe("attended");
  });

  it("gives a 15 minute grace period after the start", () => {
    expect(ON_TIME_GRACE_MINUTES).toBe(15);
    expect(resolveRequestedStatus("attended", start, at(1))).toBe("attended");
    expect(resolveRequestedStatus("attended", start, at(15))).toBe("attended");
  });

  it("marks attended late once the grace period has passed", () => {
    expect(resolveRequestedStatus("attended", start, at(15) + 1)).toBe("attended_late");
    expect(resolveRequestedStatus("attended", start, at(90))).toBe("attended_late");
  });

  it("never changes cancelled or completed", () => {
    expect(resolveRequestedStatus("cancelled", start, at(90))).toBe("cancelled");
    expect(resolveRequestedStatus("completed", start, at(90))).toBe("completed");
  });

  it("treats an unreadable start time as on time rather than guessing late", () => {
    expect(resolveRequestedStatus("attended", "not a date", at(90))).toBe("attended");
  });
});
