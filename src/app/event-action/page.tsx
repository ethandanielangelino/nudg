"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { deviceTimezone, isValidTimezone, toZoned } from "@/lib/zoned";
import { primaryOutcome } from "@/lib/event-kind";
import { CalendarDays, Check, CircleAlert, Clock3, LoaderCircle, X } from "lucide-react";
import { motion } from "framer-motion";
import { formatClock, formatDateTime, type TimeFormat } from "@/lib/time-format";
import { Wordmark } from "@/components/ui/primitives";

type EventDetails = { id: string; title: string; description: string | null; start_time: string; end_time: string; end_mode?: "fixed" | "finish" | "none"; all_day?: boolean; location: string | null; priority: string; category: string; organization: string | null; project: string | null; status: string; reminder_enabled?: boolean };
type Delivery = { channel_type: string; status: "pending" | "processing" | "sent" | "failed" | "skipped"; remind_at: string; sent_at: string | null; attempts: number };

function eventTimeLabel(event: EventDetails, timeFormat: TimeFormat, zone: string) {
  if (event.all_day) return "All day";
  const start = formatClock(toZoned(event.start_time, zone), timeFormat);
  if (event.end_mode === "finish") return `${start} · Ends when finished`;
  if (event.end_mode === "none") return `${start} · One-time item`;
  return `${start} – ${formatClock(toZoned(event.end_time, zone), timeFormat)}`;
}

export default function EventActionPage() {
  const [token, setToken] = useState("");
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [timeFormat, setTimeFormat] = useState<TimeFormat>("12h");
  // Shown in the account time zone, the same one the reminder message used.
  const [zone, setZone] = useState("UTC");
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [preferredAction, setPreferredAction] = useState<"attended" | "completed" | "cancelled" | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      const currentToken = new URLSearchParams(window.location.search).get("token") || "";
      const requestedAction = new URLSearchParams(window.location.search).get("action");
      if (requestedAction === "attended" || requestedAction === "completed" || requestedAction === "cancelled") setPreferredAction(requestedAction);
      setToken(currentToken);
      if (!currentToken) { setError("This event link is missing its access token."); setLoading(false); return; }
      void fetch(`/api/event-actions?token=${encodeURIComponent(currentToken)}`).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load event details.");
        setEvent(result.event);
        if (result.timeFormat === "12h" || result.timeFormat === "24h") setTimeFormat(result.timeFormat);
        setZone(isValidTimezone(result.timezone) ? result.timezone : deviceTimezone());
        setDeliveries(result.reminders ?? []);
      }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load event details.")).finally(() => setLoading(false));
    });
  }, []);

  async function updateEvent(status: "attended" | "completed" | "cancelled") {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/event-actions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, status }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update event.");
      setEvent((previous) => previous ? { ...previous, status: result.event.status } : previous);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update event."); }
    setSaving(false);
  }

  return <main className="bg-grid grid min-h-screen place-items-center bg-background p-5 text-foreground"><motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-lg rounded-[28px] border border-border bg-card p-7 shadow-float sm:p-9"><div className="mb-7 flex items-center justify-between"><Wordmark className="text-2xl" /><span className="text-[13px] text-muted-foreground">Event update</span></div>
    {loading ? <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin"/>Loading your event…</div> : error && !event ? <div className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive">{error}</div> : event ? <><h1 className="text-[28px] font-semibold leading-tight">{event.title}</h1>{event.description && <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{event.description}</p>}<div className="mt-5 space-y-3 rounded-2xl bg-secondary/60 p-4 text-[14px]"><p className="flex items-center gap-2.5"><CalendarDays className="h-4 w-4 text-accent"/>{format(toZoned(event.start_time, zone), "EEEE, MMMM d, yyyy")}</p><p className="tabular flex items-center gap-2.5"><Clock3 className="h-4 w-4 text-accent"/>{eventTimeLabel(event, timeFormat, zone)}</p><p className="text-xs capitalize text-muted-foreground">{event.priority} priority · {event.category}{event.organization ? ` · ${event.organization}` : ""}{event.project ? ` · ${event.project}` : ""}{event.location ? ` · ${event.location}` : ""}</p></div>
    <div className="mt-5 rounded-2xl border border-border p-4"><h2 className="font-sans text-[14px] font-semibold tracking-normal">Reminder delivery</h2>{!event.reminder_enabled ? <p className="mt-2 text-xs text-muted-foreground">Reminders are turned off for this event.</p> : deliveries.length ? <div className="mt-3 space-y-2">{deliveries.map((delivery) => <div key={`${delivery.channel_type}-${delivery.remind_at}`} className="flex items-center justify-between gap-3 text-xs"><span className="capitalize">{delivery.channel_type}</span><span className={delivery.status === "sent" ? "font-medium text-emerald-600" : delivery.status === "failed" ? "font-medium text-destructive" : "text-muted-foreground"}>{delivery.status === "sent" ? `Sent${delivery.sent_at ? ` · ${formatDateTime(toZoned(delivery.sent_at, zone), timeFormat, { month: "short", day: "numeric" })}` : ""}` : delivery.status === "pending" ? `Scheduled · ${formatDateTime(toZoned(delivery.remind_at, zone), timeFormat, { month: "short", day: "numeric" })}` : delivery.status === "processing" ? "Sending" : delivery.status === "skipped" ? (event.status !== "scheduled" ? `Not sent · marked ${event.status.replaceAll("_", " ")}` : "Not sent") : "Could not be delivered"}</span></div>)}</div> : <p className="mt-2 text-xs text-muted-foreground">No reminder is queued. Check the event reminder setting and your active notification channels.</p>}{event.reminder_enabled && deliveries.length > 0 && <p className="mt-3 text-[10px] text-muted-foreground">“Sent” means the channel provider accepted it; it cannot confirm that the message was opened.</p>}</div>
    {event.status === "scheduled" ? preferredAction ? <div className="mt-4"><p className="mb-2 text-xs text-muted-foreground">Confirm your response for this event.</p><button disabled={saving} onClick={() => void updateEvent(preferredAction)} className={preferredAction === "cancelled" ? "btn h-12 w-full border border-destructive/30 bg-destructive/10 text-destructive" : "btn btn-primary h-12 w-full"}>{preferredAction === "cancelled" ? <X className="h-4 w-4"/> : <Check className="h-4 w-4"/>}{saving ? "Updating…" : preferredAction === "cancelled" ? "Confirm cancellation" : preferredAction === "completed" ? "Confirm it's done" : "Confirm attendance"}</button></div> : <div className="mt-4 grid gap-2 sm:grid-cols-3">{(primaryOutcome(event) === "completed" ? ["completed", "attended"] as const : ["attended", "completed"] as const).map((status, index) => <button key={status} disabled={saving} onClick={() => void updateEvent(status)} className={index === 0 ? "btn btn-primary h-11" : "btn btn-secondary h-11"}><Check className="h-4 w-4"/>{saving && index === 0 ? "Updating…" : status === "completed" ? "Completed" : "Attended"}</button>)}<button disabled={saving} onClick={() => void updateEvent("cancelled")} className="btn btn-secondary btn-danger h-11"><X className="h-4 w-4"/>Cancel event</button></div> : <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="mt-6 flex items-center gap-2.5 rounded-xl bg-emerald-500/10 p-3.5 text-[14px] font-medium text-emerald-700 dark:text-emerald-400"><span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-500 text-white"><Check className="h-3.5 w-3.5" strokeWidth={3}/></span>Status: {event.status === "attended_late" ? "Attended late" : event.status.replaceAll("_", " ")}.</motion.div>}
    {error && <p className="mt-3 flex items-center gap-2 text-xs text-destructive"><CircleAlert className="h-4 w-4"/>{error}</p>}</> : null}
    <div className="mt-7 border-t border-border pt-5"><Link href="/" className="text-[13.5px] font-semibold text-accent hover:underline">Open nudg</Link></div>
  </motion.section></main>;
}
