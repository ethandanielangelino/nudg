import { describe, expect, it } from "vitest";
import { toActionResult } from "@/lib/chat/actions";
import { ASSISTANT_RESPONSE_SCHEMA, parseAssistantTurn } from "@/lib/chat/ai";
import { mergeFacts, memoryPromptSection } from "@/lib/chat/memory";
import { detectIntent, mentionsRepetition } from "@/lib/chat/pipeline";
import { normalizeEventInput } from "@/lib/event-input";

const TARGET = {
  id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e", title: "1:1 with Sam", priority: "high", category: "meeting",
  start_time: "2026-12-16T02:00:00.000Z", end_time: "2026-12-16T02:30:00.000Z", end_mode: "fixed",
};
const context = { knownEvents: [TARGET], lookupEvent: async (id: string) => (id === TARGET.id ? TARGET : null) };

describe("parseAssistantTurn", () => {
  it("reads a structured reply", () => {
    const turn = parseAssistantTurn(JSON.stringify({ reply: "Sure", action: { type: "clarify_event", question: "When?" }, remember: ["Works at Acme"] }));
    expect(turn).toMatchObject({ reply: "Sure", action: { type: "clarify_event" }, remember: ["Works at Acme"] });
  });

  it("degrades to plain text when the model returns invalid JSON", () => {
    expect(parseAssistantTurn("Hello there")).toEqual({ reply: "Hello there", action: { type: "none" }, remember: [] });
  });

  it("treats an unknown action type as none", () => {
    expect(parseAssistantTurn(JSON.stringify({ reply: "x", action: { type: "drop_database" } })).action.type).toBe("none");
  });

  it("keeps the schema small enough for Gemini to serve", () => {
    // Gemini rejected an earlier, larger schema with "too many states for serving".
    expect(JSON.stringify(ASSISTANT_RESPONSE_SCHEMA).length).toBeLessThan(2500);
    expect(JSON.stringify(ASSISTANT_RESPONSE_SCHEMA).match(/"start_time":/g)).toHaveLength(1);
  });

  it("only uses JSON Schema keywords Gemini supports", () => {
    const allowed = new Set(["type", "properties", "required", "enum", "items", "description"]);
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object" || Array.isArray(node)) return;
      for (const [key, value] of Object.entries(node)) {
        if (key === "properties") { Object.values(value as object).forEach(walk); continue; }
        expect(allowed.has(key), `unsupported keyword ${key}`).toBe(true);
        walk(value);
      }
    };
    walk(ASSISTANT_RESPONSE_SCHEMA);
  });
});

describe("toActionResult", () => {
  it("turns a complete draft into a pending confirmation", async () => {
    const result = await toActionResult({
      type: "confirm_event",
      events: [{ title: "Gym", start_time: "2026-12-16T23:00:00Z", end_time: "2026-12-17T00:00:00Z", end_mode: "fixed", recurrence: { freq: "weekly", by_weekday: [1, 3, 5] } }],
    }, context);
    expect(result).toMatchObject({ type: "confirm_event", confirmation_status: "pending", event: { title: "Gym", recurrence: { freq: "weekly", by_weekday: [1, 3, 5] } } });
  });

  it("drops a draft with an impossible time", async () => {
    expect(await toActionResult({ type: "confirm_event", event: { title: "x", start_time: "tomorrow-ish", end_mode: "fixed" } }, context)).toBeNull();
  });

  it("never offers an event ID the user does not own", async () => {
    expect(await toActionResult({ type: "select_event", event_options: [{ id: "not-mine", label: "?" }] }, context)).toBeNull();
    expect(await toActionResult({ type: "confirm_event_delete", event_id: "not-mine" }, context)).toBeNull();
  });

  it("keeps an event's length when only the start moves", async () => {
    const result = await toActionResult({ type: "confirm_event_edit", event_id: TARGET.id, events: [{ start_time: "2026-12-17T03:00:00Z" }] }, context);
    expect(result?.event).toMatchObject({ title: "1:1 with Sam", priority: "high", start_time: "2026-12-17T03:00:00.000Z", end_time: "2026-12-17T03:30:00.000Z" });
  });

  it("recovers the event ID when the model adds stray text to it", async () => {
    const result = await toActionResult({ type: "confirm_event_delete", event_id: `${TARGET.id}\n(exact id)` }, context);
    expect(result).toMatchObject({ type: "confirm_event_delete", event_id: TARGET.id });
  });

  it("drops an edit that arrives without any changes", async () => {
    expect(await toActionResult({ type: "confirm_event_edit", event_id: TARGET.id }, context)).toBeNull();
  });

  it("asks the model for the event ID before the new details", () => {
    // Gemini fills fields in schema order; the other way round, edits lose their changes.
    const fields = Object.keys(ASSISTANT_RESPONSE_SCHEMA.properties.action.properties);
    expect(fields.indexOf("event_id")).toBeLessThan(fields.indexOf("events"));
  });

  it("collapses a one-item batch into a single confirmation", async () => {
    const result = await toActionResult({ type: "confirm_events", events: [{ title: "A", start_time: "2026-12-16T01:00:00Z", end_mode: "none" }] }, context);
    expect(result?.type).toBe("confirm_event");
  });
});

describe("normalizeEventInput", () => {
  it("fills defaults and a one-hour end", () => {
    const result = normalizeEventInput({ title: "  Call  ", start_time: "2026-12-16T01:00:00Z" });
    expect(result.ok && result.fields).toMatchObject({ title: "Call", end_time: "2026-12-16T02:00:00.000Z", priority: "normal", category: "general", reminder_enabled: true });
  });

  it("collapses the end for open-ended events", () => {
    const result = normalizeEventInput({ title: "Write", start_time: "2026-12-16T01:00:00Z", end_time: "2026-12-16T09:00:00Z", end_mode: "finish" });
    expect(result.ok && result.fields.end_time).toBe("2026-12-16T01:00:00.000Z");
  });

  it("explains what is wrong", () => {
    expect(normalizeEventInput({ start_time: "2026-12-16T01:00:00Z" })).toEqual({ ok: false, error: "Give the event a title." });
    expect(normalizeEventInput({ title: "x", start_time: "2026-12-16T01:00:00Z", end_time: "2026-12-16T00:00:00Z" })).toMatchObject({ ok: false });
    expect(normalizeEventInput({ title: "x", start_time: "2026-12-16T01:00:00Z", priority: "critical" })).toMatchObject({ ok: false });
    expect(normalizeEventInput({ title: "x", start_time: "2026-12-16T01:00:00Z", reminder_lead_minutes: 99999 })).toMatchObject({ ok: false });
  });
});

describe("memory", () => {
  it("merges facts without duplicates and keeps the newest 40", () => {
    expect(mergeFacts(["Works at Acme"], ["works at acme", " Gym on Mondays "])).toEqual(["Works at Acme", "Gym on Mondays"]);
    const many = Array.from({ length: 45 }, (_, index) => `fact ${index}`);
    expect(mergeFacts([], many)).toHaveLength(40);
    expect(mergeFacts([], many)[0]).toBe("fact 5");
  });

  it("builds the prompt section from all three parts", () => {
    const text = memoryPromptSection({ summary: "- Prefers mornings", key_facts: ["Works at Acme"], recent_log: "User: hi" });
    expect(text).toContain("Works at Acme");
    expect(text).toContain("Prefers mornings");
    expect(text).toContain("User: hi");
    expect(memoryPromptSection(null)).toBe("No long-term notes have been saved yet.");
  });
});

describe("mentionsRepetition", () => {
  it("spots requests to repeat", () => {
    for (const text of ["Gym every Monday at 7am", "daily standup 9am", "Team sync on Tuesdays at 10", "Weekdays at 8"]) {
      expect(mentionsRepetition(text), text).toBe(true);
    }
  });
  it("ignores one-off events", () => {
    for (const text of ["Dentist next Friday at 3pm", "Lunch with Sam on Monday", "Call mum tomorrow"]) {
      expect(mentionsRepetition(text), text).toBe(false);
    }
  });
});

describe("detectIntent", () => {
  it("answers schedule questions without the AI", () => {
    expect(detectIntent("what's on tomorrow?").lookup).toBe(true);
    expect(detectIntent("am I free on Friday").lookup).toBe(true);
  });

  it("does not treat a scheduling request as a lookup", () => {
    expect(detectIntent("schedule a meeting tomorrow at 3pm").lookup).toBe(false);
    expect(detectIntent("schedule a meeting tomorrow at 3pm").wantsChange).toBe(true);
  });

  it("treats picking an event as continuing the request, not a lookup", () => {
    expect(detectIntent("I mean “Dentist” on Dec 16, 2026, 3:00 PM (event id 3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e).").lookup).toBe(false);
    expect(detectIntent("I mean “Dentist · Wed, Dec 16” (event ID: abc). Please continue with my request.").lookup).toBe(false);
  });

  it("spots bulk deletes", () => {
    expect(detectIntent("delete all events on friday").bulkDelete).toBe(true);
    expect(detectIntent("delete the dentist event").bulkDelete).toBe(false);
  });
});
