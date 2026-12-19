"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { addMonths, addWeeks, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, parseISO, startOfMonth, startOfWeek, subMonths, subWeeks } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, MapPin, Plus, Trash2, Bell, Building2, BriefcaseBusiness, Repeat, Pencil } from "lucide-react";
import type { CalendarEvent } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useTimeFormat } from "@/components/time-format-provider";
import { TimePicker } from "@/components/time-picker";
import { formatClock, formatDateTime, type TimeFormat } from "@/lib/time-format";
import { fromZoned, toZoned } from "@/lib/zoned";
import { TimezoneNote } from "@/components/timezone-note";
import { priorityColor } from "@/lib/priority-color";
import { describeRecurrence, type RecurrenceRule } from "@/lib/recurrence";
import { EASE_OUT, Modal, PageHeader, Spinner, useHydrated } from "@/components/ui/primitives";
import { EventStatusControls } from "@/components/event-status-controls";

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
const priorityStyle: Record<string, string> = { low: "text-slate-600 bg-slate-500/12 dark:text-slate-300", normal: "text-sky-700 bg-sky-500/12 dark:text-sky-300", high: "text-amber-700 bg-amber-500/12 dark:text-amber-300", urgent: "text-rose-700 bg-rose-500/12 dark:text-rose-300" };
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Why a reminder was deliberately not sent, e.g. "marked attended". */
function notSentReason(event: Pick<CalendarEvent, "status" | "reminder_enabled">) {
  if (event.status && event.status !== "scheduled") return `marked ${eventStatusLabel(event.status).toLowerCase()}`;
  if (event.reminder_enabled === false) return "reminders off";
  return "not needed";
}

function deliverySummary(event: CalendarEvent) {
  const records = event.reminder_deliveries ?? [];
  if (!records.length) return "No reminder queued";
  const failed = records.filter((record) => record.status === "failed");
  const pending = records.filter((record) => record.status === "pending" || record.status === "processing");
  const sent = records.filter((record) => record.status === "sent");
  if (failed.length) return `Delivery failed: ${failed.map((record) => record.channel_type).join(", ")}`;
  if (pending.length) return `Reminder ${pending.some((record) => record.status === "processing") ? "sending" : "scheduled"}`;
  if (!sent.length) return `Reminder not sent · ${notSentReason(event)}`;
  if (sent.some((record) => record.repeat_until_action)) return "Sent · following up until you respond";
  return `Sent to ${sent.map((record) => record.channel_type).join(", ")}`;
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

function eventTimeLabel(event: CalendarEvent, timeFormat: TimeFormat, zone: string) {
  const start = formatClock(toZoned(event.start_time, zone), timeFormat);
  if (event.end_mode === "finish") return `${start} · Ends when finished`;
  if (event.end_mode === "none") return `${start} · One-time item`;
  return `${start} – ${formatClock(toZoned(event.end_time, zone), timeFormat)}`;
}

function deliveryLabel(delivery: NonNullable<CalendarEvent["reminder_deliveries"]>[number], event: CalendarEvent, timeFormat: TimeFormat, zone: string) {
  if (delivery.status === "sent") {
    const sentAt = delivery.sent_at ? ` · ${formatDateTime(toZoned(delivery.sent_at, zone), timeFormat, { month: "short", day: "numeric" })}` : "";
    return `Sent${sentAt}${delivery.repeat_until_action ? " · following up" : ""}`;
  }
  if (delivery.status === "pending") return `Scheduled · ${formatDateTime(toZoned(delivery.remind_at, zone), timeFormat, { month: "short", day: "numeric" })}`;
  if (delivery.status === "processing") return "Sending";
  if (delivery.status === "skipped") return `Not sent · ${notSentReason(event)}`;
  return "Delivery failed";
}

export default function CalendarPage() {
  const hydrated = useHydrated();
  const { ready } = useTimeFormat();
  // "Today" depends on the account time zone, which the UTC server can't know, so wait for it.
  if (!hydrated || !ready) return <div className="mx-auto flex min-h-full max-w-[1500px] flex-col gap-5 px-5 py-6 md:px-10 md:py-10" aria-busy="true">
    <div className="skeleton h-16 w-64" />
    <div className="skeleton h-10 w-full max-w-md" />
    <div className="grid min-h-[620px] flex-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]"><div className="skeleton rounded-[20px]" /><div className="skeleton rounded-[20px]" /></div>
  </div>;
  return <CalendarView />;
}

function CalendarView() {
  const { timeFormat, timezone, zoned, now } = useTimeFormat();
  const isToday = (day: Date) => isSameDay(day, now());
  const [currentDate, setCurrentDate] = useState(() => now());
  const [selectedDate, setSelectedDate] = useState(() => now());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"month" | "week">("month");
  const [activeEvent, setActiveEvent] = useState<CalendarEvent | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<EventDraft>(() => newDraft(now()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [slideDirection, setSlideDirection] = useState(0);
  // Keep the last opened event so the details dialog can animate out after it closes.
  const [shownEvent, setShownEvent] = useState<CalendarEvent | null>(null);
  if (activeEvent && activeEvent !== shownEvent) setShownEvent(activeEvent);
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
  const dayEvents = events.filter((event) => isSameDay(zoned(event.start_time), selectedDate));

  function movePeriod(direction: number) {
    setSlideDirection(direction);
    setCurrentDate((date) => view === "month" ? (direction > 0 ? addMonths(date, 1) : subMonths(date, 1)) : (direction > 0 ? addWeeks(date, 1) : subWeeks(date, 1)));
  }
  function openEdit(event: CalendarEvent) {
    setEditorOpen(true);
    setActiveEvent(event);
    setDraft({ title: event.title, description: event.description ?? "", date: format(zoned(event.start_time), "yyyy-MM-dd"), start: format(zoned(event.start_time), "HH:mm"), end: format(zoned(event.end_time), "HH:mm"), endMode: event.end_mode ?? "fixed", location: event.location ?? "", priority: event.priority ?? "normal", category: event.category ?? "general", organization: event.organization ?? "", project: event.project ?? "", lead: event.reminder_enabled === false ? "none" : event.reminder_lead_minutes == null ? "default" : String(event.reminder_lead_minutes), repeat: "none", repeatUntil: "" });
    setError("");
  }
  function set<K extends keyof EventDraft>(key: K, value: EventDraft[K]) { setDraft((current) => ({ ...current, [key]: value })); }
  async function saveEvent(e: React.FormEvent) {
    e.preventDefault(); setSaving(true); setError("");
    const startTime = fromZoned(draft.date, draft.start, timezone).toISOString();
    const payload = { ...(activeEvent ? { id: activeEvent.id } : {}), title: draft.title.trim(), description: draft.description, start_time: startTime, end_time: draft.endMode === "fixed" ? fromZoned(draft.date, draft.end, timezone).toISOString() : startTime, end_mode: draft.endMode, location: draft.location, priority: draft.priority, category: draft.category, organization: draft.organization, project: draft.project, reminder_enabled: draft.lead !== "none", reminder_lead_minutes: draft.lead === "none" ? null : draft.lead, ...(activeEvent ? {} : { recurrence: recurrenceFromDraft(draft) }) };
    try {
      const response = await fetch("/api/events", { method: activeEvent ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save event.");
      if (result.series) {
        // A repeating event creates many occurrences; reload them all.
        await fetchEvents();
        if (result.event) setSelectedDate(zoned(result.event.start_time));
      } else {
        setEvents((items) => activeEvent
          ? items.map((item) => item.id === result.event.id ? { ...item, ...result.event } : item)
          : [...items, result.event]);
        setSelectedDate(zoned(result.event.start_time));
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

  function setEventStatus(id: string, status: NonNullable<CalendarEvent["status"]>) {
    setEvents((items) => items.map((item) => item.id === id ? { ...item, status } : item));
    setActiveEvent((current) => current && current.id === id ? { ...current, status } : current);
  }

  function goToToday() { setSlideDirection(0); setCurrentDate(now()); setSelectedDate(now()); }

  // Keyboard shortcuts: ← → change period, T jumps to today, N adds an event.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (editorOpen || activeEvent || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); movePeriod(-1); }
      else if (event.key === "ArrowRight") { event.preventDefault(); movePeriod(1); }
      else if (event.key.toLowerCase() === "t") goToToday();
      else if (event.key.toLowerCase() === "n") { event.preventDefault(); openNew(selectedDate); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const periodLabel = view === "month" ? format(currentDate, "MMMM yyyy") : `${format(days[0], "MMM d")} – ${format(days[6], "MMM d, yyyy")}`;
  const detail = shownEvent;
  const maxChips = view === "week" ? 6 : 3;

  return <div className="mx-auto flex min-h-full max-w-[1500px] flex-col gap-5 px-5 py-6 md:px-10 md:py-10">
    <PageHeader
      title="Calendar"
      description="Plan your weeks, see what's coming, and check that reminders went out."
      actions={<button onClick={() => openNew()} className="btn btn-accent" title="New event (N)"><Plus className="h-4 w-4" /> New event</button>}
    ><TimezoneNote className="mt-2" /></PageHeader>

    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <div className="flex items-center rounded-xl border border-border bg-card shadow-soft">
          <button onClick={() => movePeriod(-1)} aria-label={`Previous ${view}`} title={`Previous ${view} (←)`} className="btn btn-ghost btn-icon rounded-r-none"><ChevronLeft className="h-4 w-4" /></button>
          <button onClick={() => movePeriod(1)} aria-label={`Next ${view}`} title={`Next ${view} (→)`} className="btn btn-ghost btn-icon rounded-l-none"><ChevronRight className="h-4 w-4" /></button>
        </div>
        <button onClick={goToToday} className="btn btn-secondary btn-sm h-[38px]" title="Go to today (T)">Today</button>
        <AnimatePresence mode="wait" initial={false}>
          <motion.h2 key={periodLabel} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }} className="ml-2 text-lg font-semibold sm:text-xl" aria-live="polite">{periodLabel}</motion.h2>
        </AnimatePresence>
        {loading && <Spinner className="ml-1 text-muted-foreground" />}
      </div>
      <div className="relative flex rounded-xl border border-border bg-card p-1 shadow-soft" role="tablist" aria-label="Calendar view">
        {(["month", "week"] as const).map((item) => (
          <button key={item} role="tab" aria-selected={view === item} onClick={() => setView(item)} className={cn("relative z-10 h-8 rounded-lg px-4 text-[13px] font-semibold capitalize", view === item ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
            {view === item && <motion.span layoutId="calendar-view" transition={{ type: "spring", stiffness: 500, damping: 38 }} className="absolute inset-0 -z-10 rounded-lg bg-primary" />}
            {item}
          </button>
        ))}
      </div>
    </div>

    <AnimatePresence initial={false}>
      {error && !editorOpen && (
        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.06] px-4 py-3 text-[13px] text-destructive">
            <span>{error}</span>
            <button onClick={() => void fetchEvents()} className="btn btn-sm btn-danger shrink-0">Try again</button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>

    <div className="grid min-h-[620px] flex-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <section className="surface flex flex-col overflow-hidden" aria-label={periodLabel}>
        <div className="grid grid-cols-7 border-b border-border text-center text-[12px] font-medium text-muted-foreground">
          {WEEKDAYS.map((d, index) => <div key={d} className="py-2.5">{view === "week" ? <span>{d} <span className={cn("tabular ml-0.5 font-semibold", isToday(days[index]) ? "text-accent" : "text-foreground")}>{format(days[index], "d")}</span></span> : d}</div>)}
        </div>
        <motion.div
          key={`${view}-${format(days[0], "yyyy-MM-dd")}`}
          initial={{ opacity: 0, x: slideDirection * 24 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          className={cn("grid flex-1 grid-cols-7", view === "month" ? "auto-rows-fr" : "grid-rows-1")}
        >
          {days.map((day) => {
            const items = events.filter((event) => isSameDay(zoned(event.start_time), day));
            const selected = isSameDay(selectedDate, day);
            const outside = view === "month" && !isSameMonth(day, currentDate);
            return <div
              key={day.toISOString()}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              aria-label={`${format(day, "EEEE, MMMM d")}, ${items.length} ${items.length === 1 ? "event" : "events"}`}
              onClick={() => setSelectedDate(day)}
              onDoubleClick={() => openNew(day)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedDate(day); } }}
              className={cn(
                "group relative min-h-[86px] cursor-pointer border-b border-r border-border/70 p-1.5 text-left outline-none transition-colors [&:nth-child(7n)]:border-r-0 sm:p-2 md:min-h-[116px]",
                view === "week" && "min-h-[420px] md:min-h-[520px]",
                selected ? "bg-accent/[0.05]" : "hover:bg-secondary/40",
                outside && "bg-secondary/25",
                "focus-visible:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              )}
            >
              {selected && <motion.span layoutId="calendar-selected" transition={{ type: "spring", stiffness: 500, damping: 40 }} className="pointer-events-none absolute inset-0 border-2 border-accent/60" />}
              <div className="mb-1.5 flex items-center justify-between">
                <span className={cn("tabular grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold sm:h-7 sm:w-7 sm:text-[12.5px]", isToday(day) ? "bg-accent text-accent-foreground" : outside ? "text-muted-foreground/50" : "text-foreground", view === "week" && "hidden")}>{format(day, "d")}</span>
                <button type="button" onClick={(e) => { e.stopPropagation(); openNew(day); }} aria-label={`Add event on ${format(day, "MMMM d")}`} className="hidden h-6 w-6 place-items-center rounded-md text-muted-foreground opacity-0 sm:grid hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"><Plus className="h-3.5 w-3.5" /></button>
              </div>
              {/* Dots on small screens, titled chips from sm up. */}
              <div className="flex flex-wrap gap-1 sm:hidden">{items.slice(0, 4).map((event) => <span key={event.id} className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: priorityColor(event.priority) }} />)}</div>
              <div className="hidden space-y-1 sm:block">
                {items.slice(0, maxChips).map((event) => <button
                  type="button"
                  key={event.id}
                  onClick={(e) => { e.stopPropagation(); setSelectedDate(day); setActiveEvent(event); }}
                  className={cn("flex w-full items-center gap-1.5 truncate rounded-md border-l-2 px-1.5 py-[3px] text-left text-[11.5px] font-medium text-foreground transition hover:brightness-95 dark:hover:brightness-125", event.status === "cancelled" && "opacity-50 line-through")}
                  style={{ borderLeftColor: priorityColor(event.priority), backgroundColor: `color-mix(in srgb, ${priorityColor(event.priority)} 13%, var(--card))` }}
                  title={`${event.title} · ${event.priority} priority · ${eventStatusLabel(event.status)}`}
                >
                  <span className="truncate">{!event.all_day ? <span className="tabular mr-1 text-muted-foreground">{formatClock(zoned(event.start_time), timeFormat)}</span> : null}{event.title}</span>
                </button>)}
                {items.length > maxChips && <span className="block pl-1.5 text-[11px] font-medium text-muted-foreground">+{items.length - maxChips} more</span>}
              </div>
            </div>;
          })}
        </motion.div>
      </section>

      <aside className="surface flex flex-col overflow-hidden" aria-labelledby="selected-day-heading">
        <div className="flex items-start justify-between gap-3 border-b border-border p-5">
          <div>
            <p className="text-[13px] font-medium text-muted-foreground">{isToday(selectedDate) ? "Today" : format(selectedDate, "yyyy")}</p>
            <AnimatePresence mode="wait" initial={false}>
              <motion.h2 key={selectedDate.toDateString()} id="selected-day-heading" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }} className="mt-0.5 text-xl font-semibold">{format(selectedDate, "EEEE, MMM d")}</motion.h2>
            </AnimatePresence>
            <p className="mt-1 text-[13px] text-muted-foreground">{dayEvents.length} {dayEvents.length === 1 ? "event" : "events"}</p>
          </div>
          <button onClick={() => openNew(selectedDate)} aria-label="Add event to selected day" className="btn btn-secondary btn-icon"><Plus className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          {loading && events.length === 0 ? <div className="space-y-2 p-1">{[0, 1].map((row) => <div key={row} className="skeleton h-[92px]" />)}</div>
            : dayEvents.length === 0 ? <div className="flex flex-col items-center px-4 py-12 text-center">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-secondary text-muted-foreground"><CalendarDays className="h-5 w-5" /></div>
              <p className="mt-4 font-display text-base font-semibold">Nothing scheduled</p>
              <p className="mt-1 text-[13px] text-muted-foreground">Double-click any day, or press <span className="kbd">N</span>, to add an event.</p>
              <button onClick={() => openNew(selectedDate)} className="btn btn-secondary btn-sm mt-5"><Plus className="h-3.5 w-3.5" />Add an event</button>
            </div>
            : <AnimatePresence initial={false} mode="popLayout">
              {dayEvents.map((event, index) => <motion.button
                layout
                key={event.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { delay: index * 0.03 } }}
                exit={{ opacity: 0, scale: 0.97 }}
                onClick={() => setActiveEvent(event)}
                className="mb-2 block w-full rounded-2xl border border-border bg-card p-3.5 text-left hover:border-foreground/20 hover:shadow-raised"
              >
                <div className="flex items-start gap-3">
                  <span className="mt-1 h-9 w-[3px] shrink-0 rounded-full" style={{ backgroundColor: priorityColor(event.priority) }} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className={cn("truncate text-[14.5px] font-semibold", event.status === "cancelled" && "line-through opacity-60")}>{event.title}</p>
                      <span className={cn("chip shrink-0 capitalize", priorityStyle[event.priority ?? "normal"])}>{event.priority ?? "normal"}</span>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />{event.all_day ? "All day" : eventTimeLabel(event, timeFormat, timezone)}</p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      <span className="chip">{eventStatusLabel(event.status)}</span>
                      <span className="chip capitalize">{event.category || "general"}</span>
                      {event.organization && <span className="chip max-w-36 truncate">{event.organization}</span>}
                      {event.series_id && <span className="chip"><Repeat className="h-3 w-3" />Repeats</span>}
                    </div>
                    <p className={cn("mt-2.5 flex items-center gap-1.5 text-[12px]", event.reminder_deliveries?.some((record) => record.status === "failed") ? "text-destructive" : "text-muted-foreground")}><Bell className="h-3.5 w-3.5" />{deliverySummary(event)}</p>
                  </div>
                </div>
              </motion.button>)}
            </AnimatePresence>}
        </div>
        <p className="hidden border-t border-border px-5 py-3 text-[12px] text-muted-foreground xl:block">Shortcuts: <span className="kbd">←</span> <span className="kbd">→</span> change {view}, <span className="kbd">T</span> today, <span className="kbd">N</span> new event</p>
      </aside>
    </div>

    {/* ── Event details ── */}
    <Modal
      open={Boolean(activeEvent) && !editorOpen}
      onClose={() => setActiveEvent(null)}
      title={detail ? <span className="flex items-center gap-2.5"><span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: priorityColor(detail.priority) }} />{detail.title}</span> : ""}
      description={detail ? <span className="mt-1 flex flex-wrap gap-1.5"><span className={cn("chip", priorityStyle[detail.priority ?? "normal"])}><span className="capitalize">{detail.priority ?? "normal"}</span> priority</span><span className="chip capitalize">{detail.category || "general"}</span></span> : null}
      footer={detail ? <>
        <div className="flex flex-wrap gap-1">
          <button onClick={() => void deleteEvent(detail.id)} className="btn btn-danger btn-sm"><Trash2 className="h-4 w-4" />{detail.series_id ? "Delete this one" : "Delete"}</button>
          {detail.series_id && <button onClick={() => void deleteEvent(detail.id, true)} className="btn btn-danger btn-sm">Delete this &amp; following</button>}
        </div>
        <button onClick={() => openEdit(detail)} className="btn btn-primary btn-sm"><Pencil className="h-3.5 w-3.5" />Edit event</button>
      </> : null}
    >
      {detail && <>
        {detail.description && <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{detail.description}</p>}
        <dl className="mt-4 divide-y divide-border rounded-2xl border border-border text-[13.5px]">
          {[
            [CalendarDays, "Date", format(zoned(detail.start_time), "EEEE, MMMM d, yyyy")],
            [Clock3, "Time", detail.all_day ? "All day" : eventTimeLabel(detail, timeFormat, timezone)],
            ...(detail.series_id ? [[Repeat, "Repeats", detail.recurrence ? describeRecurrence(detail.recurrence) : "Part of a repeating series"]] : []),
            ...(detail.location ? [[MapPin, "Location", detail.location]] : []),
            ...(detail.organization ? [[Building2, "Organization", detail.organization]] : []),
            ...(detail.project ? [[BriefcaseBusiness, "Project", detail.project]] : []),
            [Bell, "Reminder", eventReminderLabel(detail)],
          ].map(([Icon, label, value]) => {
            const IconComponent = Icon as typeof CalendarDays;
            return <div key={label as string} className="flex items-center gap-3 px-4 py-2.5">
              <IconComponent className="h-4 w-4 shrink-0 text-muted-foreground" />
              <dt className="w-24 shrink-0 text-muted-foreground">{label as string}</dt>
              <dd className="min-w-0 flex-1 font-medium">{value as string}</dd>
            </div>;
          })}
        </dl>
        <div className="mt-4 rounded-2xl border border-border p-4">
          <p className="mb-2.5 text-[13px] font-semibold">{detail.status && detail.status !== "scheduled" ? "Outcome" : "How did it go?"}</p>
          <EventStatusControls key={detail.id} event={detail} onChange={(status) => setEventStatus(detail.id, status)} />
        </div>
        <div className="mt-4 rounded-2xl bg-secondary/50 p-4">
          <p className="text-[13px] font-semibold">Reminder delivery</p>
          {detail.reminder_deliveries?.length
            ? <ul className="mt-2 space-y-1.5">{detail.reminder_deliveries.map((delivery, index) => <li key={`${delivery.channel_type}-${index}`} className="flex justify-between gap-3 text-[13px]"><span className="capitalize">{delivery.channel_type}</span><span className={cn("flex items-center gap-1.5", delivery.status === "sent" ? "text-emerald-700 dark:text-emerald-400" : delivery.status === "failed" ? "text-destructive" : "text-muted-foreground")}><span className={cn("h-1.5 w-1.5 rounded-full", delivery.status === "sent" ? "bg-emerald-500" : delivery.status === "failed" ? "bg-destructive" : "bg-muted-foreground/50")} />{deliveryLabel(delivery, detail, timeFormat, timezone)}</span></li>)}</ul>
            : <p className="mt-1.5 text-[13px] text-muted-foreground">{detail.reminder_enabled === false ? "Reminders are turned off for this event." : "No reminder is queued for a channel."}</p>}
          <p className="mt-3 text-[12px] text-muted-foreground">“Sent” means the channel accepted the reminder. It can&apos;t confirm the message was opened.</p>
        </div>
      </>}
    </Modal>

    {/* ── Create / edit ── */}
    <Modal
      open={editorOpen}
      onClose={closeEditor}
      size="lg"
      title={activeEvent ? "Edit event" : "New event"}
      description={activeEvent?.series_id ? "Changes apply to this occurrence only." : undefined}
      footer={<>
        <span className="hidden text-[12px] text-muted-foreground sm:block"><span className="kbd">Esc</span> to close</span>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={closeEditor} className="btn btn-ghost">Cancel</button>
          <button disabled={saving} type="submit" form="event-editor" className="btn btn-primary min-w-[128px]">{saving ? <><Spinner />Saving…</> : activeEvent ? "Save changes" : "Create event"}</button>
        </div>
      </>}
    >
      <form id="event-editor" onSubmit={saveEvent} className="space-y-6">
        <fieldset className="space-y-3">
          <label className="block"><span className="field-label">Title</span><input required autoFocus maxLength={160} value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Quarterly planning review" className="field mt-1.5 text-[15px]" /></label>
        </fieldset>

        <fieldset>
          <legend className="mb-2.5 text-[13px] font-semibold text-muted-foreground">When</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="field-label">Date</span><input required type="date" value={draft.date} onChange={(e) => set("date", e.target.value)} className="field mt-1.5" /></label>
            <label><span className="field-label">How it ends</span><select value={draft.endMode} onChange={(e) => set("endMode", e.target.value as EventDraft["endMode"])} className="form-select mt-1.5 w-full"><option value="fixed">At a set time</option><option value="finish">When it&apos;s finished</option><option value="none">No duration (one-time item)</option></select></label>
            <label><span className="field-label">Starts</span><TimePicker value={draft.start} onChange={(value) => set("start", value)} timeFormat={timeFormat} label="Event start time" className="mt-1.5" /></label>
            {draft.endMode === "fixed" ? <label><span className="field-label">Ends</span><TimePicker value={draft.end} onChange={(value) => set("end", value)} timeFormat={timeFormat} label="Event end time" className="mt-1.5" /></label> : <p className="self-end pb-2.5 text-[12.5px] text-muted-foreground">{draft.endMode === "finish" ? "Mark it complete when you're done." : "A single moment with no length."}</p>}
            {!activeEvent && <>
              <label><span className="field-label">Repeat</span><select value={draft.repeat} onChange={(e) => set("repeat", e.target.value as RepeatChoice)} className="form-select mt-1.5 w-full">{REPEATS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
              <AnimatePresence initial={false}>
                {draft.repeat !== "none" && <motion.label initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><span className="field-label">Repeat until <span className="font-normal text-muted-foreground">(optional)</span></span><input type="date" min={draft.date} value={draft.repeatUntil} onChange={(e) => set("repeatUntil", e.target.value)} className="field mt-1.5" /></motion.label>}
              </AnimatePresence>
            </>}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2.5 text-[13px] font-semibold text-muted-foreground">Priority</legend>
          <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-secondary p-1" role="radiogroup" aria-label="Priority">
            {PRIORITIES.map((p) => <button
              key={p}
              type="button"
              role="radio"
              aria-checked={draft.priority === p}
              onClick={() => set("priority", p)}
              className={cn("relative flex h-9 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold capitalize", draft.priority === p ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {draft.priority === p && <motion.span layoutId="priority-pick" transition={{ type: "spring", stiffness: 500, damping: 38 }} className="absolute inset-0 rounded-lg bg-card shadow-soft" />}
              <span className="relative h-2 w-2 rounded-full" style={{ backgroundColor: priorityColor(p) }} />
              <span className="relative">{p}</span>
            </button>)}
          </div>
          <p className="field-hint">The calendar colour follows the priority.</p>
        </fieldset>

        <fieldset>
          <legend className="mb-2.5 text-[13px] font-semibold text-muted-foreground">Details</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="field-label">Category</span><select value={draft.category} onChange={(e) => set("category", e.target.value)} className="form-select mt-1.5 w-full">{CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/\b\w/g, (x) => x.toUpperCase())}</option>)}</select></label>
            <label><span className="field-label">Reminder</span><select value={draft.lead} onChange={(e) => set("lead", e.target.value)} className="form-select mt-1.5 w-full">{LEADS.map((lead) => <option key={lead.value} value={lead.value}>{lead.label}</option>)}</select></label>
            <label><span className="field-label">Location</span><input maxLength={200} value={draft.location} onChange={(e) => set("location", e.target.value)} placeholder="Room, address, or meeting link" className="field mt-1.5" /></label>
            <label><span className="field-label">Organization or client</span><input maxLength={120} value={draft.organization} onChange={(e) => set("organization", e.target.value)} placeholder="Company or team" className="field mt-1.5" /></label>
            <label className="sm:col-span-2"><span className="field-label">Project</span><input maxLength={120} value={draft.project} onChange={(e) => set("project", e.target.value)} placeholder="Project name" className="field mt-1.5" /></label>
            <label className="sm:col-span-2"><span className="field-label">Notes</span><textarea rows={3} maxLength={2000} value={draft.description} onChange={(e) => set("description", e.target.value)} placeholder="Agenda, preparation, or follow-up notes" className="field mt-1.5 resize-y" /></label>
          </div>
        </fieldset>

        <AnimatePresence initial={false}>{error && <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-[13px] text-destructive">{error}</motion.p>}</AnimatePresence>

      </form>
    </Modal>
  </div>;
}
