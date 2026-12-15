import { describe, expect, it } from "vitest";
import { nextFollowUpAt } from "@/lib/follow-ups";

const start = "2026-12-15T10:00:00.000Z";
const end = "2026-12-15T11:00:00.000Z";
const at = (iso: string) => Date.parse(iso);
const base = { eventStart: start, eventEnd: end, endMode: "fixed" };

describe("nextFollowUpAt", () => {
  it("Telegram waits for the event when the reminder went out a day early", () => {
    const next = nextFollowUpAt({ ...base, channelType: "telegram", followUpsSent: 0, now: at("2026-12-14T10:00:00Z") });
    expect(next?.toISOString()).toBe(start);
  });

  it("Telegram follows up every 5 minutes once close to the start", () => {
    const next = nextFollowUpAt({ ...base, channelType: "telegram", followUpsSent: 2, now: at("2026-12-15T10:02:00Z") });
    expect(next?.toISOString()).toBe("2026-12-15T10:07:00.000Z");
  });

  it("Discord and email only check in after the start", () => {
    expect(nextFollowUpAt({ ...base, channelType: "discord", followUpsSent: 0, now: at("2026-12-15T09:45:00Z") })?.toISOString())
      .toBe("2026-12-15T10:15:00.000Z");
    expect(nextFollowUpAt({ ...base, channelType: "email", followUpsSent: 0, now: at("2026-12-15T09:45:00Z") })?.toISOString())
      .toBe("2026-12-15T10:30:00.000Z");
  });

  it("stops after the channel's limit", () => {
    expect(nextFollowUpAt({ ...base, channelType: "telegram", followUpsSent: 12, now: at(start) })).toBeNull();
    expect(nextFollowUpAt({ ...base, channelType: "email", followUpsSent: 1, now: at(start) })).toBeNull();
  });

  it("stops an hour after the event ends", () => {
    expect(nextFollowUpAt({ ...base, channelType: "telegram", followUpsSent: 3, now: at("2026-12-15T11:58:00Z") })).toBeNull();
  });

  it("gives open-ended events two hours", () => {
    const next = nextFollowUpAt({ eventStart: start, eventEnd: start, endMode: "finish", channelType: "telegram", followUpsSent: 1, now: at("2026-12-15T12:30:00Z") });
    expect(next?.toISOString()).toBe("2026-12-15T12:35:00.000Z");
  });

  it("never follows up on WhatsApp", () => {
    expect(nextFollowUpAt({ ...base, channelType: "whatsapp", followUpsSent: 0, now: at(start) })).toBeNull();
  });
});
