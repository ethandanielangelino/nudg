import { randomUUID } from "node:crypto";
import type { AssistantTurn } from "@/lib/chat/ai";
import { normalizeEventInput } from "@/lib/event-input";

/** What is stored on the assistant's chat message and rendered as an interactive card. */
export type ActionResult = Record<string, unknown> & { type: string };

type KnownEvent = { id: string; title: string; start_time: string; end_time: string } & Record<string, unknown>;

/** The first event ID in the value; the model sometimes adds stray text after it. */
function cleanEventId(value: unknown) {
  return typeof value === "string" ? value.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] ?? null : null;
}

function draftFromAi(candidate: unknown) {
  if (!candidate || typeof candidate !== "object") return null;
  const normalized = normalizeEventInput(candidate as Record<string, unknown>);
  if (!normalized.ok) return null;
  return { ...normalized.fields, recurrence: normalized.recurrence };
}

/**
 * Turn the assistant's proposed action into a confirmation card. Anything that
 * does not validate (missing title, bad times, an event ID that is not the
 * user's) is dropped, so the calendar can only change through a valid draft.
 */
export async function toActionResult(
  action: AssistantTurn["action"],
  context: { knownEvents: KnownEvent[]; lookupEvent: (id: string) => Promise<KnownEvent | null> },
): Promise<ActionResult | null> {
  // The schema carries every event in `events`; a single draft or edit is its first item.
  const firstEvent = action.events?.[0] ?? action.event;
  switch (action.type) {
    case "clarify_event": {
      if (!action.question) return null;
      const options = (action.options ?? []).filter((option) => typeof option === "string" && option.trim()).slice(0, 5);
      return { type: "clarify_event", question: action.question.slice(0, 300), options: options.length ? options : ["9:00 AM", "1:00 PM", "Choose another time"] };
    }
    case "confirm_event": {
      const event = draftFromAi(firstEvent);
      return event ? { type: "confirm_event", confirmation_id: randomUUID(), confirmation_status: "pending", event } : null;
    }
    case "confirm_events": {
      const events = (action.events ?? []).map(draftFromAi).filter((event): event is NonNullable<typeof event> => Boolean(event)).slice(0, 60);
      if (!events.length) return null;
      if (events.length === 1) return { type: "confirm_event", confirmation_id: randomUUID(), confirmation_status: "pending", event: events[0] };
      return { type: "confirm_events", confirmation_id: randomUUID(), confirmation_status: "pending", events };
    }
    case "select_event": {
      const known = new Map(context.knownEvents.map((event) => [event.id, event]));
      const options = (action.event_options ?? [])
        .filter((option) => option && typeof option.id === "string" && known.has(option.id))
        .slice(0, 5)
        .map((option) => ({ id: option.id, label: String(option.label || known.get(option.id)?.title || "Choose event").slice(0, 180) }));
      return options.length ? { type: "select_event", question: (action.question || "Which event did you mean?").slice(0, 240), options } : null;
    }
    case "confirm_event_delete":
    case "confirm_event_edit": {
      const eventId = cleanEventId(action.event_id);
      if (!eventId) return null;
      // An edit without any new details would be a card that changes nothing.
      if (action.type === "confirm_event_edit" && !Object.keys(firstEvent ?? {}).length) return null;
      const target = await context.lookupEvent(eventId);
      if (!target) return null;
      if (action.type === "confirm_event_delete") {
        return {
          type: "confirm_event_delete", confirmation_id: randomUUID(), confirmation_status: "pending", event_id: target.id,
          event: { title: target.title, start_time: target.start_time, end_time: target.end_time, series_id: target.series_id ?? null },
        };
      }
      // Fields the assistant left out keep their current values. Moving only the
      // start keeps the event's original length.
      const changes: Record<string, unknown> = { ...(firstEvent ?? {}) };
      if (changes.start_time && !changes.end_time) {
        const duration = Date.parse(target.end_time) - Date.parse(target.start_time);
        const newStart = Date.parse(String(changes.start_time));
        if (Number.isFinite(duration) && Number.isFinite(newStart)) changes.end_time = new Date(newStart + duration).toISOString();
      }
      const merged = draftFromAi({ ...target, ...changes, recurrence: null });
      return merged ? { type: "confirm_event_edit", confirmation_id: randomUUID(), confirmation_status: "pending", event_id: target.id, event: merged } : null;
    }
    default:
      return null;
  }
}
