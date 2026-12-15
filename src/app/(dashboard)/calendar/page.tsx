"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { addMonths, addWeeks, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, isToday, parseISO, startOfMonth, startOfWeek, subMonths, subWeeks } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, MapPin, Plus, Trash2, X, Bell, Building2, BriefcaseBusiness, Check, Repeat } from "lucide-react";
import type { CalendarEvent } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useTimeFormat } from "@/components/time-format-provider";
import { TimePicker } from "@/components/time-picker";
import { formatClock, formatDateTime, type TimeFormat } from "@/lib/time-format";
import { priorityColor } from "@/lib/priority-color";
import { describeRecurrence, type RecurrenceRule } from "@/lib/recurrence";

const CATEGORIES = ["general", "meeting", "focus time", "client", "deadline", "personal"];
const LEADS = [{ value: "default", label: "Use account default" }, { value: "none", label: "No reminder" }, { value: "0", label: "At event time" }, { value: "5", label: "5 minutes before" }, { value: "15", label: "15 minutes before" }, { value: "30", label: "30 minutes before" }, { value: "60", label: "1 hour before" }, { value: "120", label: "2 hours before" }, { value: "1440", label: "1 day before" }, { value: "10080", label: "1 week before" }];
type RepeatChoice = "none" | "daily" | "weekdays" | "weekly" | "biweekly" | "monthly";
type EventDraft = { title: string; description: string; date: string; start: string; end: string; endMode: "fixed" | "finish" | "none"; location: string; priority: string; category: string; organization: string; project: string; lead: string; repeat: RepeatChoice; repeatUntil: string };
const newDraft = (date = new Date()): EventDraft => ({ title: "", description: "", date: format(date, "yyyy-MM-dd"), start: "10:00", end: "11:00", endMode: "fixed", location: "", priority: "normal", category: "general", organization: "", project: "", lead: "default", repeat: "none", repeatUntil: "" });
const REPEATS: Array<{ value: RepeatChoice; label: string }> = [{ value: "none", label: "Does not repeat" }, { value: "daily", label: "Every day" }, { value: "weekdays", label: "Every weekday (Mon–Fri)" }, { value: "weekly", label: "Every week" }, { value: "biweekly", label: "Every 2 weeks" }, { value: "monthly", label: "Every month" }];

function recurrenceFromDraft(draft: EventDraft): RecurrenceRule | null {
  if (draft.repeat === "none") return null;
  const weekday = parseISO(draft.date).getDay();
  const until = draft.repeatUntil || null;
  switch (draft.repeat) {
    case "daily": return { freq: "daily", interval: 1, until };
    case "weekdays": return { freq: "weekly", interval: 1, by_weekday: [1, 2, 3, 4, 5], until };
    case "weekly": return { freq: "weekly", interval: 1, by_weekday: [weekday], until };
    case "biweekly": return { freq: "weekly", interval: 2, by_weekday: [weekday], until };
    case "monthly": return { freq: "monthly", interval: 1, until };
  }
}
const priorityStyle: Record<string, string> = { low: "text-slate-500 bg-slate-500/10", normal: "text-sky-600 bg-sky-500/10", high: "text-amber-600 bg-amber-500/10", urgent: "text-rose-600 bg-rose-500/10" };
function deliverySummary(event: CalendarEvent) {
  const records = event.reminder_deliveries ?? [];
  if (!records.length) return "No reminder queued";
  const failed = records.filter((record) => record.status === "failed");
  const pending = records.filter((record) => record.status === "pending" || record.status === "processing");
  if (failed.length) return `Delivery failed: ${failed.map((record) => record.channel_type).join(", ")}`;
  if (pending.length) return `Reminder ${pending.some((record) => record.status === "processing") ? "sending" : "scheduled"}`;
  if (records.some((record) => record.repeat_until_action)) return "Sent · following up until you respond";
  return `Sent to ${records.map((record) => record.channel_type).join(", ")}`;
}

function eventStatusLabel(status?: CalendarEvent["status"]) {
  if (status === "attended_late") return "Attended late";
  return (status || "scheduled").replaceAll("_", " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

function eventReminderLabel(event: CalendarEvent) {
  if (event.reminder_enabled === false) return "No reminder";
  const lead = event.reminder_lead_minutes;
  if (lead == null) return "Account default reminder";
  if (lead === 0) return "Reminder at event time";
  const amount = lead >= 1440 ? `${lead / 1440} day(s)` : lead >= 60 ? `${lead / 60} hour(s)` : `${lead} minutes`;
  return `Reminder ${amount} before`;
}

function eventTimeLabel(event: CalendarEvent, timeFormat: TimeFormat) {
  const start = formatClock(parseISO(event.start_time), timeFormat);
  if (event.end_mode === "finish") return `${start} · Ends when finished`;
  if (event.end_mode === "none") return `${start} · One-time item`;
  return `${start} – ${formatClock(parseISO(event.end_time), timeFormat)}`;
}

function deliveryLabel(delivery: NonNullable<CalendarEvent["reminder_deliveries"]>[number], timeFormat: TimeFormat) {
  if (delivery.status === "sent") {
    const sentAt = delivery.sent_at ? ` · ${formatDateTime(parseISO(delivery.sent_at), timeFormat, { month: "short", day: "numeric" })}` : "";
    return `Sent${sentAt}${delivery.repeat_until_action ? " · following up" : ""}`;
  }
  if (delivery.status === "pending") return `Scheduled · ${formatDateTime(parseISO(delivery.remind_at), timeFormat, { month: "short", day: "numeric" })}`;
  if (delivery.status === "processing") return "Sending";
  return "Delivery failed";
}

export default function CalendarPage() {
  const { timeFormat } = useTimeFormat();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"month" | "week">("month");
  const [activeEvent, setActiveEvent] = useState<CalendarEvent | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<EventDraft>(newDraft());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const openNew = useCallback((date = selectedDate) => { setDraft(newDraft(date)); setActiveEvent(null); setError(""); setEditorOpen(true); }, [selectedDate]);
  const closeEditor = useCallback(() => {
    setEditorOpen(false);
    setActiveEvent(null);
  }, []);

  const fetchEvents = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/events");
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load events.");
      const list = (result.events ?? []) as CalendarEvent[];
      setEvents(list);
      setError("");
      return list;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load events.");
      setEvents([]);
      return [];
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { queueMicrotask(() => { void fetchEvents(); }); }, [fetchEvents, currentDate]);
  useEffect(() => {
    queueMicrotask(() => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("new") === "1") {
        openNew(currentDate);
        url.searchParams.delete("new");
        window.history.replaceState({}, "", url);
      }
    });
  }, [currentDate, openNew]);

  const days = useMemo(() => view === "month"
    ? eachDayOfInterval({ start: startOfWeek(startOfMonth(currentDate)), end: endOfWeek(endOfMonth(currentDate)) })
    : eachDayOfInterval({ start: startOfWeek(currentDate), end: endOfWeek(currentDate) }), [currentDate, view]);
  const dayEvents = events.filter((event) => isSameDay(parseISO(event.start_time), selectedDate));

  function movePeriod(direction: number) {
    setCurrentDate((date) => view === "month" ? (direction > 0 ? addMonths(date, 1) : subMonths(date, 1)) : (direction > 0 ? addWeeks(date, 1) : subWeeks(date, 1)));
  }
  function openEdit(event: CalendarEvent) {
    setEditorOpen(true);
    setActiveEvent(event);
    setDraft({ title: event.title, description: event.description ?? "", date: format(parseISO(event.start_time), "yyyy-MM-dd"), start: format(parseISO(event.start_time), "HH:mm"), end: format(parseISO(event.end_time), "HH:mm"), endMode: event.end_mode ?? "fixed", location: event.location ?? "", priority: event.priority ?? "normal", category: event.category ?? "general", organization: event.organization ?? "", project: event.project ?? "", lead: event.reminder_enabled === false ? "none" : event.reminder_lead_minutes == null ? "default" : String(event.reminder_lead_minutes), repeat: "none", repeatUntil: "" });
    setError("");
  }
  function set<K extends keyof EventDraft>(key: K, value: EventDraft[K]) { setDraft((current) => ({ ...current, [key]: value })); }
  async function saveEvent(e: React.FormEvent) {
    e.preventDefault(); setSaving(true); setError("");
    const startTime = new Date(`${draft.date}T${draft.start}:00`).toISOString();
    const payload = { ...(activeEvent ? { id: activeEvent.id } : {}), title: draft.title.trim(), description: draft.description, start_time: startTime, end_time: draft.endMode === "fixed" ? new Date(`${draft.date}T${draft.end}:00`).toISOString() : startTime, end_mode: draft.endMode, location: draft.location, priority: draft.priority, category: draft.category, organization: draft.organization, project: draft.project, reminder_enabled: draft.lead !== "none", reminder_lead_minutes: draft.lead === "none" ? null : draft.lead, ...(activeEvent ? {} : { recurrence: recurrenceFromDraft(draft) }) };
    try {
      const response = await fetch("/api/events", { method: activeEvent ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save event.");
      if (result.series) {
        // A repeating event creates many occurrences; reload them all.
        await fetchEvents();
        if (result.event) setSelectedDate(parseISO(result.event.start_time));
      } else {
        setEvents((items) => activeEvent
          ? items.map((item) => item.id === result.event.id ? { ...item, ...result.event } : item)
          : [...items, result.event]);
        setSelectedDate(parseISO(result.event.start_time));
      }
      closeEditor();
      if (result.reminderWarning) setError(result.reminderWarning);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save event."); }
    setSaving(false);
  }
  async function deleteEvent(id: string, wholeSeries = false) {
    try {
      const response = await fetch(`/api/events?id=${id}${wholeSeries ? "&scope=series" : ""}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not delete event.");
      if (wholeSeries) await fetchEvents();
      else setEvents((items) => items.filter((item) => item.id !== id));
      setActiveEvent(null); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete event."); }
  }

  return <div className="mx-auto flex min-h-full max-w-[1500px] flex-col gap-6 p-5 md:p-8">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Planning workspace</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-foreground">Calendar</h1><p className="mt-1 text-sm text-muted-foreground">A clear view of priorities, people, and what needs your attention.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl border border-border bg-card p-1">{(["month", "week"] as const).map((item) => <button key={item} onClick={() => setView(item)} className={cn("rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition", view === item ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{item}</button>)}</div>
        <button onClick={() => { setCurrentDate(new Date()); setSelectedDate(new Date()); }} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-secondary">Today</button>
        <div className="flex items-center rounded-xl border border-border bg-card"><button onClick={() => movePeriod(-1)} aria-label="Previous period" className="p-2.5 text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" /></button><span className="min-w-32 text-center text-sm font-semibold">{view === "month" ? format(currentDate, "MMMM yyyy") : `${format(days[0], "MMM d")} – ${format(days[6], "MMM d, yyyy")}`}</span><button onClick={() => movePeriod(1)} aria-label="Next period" className="p-2.5 text-muted-foreground hover:text-foreground"><ChevronRight className="h-4 w-4" /></button></div>
        <button onClick={() => openNew()} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/15 transition hover:brightness-110"><Plus className="h-4 w-4" /> New event</button>
      </div>
    </header>

    {error && !editorOpen && <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-xs text-destructive"><span>{error}</span><button onClick={() => void fetchEvents()} className="shrink-0 font-semibold underline underline-offset-2">Retry</button></div>}

    <div className="grid min-h-[620px] flex-1 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="grid grid-cols-7 border-b border-border bg-secondary/40 text-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} className="py-3">{d}</div>)}</div>
        <div className={cn("grid grid-cols-7", view === "month" ? "auto-rows-fr" : "min-h-[540px] grid-rows-1")}>
          {days.map((day) => {
            const items = events.filter((event) => isSameDay(parseISO(event.start_time), day));
            return <button key={day.toISOString()} onClick={() => setSelectedDate(day)} className={cn("group min-h-[100px] border-b border-r border-border/70 p-2 text-left transition-colors hover:bg-secondary/30 md:min-h-[125px]", selectedDate.toDateString() === day.toDateString() && "bg-primary/[0.045]", view === "month" && !isSameMonth(day, currentDate) && "bg-secondary/20 text-muted-foreground/50")}>
              <div className="mb-2 flex items-center justify-between"><span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold", isToday(day) && "bg-primary text-primary-foreground", selectedDate.toDateString() === day.toDateString() && !isToday(day) && "ring-1 ring-primary text-primary")}>{format(day, "d")}</span><span className="text-[10px] text-muted-foreground">{items.length > 0 ? items.length : ""}</span></div>
              <div className="space-y-1">{items.slice(0, view === "week" ? 6 : 3).map((event) => <div key={event.id} onClick={(e) => { e.stopPropagation(); setSelectedDate(day); setActiveEvent(event); }} className={cn("flex cursor-pointer items-center gap-1.5 truncate rounded-md bg-secondary/70 px-1.5 py-1 text-[10px] font-medium text-foreground hover:bg-secondary", event.status === "cancelled" && "opacity-50 line-through")} title={`${event.title} · ${event.priority} priority · ${eventStatusLabel(event.status)}`}><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: priorityColor(event.priority) }} /><span className="truncate">{view === "week" && !event.all_day ? `${formatClock(parseISO(event.start_time), timeFormat)} ` : ""}{event.title}</span></div>)}{items.length > (view === "week" ? 6 : 3) && <span className="pl-1 text-[10px] text-muted-foreground">+{items.length - (view === "week" ? 6 : 3)} more</span>}</div>
            </button>;
          })}
        </div>
      </section>

      <aside className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="border-b border-border p-5"><div className="flex items-center justify-between"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Selected day</p><h2 className="mt-1 text-lg font-bold">{format(selectedDate, "EEEE, MMM d")}</h2></div><button onClick={() => openNew(selectedDate)} aria-label="Add event to selected day" className="rounded-xl bg-primary/10 p-2.5 text-primary hover:bg-primary/15"><Plus className="h-4 w-4" /></button></div><p className="mt-2 text-xs text-muted-foreground">{dayEvents.length} {dayEvents.length === 1 ? "event" : "events"}</p></div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">{loading ? <p className="py-8 text-center text-sm text-muted-foreground">Loading calendar…</p> : dayEvents.length === 0 ? <div className="py-12 text-center"><CalendarDays className="mx-auto h-8 w-8 text-muted-foreground/35"/><p className="mt-3 text-sm font-medium">Nothing scheduled</p><p className="mt-1 text-xs text-muted-foreground">Use this space for focused work.</p><button onClick={() => openNew(selectedDate)} className="mt-4 text-xs font-semibold text-primary">Add an event</button></div> : dayEvents.map((event) => <button key={event.id} onClick={() => setActiveEvent(event)} className="w-full rounded-xl border border-border/80 p-3 text-left transition hover:border-primary/40 hover:bg-secondary/25"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-sm font-semibold">{event.title}</p><p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="h-3 w-3"/>{event.all_day ? "All day" : eventTimeLabel(event, timeFormat)}</p></div><div className="flex shrink-0 flex-col items-end gap-1"><span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize", priorityStyle[event.priority ?? "normal"])}>{event.priority ?? "normal"}</span><span className="text-[9px] font-medium text-muted-foreground">{eventStatusLabel(event.status)}</span></div></div><div className="mt-2 flex flex-wrap gap-1.5"><span className="rounded-md bg-secondary px-2 py-1 text-[10px] capitalize text-muted-foreground">{event.category || "general"}</span>{event.organization && <span className="max-w-32 truncate rounded-md bg-secondary px-2 py-1 text-[10px] text-muted-foreground">{event.organization}</span>}</div><p className={cn("mt-2 flex items-center gap-1 text-[10px]", event.reminder_deliveries?.some((record) => record.status === "failed") ? "text-destructive" : "text-muted-foreground")}><Bell className="h-3 w-3"/>{deliverySummary(event)}</p></button>)}</div>
      </aside>
    </div>

    {activeEvent && !editorOpen && <div className="fixed inset-0 z-50 flex items-center justify-center p-4"><button aria-label="Close event details" onClick={() => setActiveEvent(null)} className="fixed inset-0 bg-black/55 backdrop-blur-sm"/><div className="relative z-10 w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: priorityColor(activeEvent.priority) }}/><h3 className="text-xl font-bold">{activeEvent.title}</h3></div><div className="mt-2 flex gap-2"><span className={cn("rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize", priorityStyle[activeEvent.priority ?? "normal"])}>{activeEvent.priority ?? "normal"} priority</span><span className="rounded-full bg-secondary px-2.5 py-1 text-[10px] capitalize text-muted-foreground">{activeEvent.category || "general"}</span></div></div><button onClick={() => setActiveEvent(null)} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary"><X className="h-4 w-4"/></button></div>
      {activeEvent.description && <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{activeEvent.description}</p>}<div className="mt-5 space-y-3 rounded-xl bg-secondary/40 p-4 text-sm"><p className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-primary"/>{format(parseISO(activeEvent.start_time), "EEEE, MMMM d, yyyy")}</p><p className="flex items-center gap-2"><Clock3 className="h-4 w-4 text-primary"/>{activeEvent.all_day ? "All day" : eventTimeLabel(activeEvent, timeFormat)}</p><p className="flex items-center gap-2"><Check className="h-4 w-4 text-primary"/>Status: {eventStatusLabel(activeEvent.status)}</p>{activeEvent.series_id && <p className="flex items-center gap-2"><Repeat className="h-4 w-4 text-primary"/>{activeEvent.recurrence ? describeRecurrence(activeEvent.recurrence) : "Part of a repeating series"}</p>}{activeEvent.location && <p className="flex items-center gap-2"><MapPin className="h-4 w-4 text-primary"/>{activeEvent.location}</p>}{activeEvent.organization && <p className="flex items-center gap-2"><Building2 className="h-4 w-4 text-primary"/>{activeEvent.organization}</p>}{activeEvent.project && <p className="flex items-center gap-2"><BriefcaseBusiness className="h-4 w-4 text-primary"/>{activeEvent.project}</p>}<p className="flex items-center gap-2"><Bell className="h-4 w-4 text-primary"/>{eventReminderLabel(activeEvent)}</p></div><div className="mt-4 rounded-xl border border-border p-3"><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Reminder delivery</p>{activeEvent.reminder_deliveries?.length ? <div className="mt-2 space-y-1.5">{activeEvent.reminder_deliveries.map((delivery, index) => <div key={`${delivery.channel_type}-${index}`} className="flex justify-between gap-3 text-[11px]"><span className="capitalize">{delivery.channel_type}</span><span className={delivery.status === "sent" ? "text-emerald-600" : delivery.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{deliveryLabel(delivery, timeFormat)}</span></div>)}</div> : <p className="mt-2 text-[11px] text-muted-foreground">{activeEvent.reminder_enabled === false ? "Reminders are turned off for this event." : "No reminder is queued for a channel."}</p>}<p className="mt-2 text-[10px] text-muted-foreground">Sent means the channel accepted the reminder; it cannot confirm that it was opened.</p></div><div className="mt-5 flex justify-between border-t border-border pt-4"><div className="flex flex-wrap gap-1"><button onClick={() => void deleteEvent(activeEvent.id)} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4"/>{activeEvent.series_id ? "Delete this one" : "Delete"}</button>{activeEvent.series_id && <button onClick={() => void deleteEvent(activeEvent.id, true)} className="rounded-lg px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10">Delete this &amp; following</button>}</div><button onClick={() => openEdit(activeEvent)} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">Edit event</button></div></div></div>}

    {editorOpen && <div className="fixed inset-0 z-50 flex items-center justify-center p-3"><button aria-label="Close editor" onClick={closeEditor} className="fixed inset-0 bg-black/55 backdrop-blur-sm"/><div className="relative z-10 max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl sm:p-6"><div className="flex items-center justify-between border-b border-border pb-4"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Event details</p><h3 className="mt-1 text-lg font-bold">{activeEvent ? "Edit event" : "Create an event"}</h3></div><button onClick={closeEditor} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary"><X className="h-4 w-4"/></button></div>
      <form onSubmit={saveEvent} className="mt-4 space-y-4"><div className="grid gap-4 sm:grid-cols-2"><label className="sm:col-span-2"><span className="text-xs font-medium">Event title *</span><input required maxLength={160} value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Quarterly planning review" className="mt-1 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary"/></label><label><span className="text-xs font-medium">Date</span><input required type="date" value={draft.date} onChange={(e) => set("date", e.target.value)} className="mt-1 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm"/></label><div className="grid grid-cols-2 gap-2"><label><span className="text-xs font-medium">Starts</span><TimePicker value={draft.start} onChange={(value) => set("start", value)} timeFormat={timeFormat} label="Event start time" className="mt-1"/></label>{draft.endMode === "fixed" && <label><span className="text-xs font-medium">Ends</span><TimePicker value={draft.end} onChange={(value) => set("end", value)} timeFormat={timeFormat} label="Event end time" className="mt-1"/></label>}</div><label><span className="text-xs font-medium">End time</span><select value={draft.endMode} onChange={(e) => set("endMode", e.target.value as EventDraft["endMode"])} className="form-select mt-1 w-full"><option value="fixed">Set a fixed end time</option><option value="finish">Ends when finished</option><option value="none">One-time item · no duration</option></select></label><label><span className="text-xs font-medium">Priority</span><select value={draft.priority} onChange={(e) => set("priority", e.target.value)} className="form-select mt-1 w-full">{["low", "normal", "high", "urgent"].map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}</select></label><label><span className="text-xs font-medium">Category</span><select value={draft.category} onChange={(e) => set("category", e.target.value)} className="form-select mt-1 w-full">{CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/\b\w/g, (x) => x.toUpperCase())}</option>)}</select></label><label><span className="text-xs font-medium">Organization / client</span><input maxLength={120} value={draft.organization} onChange={(e) => set("organization", e.target.value)} placeholder="Company or team" className="mt-1 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm"/></label><label><span className="text-xs font-medium">Project</span><input maxLength={120} value={draft.project} onChange={(e) => set("project", e.target.value)} placeholder="Project name" className="mt-1 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm"/></label><label><span className="text-xs font-medium">Location</span><input maxLength={200} value={draft.location} onChange={(e) => set("location", e.target.value)} placeholder="Room, office, or meeting link" className="mt-1 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm"/></label>{!activeEvent && <><label><span className="text-xs font-medium">Repeat</span><select value={draft.repeat} onChange={(e) => set("repeat", e.target.value as RepeatChoice)} className="form-select mt-1 w-full">{REPEATS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>{draft.repeat !== "none" ? <label><span className="text-xs font-medium">Repeat until <span className="text-muted-foreground">(optional)</span></span><input type="date" min={draft.date} value={draft.repeatUntil} onChange={(e) => set("repeatUntil", e.target.value)} className="mt-1 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm"/></label> : <div className="hidden sm:block"/>}</>}{activeEvent?.series_id && <p className="sm:col-span-2 rounded-xl bg-secondary/40 px-3 py-2 text-[11px] text-muted-foreground">Changes apply to this occurrence only.</p>}<label><span className="text-xs font-medium">Reminder</span><select value={draft.lead} onChange={(e) => set("lead", e.target.value)} className="form-select mt-1 w-full">{LEADS.map((lead) => <option key={lead.value} value={lead.value}>{lead.label}</option>)}</select></label><label className="sm:col-span-2"><span className="text-xs font-medium">Notes</span><textarea rows={3} maxLength={2000} value={draft.description} onChange={(e) => set("description", e.target.value)} placeholder="Agenda, preparation, or follow-up notes" className="mt-1 w-full resize-y rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-sm"/></label><div className="sm:col-span-2"><span className="text-xs font-medium">Calendar color</span><div className="mt-2 flex items-center gap-2 rounded-xl border border-border bg-secondary/30 px-3 py-2.5 text-xs text-muted-foreground"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: priorityColor(draft.priority) }}/><span>Automatically set from the selected priority</span></div></div></div>
      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}<div className="flex justify-end gap-2 border-t border-border pt-4"><button type="button" onClick={closeEditor} className="rounded-xl px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary">Cancel</button><button disabled={saving} type="submit" className="rounded-xl bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : activeEvent ? "Save changes" : "Create event"}</button></div></form></div></div>}
  </div>;
}
