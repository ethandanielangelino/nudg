/**
 * Some events are things you show up to (a meeting, a class); others are
 * things you finish (a deadline, an errand). The first are "attended" and
 * checked for punctuality; the second are "completed", with no on-time check.
 * Safe to import on the client.
 */
export type PrimaryOutcome = "attended" | "completed";

export interface EventKindInput {
  category?: string | null;
  end_mode?: string | null;
}

/** Deadlines, "ends when finished" and one-time items are tasks. */
export function isTaskLike(event: EventKindInput) {
  return event.category === "deadline" || event.end_mode === "finish" || event.end_mode === "none";
}

/** The outcome to offer first (and the only positive one on compact controls). */
export function primaryOutcome(event: EventKindInput): PrimaryOutcome {
  return isTaskLike(event) ? "completed" : "attended";
}
