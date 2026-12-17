"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, CheckCheck, RotateCcw, X } from "lucide-react";
import type { CalendarEvent } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/primitives";
import { primaryOutcome } from "@/lib/event-kind";

type Status = NonNullable<CalendarEvent["status"]>;
type Target = "attended" | "completed" | "cancelled" | "scheduled";

/** Matches ON_TIME_GRACE_MINUTES on the server. */
const GRACE_MS = 15 * 60_000;

export const STATUS_LABEL: Record<Status, string> = {
  scheduled: "Scheduled",
  attended: "Attended",
  attended_late: "Attended late",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const STATUS_TONE: Record<Status, string> = {
  scheduled: "",
  attended: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  attended_late: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  completed: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  cancelled: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
};

/** Sends the change to the server and returns the status it settled on. */
export async function requestEventStatus(id: string, status: Target): Promise<{ status: Status; warning: string | null }> {
  const response = await fetch("/api/events/status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, status }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || "Could not update the event.") as Error & { current?: Status };
    if (result.event?.status) error.current = result.event.status;
    throw error;
  }
  return { status: result.event?.status ?? status, warning: result.reminderWarning ?? null };
}

/**
 * Attended / Completed / Cancelled buttons for a scheduled event, or the
 * outcome with an Undo button once one is set. Tasks (deadlines, "ends when
 * finished", one-time items) lead with Completed; everything else with Attended.
 */
export function EventStatusControls({ event, onChange, variant = "full" }: {
  event: Pick<CalendarEvent, "id" | "status" | "start_time" | "category" | "end_mode">;
  onChange: (status: Status) => void;
  variant?: "full" | "compact";
}) {
  const [pending, setPending] = useState<Target | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const status: Status = event.status ?? "scheduled";
  const started = Date.now() >= Date.parse(event.start_time);
  const late = Date.now() > Date.parse(event.start_time) + GRACE_MS;
  const compact = variant === "compact";
  const task = primaryOutcome(event) === "completed";

  async function change(target: Target) {
    if (pending) return;
    setPending(target);
    setMessage(null);
    try {
      const result = await requestEventStatus(event.id, target);
      onChange(result.status);
      if (result.warning) setMessage({ text: result.warning, error: true });
      else if (!compact) setMessage({ text: target === "scheduled" ? "Back to scheduled." : `Marked ${STATUS_LABEL[result.status].toLowerCase()}.`, error: false });
    } catch (cause) {
      const error = cause as Error & { current?: Status };
      if (error.current) onChange(error.current);
      setMessage({ text: error.message, error: true });
    } finally {
      setPending(null);
    }
  }

  const button = (target: Exclude<Target, "scheduled">, label: string, Icon: typeof Check, tone: string) => (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); void change(target); }}
      disabled={pending !== null}
      className={cn("btn btn-sm", compact ? "h-8 px-2.5" : "flex-1", tone)}
    >
      {pending === target ? <Spinner className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
      {label}
    </button>
  );

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <AnimatePresence mode="wait" initial={false}>
        {status === "scheduled" ? (
          <motion.div key="choose" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}>
            {compact ? (
              <div className="flex flex-wrap gap-1.5">
                {task
                  ? button("completed", "Done", CheckCheck, "btn-secondary hover:border-sky-500/50 hover:text-sky-700 dark:hover:text-sky-300")
                  : button("attended", "Attended", Check, "btn-secondary hover:border-emerald-500/50 hover:text-emerald-700 dark:hover:text-emerald-300")}
                {button("cancelled", "Cancelled", X, "btn-ghost hover:!text-destructive")}
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-2 sm:flex-row">
                  {task && button("completed", "Completed", CheckCheck, "btn-secondary hover:border-sky-500/50 hover:text-sky-700 dark:hover:text-sky-300")}
                  {button("attended", "Attended", Check, "btn-secondary hover:border-emerald-500/50 hover:text-emerald-700 dark:hover:text-emerald-300")}
                  {!task && button("completed", "Completed", CheckCheck, "btn-secondary hover:border-sky-500/50 hover:text-sky-700 dark:hover:text-sky-300")}
                  {button("cancelled", "Cancelled", X, "btn-secondary hover:border-destructive/40 hover:text-destructive")}
                </div>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {task
                    ? "This looks like a task, so Completed comes first. Completed has no on-time check."
                    : late
                    ? "This started more than 15 minutes ago, so Attended will count as late."
                    : started
                      ? "Attended now still counts as on time (up to 15 minutes after the start)."
                      : "Marking it now stops its reminders."}
                </p>
              </>
            )}
          </motion.div>
        ) : (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="flex flex-wrap items-center gap-2">
            <span className={cn("chip", compact ? "" : "px-3 py-1 text-[13px]", STATUS_TONE[status])}>
              {status === "cancelled" ? <X className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
              {STATUS_LABEL[status]}
            </span>
            <button type="button" onClick={(e) => { e.stopPropagation(); void change("scheduled"); }} disabled={pending !== null} className={cn("btn btn-ghost btn-sm", compact && "h-7 px-2")} title="Undo and mark as scheduled again">
              {pending === "scheduled" ? <Spinner className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
              Undo
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {message && (
          <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} role={message.error ? "alert" : "status"} className={cn("overflow-hidden text-[12.5px]", message.error ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")}>
            <span className="block pt-2">{message.text}</span>
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
