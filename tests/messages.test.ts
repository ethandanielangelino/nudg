import { describe, expect, it } from "vitest";
import {
  discordReminder, emailPlain, emailReminder, reminderContent, startsLabel, telegramReminder, whatsappPlain, whatsappReminder, whenLabel,
} from "@/lib/messages";

// 2026-12-15 14:45 in Singapore.
const now = new Date("2026-12-15T06:45:00Z");
const event = {
  title: "Client review <Acme>",
  description: "Bring the Q1 deck.",
  startTime: "2026-12-15T07:00:00Z", // 3:00 PM Singapore
  endTime: "2026-12-15T08:00:00Z",
  endMode: "fixed",
  timezone: "Asia/Singapore",
  timeFormat: "12h" as const,
  priority: "high",
  category: "client",
  organization: "Acme",
  project: "Website",
  location: "Blue Cup",
  manageUrl: "https://nudg.example/event-action?token=abc",
};

describe("time wording", () => {
  it("says how soon an event starts", () => {
    expect(startsLabel(event.startTime, now)).toBe("Starts in 15 minutes");
    expect(startsLabel(event.startTime, new Date("2026-12-15T07:00:30Z"))).toBe("Starting now");
    expect(startsLabel(event.startTime, new Date("2026-12-15T07:10:00Z"))).toBe("Started 10 minutes ago");
    expect(startsLabel(event.startTime, new Date("2026-12-15T05:30:00Z"))).toBe("Starts in 1 hour 30 min");
    expect(startsLabel(event.startTime, new Date("2026-12-13T07:00:00Z"))).toBe("Starts in 2 days");
  });

  it("shows the day and time range in the account zone", () => {
    expect(whenLabel(event, now)).toBe("Today · 3:00 PM – 4:00 PM");
    expect(whenLabel({ ...event, timeFormat: "24h" }, now)).toBe("Today · 15:00 – 16:00");
    expect(whenLabel(event, new Date("2026-12-14T06:00:00Z"))).toBe("Tomorrow · 3:00 PM – 4:00 PM");
    expect(whenLabel(event, new Date("2026-12-10T06:00:00Z"))).toBe("Tue, Dec 15 · 3:00 PM – 4:00 PM");
    expect(whenLabel({ ...event, endMode: "finish" }, now)).toBe("Today · 3:00 PM");
    expect(whenLabel({ ...event, allDay: true }, now)).toBe("Today · All day");
  });
});

describe("reminder content", () => {
  it("keeps only details worth reading", () => {
    const content = reminderContent(event, now);
    expect(content.headline).toBe("Starts in 15 minutes");
    expect(content.meta).toEqual(["High priority", "Client", "Acme / Website"]);
    expect(reminderContent({ ...event, priority: "normal", category: "general", organization: undefined, project: undefined }, now).meta).toEqual([]);
  });

  it("asks whether it happened on a follow-up after the start", () => {
    const content = reminderContent({ ...event, isFollowUp: true, followUpNote: "nudg will check in every 5 minutes until you respond." }, new Date("2026-12-15T07:20:00Z"));
    expect(content.headline).toBe("Did you make it?");
    expect(content.when).toContain("started 20 minutes ago");
    expect(content.actions.map((action) => action.label)).toEqual(["I attended", "Cancel event"]);
    expect(content.actions[0].url).toContain("action=attended");
  });

  it("words a test message as a test", () => {
    const content = reminderContent({ ...event, isTest: true, channelLabel: "Telegram" }, now);
    expect(content.title).toBe("Your Telegram reminders are set up");
    expect(content.when).toBeUndefined();
  });
});

describe("channel layouts", () => {
  it("escapes user text in Telegram HTML", () => {
    const text = telegramReminder(reminderContent(event, now), { hasButtons: true });
    expect(text).toContain("<b>Client review &lt;Acme&gt;</b>");
    expect(text).toContain("🗓 Today · 3:00 PM – 4:00 PM");
    expect(text).toContain("<blockquote>Bring the Q1 deck.</blockquote>");
    expect(text).not.toMatch(/\n{3,}/);
  });

  it("builds a Discord embed with a live countdown", () => {
    const body = discordReminder(reminderContent(event, now), event.startTime);
    expect(body.username).toBe("nudg.");
    expect(body.embeds[0].title).toBe("Client review <Acme>");
    expect(JSON.stringify(body.embeds[0].fields)).toContain(`<t:${Date.parse(event.startTime) / 1000}:R>`);
    expect(body.components?.[0].components[0].label).toBe("Open event");
  });

  it("sends email as HTML and plain text, branded in lowercase", () => {
    const email = emailReminder(reminderContent(event, now));
    expect(email.subject).toBe("Client review <Acme> · starts in 15 minutes");
    expect(email.html).toContain("nudg<span");
    expect(email.html).toContain("Client review &lt;Acme&gt;");
    expect(email.html).not.toContain("<Acme>");
    expect(email.html).toContain("https://nudg.example/settings");
    expect(email.text).toContain("When: Today · 3:00 PM – 4:00 PM");
  });

  it("formats WhatsApp text with its own markup", () => {
    const text = whatsappReminder(reminderContent(event, now));
    expect(text.startsWith("🔔 *Starts in 15 minutes*")).toBe(true);
    expect(text).toContain("Update this event: https://nudg.example/event-action?token=abc");
    expect(text.endsWith("— nudg.")).toBe(true);
  });

  it("turns the daily agenda into lists", () => {
    const message = { subject: "Your day · Tuesday, December 15", markdown: "Good morning. You have 2 events today:\n\n- **9:00 AM** Standup\n- **3:00 PM** Client review", linkUrl: "https://nudg.example/dashboard", linkLabel: "Open today's agenda" };
    expect(emailPlain(message).html).toContain("<strong");
    expect(whatsappPlain(message)).toContain("• *9:00 AM* Standup");
  });

  it("never spells the brand with a capital", () => {
    const all = [
      telegramReminder(reminderContent(event, now), { hasButtons: false }),
      whatsappReminder(reminderContent(event, now)),
      JSON.stringify(discordReminder(reminderContent(event, now), event.startTime)),
      emailReminder(reminderContent(event, now)).html,
    ].join("\n");
    expect(all).not.toMatch(/Nudg|NUDG/);
  });
});
