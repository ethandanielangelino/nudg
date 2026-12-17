"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  Plus,
  Sparkles,
  ArrowRight,
  Trash2,
  CornerDownLeft,
  MapPin,
  Bell,
  Mail,
  Send,
  Gamepad2,
  MessageCircle,
  Coffee,
} from "lucide-react";
import { endOfWeek, format, isSameDay } from "date-fns";
import { toZoned } from "@/lib/zoned";
import { TimezoneNote } from "@/components/timezone-note";
import { createClient } from "@/lib/supabase/client";
import { CalendarEvent } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useTimeFormat } from "@/components/time-format-provider";
import { formatClock, type TimeFormat } from "@/lib/time-format";
import { priorityColor } from "@/lib/priority-color";
import type { AttendanceStats } from "@/lib/stats";
import { EASE_OUT, Spinner, useHydrated } from "@/components/ui/primitives";
import { TodayRail } from "./today-rail";
import { EventStatusControls } from "@/components/event-status-controls";

function statusLabel(status?: CalendarEvent["status"]) {
  if (status === "attended_late") return "Attended late";
  return (status || "scheduled").replaceAll("_", " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

function reminderLabel(event: CalendarEvent) {
  if (event.reminder_enabled === false) return "No reminder";
  const lead = event.reminder_lead_minutes;
  if (lead == null) return "Reminder: account default";
  if (lead === 0) return "Reminder: at start";
  if (lead >= 1440) return `Reminder: ${lead / 1440} day(s) before`;
  if (lead >= 60) return `Reminder: ${lead / 60} hour(s) before`;
  return `Reminder: ${lead} min before`;
}

function eventTimeLabel(event: CalendarEvent, timeFormat: TimeFormat, zone: string, withDate = false) {
  const startAt = toZoned(event.start_time, zone);
  const start = withDate ? `${format(startAt, "EEE, MMM d · ")}${formatClock(startAt, timeFormat)}` : formatClock(startAt, timeFormat);
  if (event.end_mode === "finish") return `${start} · Ends when finished`;
  if (event.end_mode === "none") return `${start} · One-time item`;
  return `${start} – ${formatClock(toZoned(event.end_time, zone), timeFormat)}`;
}

export default function DashboardPage() {
  const { timeFormat, timezone, zoned, now, ready } = useTimeFormat();
  // Greeting and date depend on the account's clock, so only render them in the browser
  // once the account time zone is known.
  const hydrated = useHydrated() && ready;
  const isToday = (value: string) => isSameDay(zoned(value), now());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState("there");
  const [quickInput, setQuickInput] = useState("");
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickMessage, setQuickMessage] = useState<string | null>(null);
  const [quickNeedsChat, setQuickNeedsChat] = useState(false);
  const [activeChannels, setActiveChannels] = useState<string[]>([]);
  const [stats, setStats] = useState<{ week: AttendanceStats; month: AttendanceStats } | null>(null);
  const supabase = createClient();

  useEffect(() => {
    loadDashboardData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadDashboardData() {
    setLoading(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const [eventResponse, settingsResponse, { data: channels }, statsResponse] = await Promise.all([
        fetch("/api/events", { cache: "no-store" }),
        fetch("/api/settings", { cache: "no-store" }),
        supabase
          .from("reminder_channels")
          .select("channel_type")
          .eq("user_id", user.id)
          .eq("is_active", true),
        fetch("/api/stats", { cache: "no-store" }).catch(() => null),
      ]);
      if (statsResponse?.ok) setStats(await statsResponse.json());

      const settingsResult = await settingsResponse.json();
      const fallbackName = user.user_metadata?.full_name || user.email?.split("@")[0] || "Friend";
      setUserName(
        settingsResponse.ok && typeof settingsResult.preferredName === "string" && settingsResult.preferredName.trim()
          ? settingsResult.preferredName.trim()
          : fallbackName
      );

      const eventResult = await eventResponse.json();
      if (!eventResponse.ok) {
        setEventsError(eventResult.error || "Could not load your events.");
      } else {
        setEvents((eventResult.events ?? []) as CalendarEvent[]);
        setEventsError(null);
      }
      setActiveChannels((channels ?? []).map((channel) => channel.channel_type));
    }
    setLoading(false);
  }

  // Quick NLP add using /api/chat
  async function handleQuickAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!quickInput.trim()) return;

    setQuickLoading(true);
    setQuickMessage(null);
    setQuickNeedsChat(false);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: quickInput }),
        keepalive: true,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not schedule that event.");
      if (["clarify_event", "confirm_event", "confirm_events", "select_event"].includes(data.action?.type)) {
        setQuickInput("");
        setQuickMessage(
          data.action.type === "clarify_event" || data.action.type === "select_event"
            ? "Your assistant needs one more detail. Open chat to continue."
            : "Review and confirm the draft in chat to add it to your calendar."
        );
        setQuickNeedsChat(true);
        return;
      }
      if (!data.action?.event) {
        setQuickMessage(data.message || "I couldn’t find a date and time. Try ‘Lunch tomorrow at 1pm’.");
        return;
      }
      setQuickInput("");
      setQuickMessage(`Added “${data.action.event.title}” to your schedule.`);
      await loadDashboardData();
    } catch (err) {
      setQuickMessage(err instanceof Error ? err.message : "Could not schedule that event.");
    } finally {
      setQuickLoading(false);
    }
  }

  function handleStatusChange(id: string, status: NonNullable<CalendarEvent["status"]>) {
    setEvents((prev) => prev.map((ev) => ev.id === id ? { ...ev, status } : ev));
    // Refresh the on-time numbers quietly; the list already shows the change.
    void fetch("/api/stats", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((next) => { if (next) setStats(next); }).catch(() => undefined);
  }

  async function handleDeleteEvent(id: string) {
    const res = await fetch(`/api/events?id=${id}`, { method: "DELETE" });
    if (res.ok) {
      setEvents((prev) => prev.filter((ev) => ev.id !== id));
    }
  }

  // Filter today's and upcoming events
  const todayEvents = events.filter((ev) => {
    try {
      return ev.status !== "cancelled" && isToday(ev.start_time);
    } catch {
      return false;
    }
  });

  const upcomingEvents = events.filter((ev) => {
    try {
      return ev.status !== "cancelled" && new Date(ev.start_time) > new Date() && zoned(ev.start_time) <= endOfWeek(now()) && !isToday(ev.start_time);
    } catch {
      return false;
    }
  }).slice(0, 5);
  const futureEventCount = events.filter((ev) => ev.status !== "cancelled" && new Date(ev.start_time) > new Date()).length;

  const getGreeting = () => {
    const hour = now().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  };

  const nextEvent = todayEvents
    .filter((ev) => new Date(ev.start_time) > new Date())
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())[0];
  const sortedToday = [...todayEvents].sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());
  const daySummary = loading
    ? "Getting your day ready…"
    : todayEvents.length === 0
      ? "Nothing on the calendar today."
      : `${todayEvents.length} ${todayEvents.length === 1 ? "event" : "events"} today${nextEvent ? `. Next up: ${nextEvent.title} at ${formatClock(zoned(nextEvent.start_time), timeFormat)}.` : ". That's everything for today."}`;

  const tiles = [
    { label: "Today", val: String(todayEvents.length), note: todayEvents.length === 1 ? "event scheduled" : "events scheduled", href: "/calendar" },
    { label: "Coming up", val: String(futureEventCount), note: "events still ahead", href: "/calendar" },
    { label: "Reminder channels", val: String(activeChannels.length), note: activeChannels.length === 1 ? "channel on" : "channels on", href: "/settings" },
    {
      label: "On time, last 7 days",
      val: stats?.week.onTimeRate == null ? "—" : `${Math.round(stats.week.onTimeRate * 100)}%`,
      note: !stats || stats.week.onTime + stats.week.late === 0
        ? "Mark events attended to track"
        : stats.week.onTimeStreak > 1 ? `${stats.week.onTimeStreak} on time in a row` : `${stats.week.onTime + stats.week.late} attended`,
      href: "/calendar",
    },
  ];

  const channelRows = [
    { label: "WhatsApp", type: "whatsapp", icon: MessageCircle },
    { label: "Telegram", type: "telegram", icon: Send },
    { label: "Discord", type: "discord", icon: Gamepad2 },
    { label: "Email", type: "email", icon: Mail },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-5 py-6 md:px-10 md:py-10">
      {/* ── Greeting ── */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: EASE_OUT }}
        className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between"
      >
        <div className="min-w-0">
          <p className="min-h-5 text-sm font-medium text-muted-foreground">{hydrated ? format(now(), "EEEE, MMMM d") : "\u00a0"}</p>
          <h1 className="mt-1.5 text-[34px] font-semibold leading-[1.05] text-foreground sm:text-[44px]">
            {hydrated ? getGreeting() : "Hello"}, {userName}
          </h1>
          <p className="mt-2.5 text-[15px] text-muted-foreground">{daySummary}</p>
          <TimezoneNote className="mt-2" />
        </div>
        <div className="flex items-center gap-2">
          <Link href="/chat" className="btn btn-secondary">
            <Sparkles className="h-4 w-4 text-accent" />
            Ask the assistant
          </Link>
          <Link href="/calendar?new=1" className="btn btn-accent">
            <Plus className="h-4 w-4" />
            New event
          </Link>
        </div>
      </motion.section>

      {/* ── Today rail ── */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.06, ease: EASE_OUT }}
        className="surface px-5 pb-4 pt-5 sm:px-6"
        aria-label="Today at a glance"
      >
        <TodayRail events={sortedToday} timeFormat={timeFormat} loading={loading} />
      </motion.section>

      {/* ── Quick add ── */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.1, ease: EASE_OUT }}
        className="surface p-2 transition-[border-color,box-shadow] duration-200 focus-within:border-accent/60 focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--accent)_12%,transparent)]"
      >
        <form onSubmit={handleQuickAdd} className="flex items-center gap-2">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent">
            {quickLoading ? <Spinner /> : <Sparkles className="h-[18px] w-[18px]" />}
          </div>
          <input
            type="text"
            value={quickInput}
            aria-label="Describe an event to add to your schedule"
            onChange={(e) => setQuickInput(e.target.value)}
            placeholder="Add something in plain words, like “Coffee with Sarah tomorrow at 2pm”"
            className="h-10 min-w-0 flex-1 bg-transparent px-1 text-[14.5px] text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
          />
          <button type="submit" disabled={quickLoading || !quickInput.trim()} className="btn btn-primary">
            {quickLoading ? "Scheduling…" : <>Schedule <CornerDownLeft className="h-3.5 w-3.5 opacity-70" /></>}
          </button>
        </form>
        <AnimatePresence initial={false}>
          {quickMessage && (
            <motion.p
              role="status"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
              className="overflow-hidden"
            >
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 pb-2 pt-2 text-[13px] text-muted-foreground">
                {quickMessage}
                {quickNeedsChat && <Link href="/chat" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">Open the assistant <ArrowRight className="h-3.5 w-3.5" /></Link>}
              </span>
            </motion.p>
          )}
        </AnimatePresence>
      </motion.div>

      {/* ── Numbers ── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((m, index) => (
          <motion.div
            key={m.label}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.14 + index * 0.04, ease: EASE_OUT }}
          >
            <Link href={m.href} className="surface group flex h-full flex-col p-4 hover:-translate-y-0.5 hover:shadow-raised sm:p-5">
              <span className="flex items-center justify-between text-[13px] font-medium text-muted-foreground">
                {m.label}
                <ArrowRight className="h-3.5 w-3.5 -translate-x-1 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
              </span>
              {loading ? <span className="skeleton mt-3 h-8 w-14" /> : <span className="tabular mt-2 font-display text-[32px] font-semibold leading-none tracking-tight text-foreground">{m.val}</span>}
              <span className="mt-2 text-[12.5px] text-muted-foreground">{m.note}</span>
            </Link>
          </motion.div>
        ))}
      </div>

      {/* ── Schedule + side column ── */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="space-y-3 lg:col-span-8" aria-labelledby="today-heading">
          <div className="flex items-baseline justify-between">
            <h2 id="today-heading" className="text-lg font-semibold">Today&apos;s schedule</h2>
            <Link href="/calendar" className="text-[13px] font-medium text-muted-foreground hover:text-foreground">Open calendar</Link>
          </div>

          {loading ? (
            <div className="space-y-2.5">{[0, 1, 2].map((row) => <div key={row} className="skeleton h-[84px]" />)}</div>
          ) : sortedToday.length === 0 ? (
            <div className="surface flex flex-col items-center px-6 py-12 text-center">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-secondary text-muted-foreground"><Coffee className="h-5 w-5" /></div>
              <p className="mt-4 font-display text-base font-semibold">A clear day</p>
              <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">Nothing is scheduled for today. Add an event above, or ask the assistant to plan something.</p>
              <Link href="/calendar?new=1" className="btn btn-secondary btn-sm mt-5"><Plus className="h-3.5 w-3.5" />Add an event</Link>
            </div>
          ) : (
            <ul className="surface divide-y divide-border overflow-hidden">
              <AnimatePresence initial={false}>
                {sortedToday.map((ev) => {
                  const past = new Date(ev.end_mode === "fixed" || !ev.end_mode ? ev.end_time : ev.start_time) < new Date();
                  const started = new Date(ev.start_time) <= new Date();
                  return (
                    <motion.li
                      key={ev.id}
                      layout
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0, height: 0, transition: { duration: 0.22 } }}
                      className="group relative flex gap-4 px-4 py-4 transition-colors hover:bg-secondary/40 sm:px-5"
                    >
                      <div className="tabular w-[68px] shrink-0 pt-0.5 text-[13px] font-semibold text-foreground">
                        {formatClock(zoned(ev.start_time), timeFormat)}
                      </div>
                      <span className="w-[3px] shrink-0 rounded-full" style={{ backgroundColor: priorityColor(ev.priority) }} />
                      <div className={cn("min-w-0 flex-1", past && ev.status === "scheduled" && "opacity-70")}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="truncate font-sans text-[15px] font-semibold tracking-normal text-foreground">{ev.title}</h3>
                            <p className="mt-0.5 text-[13px] text-muted-foreground">{eventTimeLabel(ev, timeFormat, timezone)}</p>
                          </div>
                          {!started && (ev.status ?? "scheduled") === "scheduled" && <span className="chip shrink-0">Upcoming</span>}
                        </div>
                        {ev.description && <p className="mt-1.5 line-clamp-2 text-[13px] text-muted-foreground">{ev.description}</p>}
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          <span className="chip"><span className="capitalize">{ev.priority ?? "normal"}</span> priority</span>
                          <span className="chip capitalize">{ev.category ?? "general"}</span>
                          {ev.organization && <span className="chip">{ev.organization}</span>}
                          {ev.project && <span className="chip">Project: {ev.project}</span>}
                          {ev.location && <span className="chip"><MapPin className="h-3 w-3" />{ev.location}</span>}
                          <span className="chip"><Bell className="h-3 w-3" />{reminderLabel(ev).replace(/^Reminder: /, "")}</span>
                        </div>
                        {(started || (ev.status ?? "scheduled") !== "scheduled") && (
                          <div className="mt-3">
                            <EventStatusControls variant="compact" event={ev} onChange={(status) => handleStatusChange(ev.id, status)} />
                          </div>
                        )}
                      </div>
                      <button
                        onClick={() => handleDeleteEvent(ev.id)}
                        className="btn btn-danger btn-icon h-8 w-8 shrink-0 self-start opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                        title="Delete event"
                        aria-label={`Delete ${ev.title}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          )}
        </section>

        <aside className="space-y-6 lg:col-span-4">
          <section aria-labelledby="upcoming-heading">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="upcoming-heading" className="text-lg font-semibold">Later this week</h2>
              <Link href="/calendar" className="inline-flex items-center gap-1 text-[13px] font-medium text-muted-foreground hover:text-foreground">Calendar <ArrowRight className="h-3.5 w-3.5" /></Link>
            </div>
            <div className="surface overflow-hidden">
              {eventsError ? (
                <div className="px-4 py-6 text-center">
                  <p role="alert" className="text-[13px] text-destructive">{eventsError}</p>
                  <button onClick={() => void loadDashboardData()} className="btn btn-secondary btn-sm mt-3">Try again</button>
                </div>
              ) : loading ? (
                <div className="space-y-3 p-4">{[0, 1].map((row) => <div key={row} className="skeleton h-12" />)}</div>
              ) : upcomingEvents.length === 0 ? (
                <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">Nothing else this week.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {upcomingEvents.map((ev) => {
                    const details = [
                      { field: "status", value: statusLabel(ev.status) },
                      { field: "priority", value: ev.priority ? `${ev.priority} priority` : "normal priority" },
                      { field: "category", value: ev.category || "general" },
                      { field: "organization", value: ev.organization },
                      { field: "project", value: ev.project },
                      { field: "location", value: ev.location },
                      { field: "reminder", value: reminderLabel(ev) },
                    ].filter((detail) => Boolean(detail.value));
                    const start = zoned(ev.start_time);
                    return (
                      <li key={ev.id} className="flex gap-3 px-4 py-3.5">
                        <div className="w-10 shrink-0 text-center">
                          <p className="text-[11px] font-semibold text-accent">{format(start, "EEE")}</p>
                          <p className="tabular font-display text-xl font-semibold leading-tight">{format(start, "d")}</p>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-2 truncate text-[14px] font-semibold text-foreground">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: priorityColor(ev.priority) }} />
                            <span className="truncate">{ev.title}</span>
                          </p>
                          <p className="mt-0.5 text-[12.5px] text-muted-foreground">{eventTimeLabel(ev, timeFormat, timezone)}</p>
                          <details className="group mt-1">
                            <summary className="cursor-pointer list-none text-[12px] font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                              <span className="group-open:hidden">Show details</span><span className="hidden group-open:inline">Hide details</span>
                            </summary>
                            <div className="mt-1.5 flex flex-wrap gap-1">{details.map(({ field, value }) => <span key={field} className="chip">{String(value).charAt(0).toUpperCase() + String(value).slice(1)}</span>)}</div>
                          </details>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {stats && stats.month.total > 0 && (
            <section className="surface space-y-4 p-5" aria-labelledby="followthrough-heading">
              <div className="flex items-baseline justify-between">
                <h2 id="followthrough-heading" className="text-base font-semibold">Follow-through</h2>
                <span className="text-[12px] text-muted-foreground">Last 30 days · {stats.month.total} events</span>
              </div>
              <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-secondary" role="img" aria-label="Breakdown of past events by outcome">
                {([
                  [stats.month.onTime, "bg-emerald-500"],
                  [stats.month.late, "bg-amber-500"],
                  [stats.month.completed, "bg-sky-500"],
                  [stats.month.cancelled, "bg-slate-400"],
                ] as const).map(([count, tone], index) => count > 0 && (
                  <motion.div
                    key={index}
                    className={cn("h-full first:rounded-l-full last:rounded-r-full", tone)}
                    initial={{ width: 0 }}
                    animate={{ width: `${(count / stats.month.total) * 100}%` }}
                    transition={{ duration: 0.8, delay: 0.2 + index * 0.08, ease: EASE_OUT }}
                  />
                ))}
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                {([
                  ["On time", stats.month.onTime, "bg-emerald-500"],
                  ["Late", stats.month.late, "bg-amber-500"],
                  ["Completed", stats.month.completed, "bg-sky-500"],
                  ["Cancelled", stats.month.cancelled, "bg-slate-400"],
                  ["No response", stats.month.noResponse, "bg-border"],
                ] as const).map(([label, count, tone]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <dt className="flex items-center gap-2 text-muted-foreground"><span className={cn("h-2 w-2 rounded-full", tone)} />{label}</dt>
                    <dd className="tabular font-semibold text-foreground">{count}</dd>
                  </div>
                ))}
              </dl>
              {stats.month.noResponse > 0 && <p className="border-t border-border pt-3 text-[12.5px] leading-5 text-muted-foreground">Tap “Attended” in a reminder, or turn on follow-ups in Settings, so nudg can track every event.</p>}
            </section>
          )}

          <section className="surface p-5" aria-labelledby="channels-heading">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="channels-heading" className="text-base font-semibold">Where reminders go</h2>
              <Link href="/settings" className="text-[13px] font-medium text-accent hover:underline">Manage</Link>
            </div>
            <ul className="space-y-1">
              {channelRows.map(({ label, type, icon: Icon }) => {
                const enabled = activeChannels.includes(type);
                return (
                  <li key={type}>
                    <Link href="/settings" className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-secondary/60">
                      <span className={cn("grid h-8 w-8 place-items-center rounded-lg", enabled ? "bg-accent/10 text-accent" : "bg-secondary text-muted-foreground")}><Icon className="h-4 w-4" /></span>
                      <span className="flex-1 text-[13.5px] font-medium">{label}</span>
                      <span className={cn("flex items-center gap-1.5 text-[12px]", enabled ? "font-semibold text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
                        <span className={cn("h-1.5 w-1.5 rounded-full", enabled ? "bg-emerald-500" : "bg-border")} />
                        {enabled ? "On" : "Off"}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
