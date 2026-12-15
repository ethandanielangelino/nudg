"use client";

import { useState, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUp,
  ChevronDown,
  CalendarSearch,
  CalendarPlus,
  Dumbbell,
  RefreshCw,
  Check,
  Repeat,
  Stethoscope,
  Trash2,
} from "lucide-react";
import { format } from "date-fns";
import { createClient } from "@/lib/supabase/client";
import type { CalendarEvent, ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useTimeFormat } from "@/components/time-format-provider";
import { TimePicker } from "@/components/time-picker";
import { formatClock, type TimeFormat } from "@/lib/time-format";
import { fromZoned } from "@/lib/zoned";
import { priorityColor } from "@/lib/priority-color";
import { describeRecurrence, type RecurrenceRule } from "@/lib/recurrence";
import { BrandMark, EASE_OUT, Spinner, TypingDots } from "@/components/ui/primitives";

type ChatEventDraft = { title: string; description?: string; start_time: string; end_time: string; end_mode?: "fixed" | "finish" | "none"; location?: string; priority?: string; category?: string; organization?: string; project?: string; reminder_lead_minutes?: number | null; reminder_enabled?: boolean; color?: string; all_day?: boolean; recurrence?: RecurrenceRule | null };
type ChatInteraction = { type: "clarify_event"; question: string; options: string[] } | { type: "select_event"; question: string; options: { id: string; label: string }[] } | { type: "schedule_summary"; period_label: string; timezone: string; total_count: number; events: CalendarEvent[] } | { type: "confirm_event"; confirmation_id: string; confirmation_status?: string; event: ChatEventDraft } | { type: "confirm_events"; confirmation_id: string; confirmation_status?: string; events: ChatEventDraft[] } | { type: "confirm_event_edit"; confirmation_id: string; confirmation_status?: string; event_id: string; event: ChatEventDraft } | { type: "confirm_event_delete"; confirmation_id: string; confirmation_status?: string; event_id: string; event: { title: string; start_time: string; end_time: string; series_id?: string | null } } | { type: "confirm_event_bulk_delete"; confirmation_id: string; confirmation_status?: string; date: string; events: { id: string; title: string; start_time: string; end_time: string }[] } | { type: "event_created"; confirmation_id?: string; event: Partial<CalendarEvent> & Pick<CalendarEvent, "title">; recurrence?: RecurrenceRule | null; occurrence_count?: number } | { type: "events_created"; confirmation_id?: string; events: Array<Partial<CalendarEvent> & Pick<CalendarEvent, "title">> };

function normalizeAssistantText(value: string) {
  return value
    .replace(/&#x20;|&#32;|&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\\([*_`])/g, "$1")
    .replace(/\\\s*(?=\r?\n|$)/g, "")
    .replace(/[ \t]+\r?\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*]+\*|_[^_]+_)/g);
  return tokens.filter(Boolean).map((token, index) => {
    if ((token.startsWith("**") && token.endsWith("**")) || (token.startsWith("__") && token.endsWith("__"))) {
      return <strong key={index} className="font-semibold text-foreground">{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith("*") && token.endsWith("*")) {
      return <em key={index}>{token.slice(1, -1)}</em>;
    }
    if (token.startsWith("_") && token.endsWith("_")) {
      return <em key={index}>{token.slice(1, -1)}</em>;
    }
    if (token.startsWith("`") && token.endsWith("`")) {
      return <code key={index} className="rounded bg-secondary px-1 py-0.5 font-mono text-[0.9em]">{token.slice(1, -1)}</code>;
    }
    return token;
  });
}

function AssistantMessage({ content }: { content: string }) {
  const lines = normalizeAssistantText(content).split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) { index += 1; continue; }

    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      blocks.push(<h3 key={`h-${index}`} className="mb-2 mt-3 font-sans text-[15px] font-semibold tracking-normal first:mt-0">{renderInline(heading[1])}</h3>);
      index += 1;
      continue;
    }

    const listType = line.match(/^(?:[-*•])\s+(.+)$/) ? "unordered" : line.match(/^\d+[.)]\s+(.+)$/) ? "ordered" : null;
    if (listType) {
      const items: string[] = [];
      const matcher = listType === "unordered" ? /^(?:[-*•])\s+(.+)$/ : /^\d+[.)]\s+(.+)$/;
      while (index < lines.length) {
        const item = lines[index].trim().match(matcher);
        if (!item) break;
        items.push(item[1]);
        index += 1;
      }
      const List = listType === "unordered" ? "ul" : "ol";
      blocks.push(
        <List key={`list-${index}`} className={`${listType === "unordered" ? "list-disc" : "list-decimal"} my-2 space-y-1.5 pl-5 marker:text-accent`}>
          {items.map((item, itemIndex) => <li key={itemIndex} className="pl-1">{renderInline(item)}</li>)}
        </List>
      );
      continue;
    }

    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !/^#{1,3}\s+/.test(lines[index].trim()) && !/^(?:[-*•])\s+/.test(lines[index].trim()) && !/^\d+[.)]\s+/.test(lines[index].trim())) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(<p key={`p-${index}`} className="my-1.5 first:mt-0 last:mb-0">{renderInline(paragraph.join(" "))}</p>);
  }

  return <div className="space-y-1">{blocks}</div>;
}

function ScheduleSummaryCard({ periodLabel, timezone, events, totalCount, timeFormat }: { periodLabel: string; timezone: string; events: CalendarEvent[]; totalCount: number; timeFormat: TimeFormat }) {
  const timeFormatter = new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: timeFormat === "24h" ? "2-digit" : "numeric", minute: "2-digit", hourCycle: timeFormat === "24h" ? "h23" : "h12" });
  const dateFormatter = new Intl.DateTimeFormat(undefined, { timeZone: timezone, weekday: "short", month: "short", day: "numeric" });
  function timeLabel(event: CalendarEvent) {
    if (event.all_day) return "All day";
    const start = timeFormatter.format(new Date(event.start_time));
    if (event.end_mode === "finish") return `${start} · Ends when finished`;
    if (event.end_mode === "none") return `${start} · One-time item`;
    const end = new Date(event.end_time);
    return Number.isFinite(end.getTime()) && end.getTime() > new Date(event.start_time).getTime()
      ? `${start} – ${timeFormatter.format(end)}`
      : start;
  }

  return <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card">
    <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-[12.5px]">
      <span className="font-semibold text-foreground">{periodLabel}</span>
      <span className="text-muted-foreground">{totalCount} {totalCount === 1 ? "event" : "events"}{totalCount > events.length ? `, showing ${events.length}` : ""}</span>
    </div>
    <ul className="divide-y divide-border">
    {[...events].sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()).map((event) => {
      const details = [
        event.location && ["Location", event.location],
        event.organization && ["Organization", event.organization],
        event.project && ["Project", event.project],
        event.category && event.category !== "general" && ["Category", event.category],
      ].filter((item): item is [string, string] => Boolean(item));
      const reminder = event.reminder_enabled === false ? "No reminder"
        : event.reminder_lead_minutes == null ? "Account default"
          : event.reminder_lead_minutes === 0 ? "At event time"
            : `${event.reminder_lead_minutes} min before`;
      return <li key={event.id} className="flex gap-3 px-4 py-3">
        <span className="mt-1 w-[3px] shrink-0 self-stretch rounded-full" style={{ backgroundColor: priorityColor(event.priority) }} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h4 className="font-sans text-[14px] font-semibold leading-5 tracking-normal text-foreground">{event.title}</h4>
            <span className="chip shrink-0 capitalize">{event.priority || "normal"}</span>
          </div>
          <p className="tabular mt-0.5 text-[13px] text-muted-foreground">{dateFormatter.format(new Date(event.start_time))} · {timeLabel(event)}</p>
          {event.description && <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-5 text-muted-foreground">{event.description}</p>}
          {details.length > 0 && <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">{details.map(([label, value]) => <div key={label} className="flex min-w-0 gap-2 text-[12.5px]"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="truncate font-medium capitalize text-foreground">{value}</dd></div>)}</dl>}
          <p className="mt-1.5 text-[12.5px] text-muted-foreground">Reminder: <span className="font-medium text-foreground">{reminder}</span></p>
        </div>
      </li>;
    })}
    </ul>
  </div>;
}

const SUGGESTED_PROMPTS = [
  { text: "What is on my schedule today?", icon: CalendarSearch },
  { text: "Schedule gym tomorrow at 7:00 AM", icon: Dumbbell },
  { text: "Dentist appointment next Monday at 2:30 PM", icon: Stethoscope },
  { text: "Do I have any meetings next Friday?", icon: CalendarPlus },
];

function EventDateTimeField({ value, onChange, timeFormat, label }: { value: string; onChange: (value: string) => void; timeFormat: TimeFormat; label: string }) {
  // The date and time are shown and typed in the account time zone, not the device's.
  const { timezone, zoned } = useTimeFormat();
  const shown = zoned(value);
  const valid = Number.isFinite(shown.getTime());
  const date = valid ? format(shown, "yyyy-MM-dd") : "";
  const clock = valid ? format(shown, "HH:mm") : "09:00";
  const apply = (nextDate: string, nextClock: string) => {
    if (!nextDate) return;
    const parsed = fromZoned(nextDate, nextClock, timezone);
    if (Number.isFinite(parsed.getTime())) onChange(parsed.toISOString());
  };
  return <div className="mt-1.5 grid grid-cols-2 gap-2"><input type="date" aria-label={`${label} date`} value={date} onChange={(e) => apply(e.target.value, clock)} className="field py-2" /><TimePicker value={clock} onChange={(nextClock) => apply(date, nextClock)} timeFormat={timeFormat} label={`${label} time`} /></div>;
}

const cardLabel = "block text-[12.5px] font-semibold text-foreground";

function EventConfirmationCard({ event, disabled, saving = false, onConfirm, timeFormat, buttonLabel = "Add to calendar", hideButton = false, onChange }: { event: ChatEventDraft; disabled: boolean; saving?: boolean; onConfirm: (event: ChatEventDraft) => void; timeFormat: TimeFormat; buttonLabel?: string; hideButton?: boolean; onChange?: (event: ChatEventDraft) => void }) {
  const [draft, setDraft] = useState<ChatEventDraft>(() => ({ priority: "normal", category: "general", reminder_lead_minutes: null, ...event }));
  const field = (key: keyof ChatEventDraft, value: string | number | boolean | RecurrenceRule | null) => setDraft((current) => {
    const updated = { ...current, [key]: value };
    onChange?.(updated);
    return updated;
  });
  const inputClass = "field mt-1.5 py-2";
  return <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card shadow-soft">
    <div className="flex items-center gap-2 border-b border-border bg-accent/[0.06] px-4 py-2.5 text-[12.5px] font-semibold text-foreground">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: priorityColor(draft.priority) }} />
      Draft event · review before saving
    </div>
    <div className="space-y-3.5 p-4">
      <label className={cardLabel}>Title<input value={draft.title} onChange={(e) => field("title", e.target.value)} className={cn(inputClass, "text-[14px] font-medium")} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={cardLabel}>Starts<EventDateTimeField value={draft.start_time} onChange={(value) => field("start_time", value)} timeFormat={timeFormat} label="Starts" /></label>
        <label className={cardLabel}>How it ends<select value={draft.end_mode ?? "fixed"} onChange={(e) => field("end_mode", e.target.value as "fixed" | "finish" | "none")} className="form-select mt-1.5 w-full"><option value="fixed">At a set time</option><option value="finish">When it&apos;s finished</option><option value="none">No duration (one-time item)</option></select></label>
        {(draft.end_mode ?? "fixed") === "fixed" ? <label className={cn(cardLabel, "sm:col-span-2")}>Ends<EventDateTimeField value={draft.end_time} onChange={(value) => field("end_time", value)} timeFormat={timeFormat} label="Ends" /></label> : <p className="text-[12.5px] text-muted-foreground sm:col-span-2">{draft.end_mode === "finish" ? "No end time. Mark it complete when you finish." : "A single moment with no length."}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={cardLabel}>Priority<select value={draft.priority ?? "normal"} onChange={(e) => field("priority", e.target.value)} className="form-select mt-1.5 w-full capitalize">{["low", "normal", "high", "urgent"].map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label>
        <label className={cardLabel}>Category<select value={draft.category ?? "general"} onChange={(e) => field("category", e.target.value)} className="form-select mt-1.5 w-full">{["general", "meeting", "focus time", "client", "deadline", "personal"].map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label>
      </div>
      <details className="group rounded-xl border border-border">
        <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-[13px] font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
          Location, reminder and more
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
        </summary>
        <div className="grid gap-3 border-t border-border p-3 sm:grid-cols-2">
          {(["organization", "project", "location"] as const).map((key) => <label key={key} className={cardLabel}>{key === "organization" ? "Organization or client" : key[0].toUpperCase() + key.slice(1)}<input value={draft[key] ?? ""} onChange={(e) => field(key, e.target.value)} className={inputClass} /></label>)}
          <label className={cardLabel}>Reminder<select value={draft.reminder_enabled === false ? "none" : draft.reminder_lead_minutes == null ? "default" : String(draft.reminder_lead_minutes)} onChange={(e) => { const value = e.target.value; field("reminder_enabled", value !== "none"); if (value !== "none") field("reminder_lead_minutes", value === "default" ? null : Number(value)); }} className="form-select mt-1.5 w-full"><option value="default">Account default</option><option value="none">No reminder</option><option value="0">At start</option><option value="5">5 minutes before</option><option value="15">15 minutes before</option><option value="30">30 minutes before</option><option value="60">1 hour before</option><option value="120">2 hours before</option><option value="1440">1 day before</option><option value="10080">1 week before</option></select></label>
          <label className={cn(cardLabel, "sm:col-span-2")}>Notes<textarea rows={2} value={draft.description ?? ""} onChange={(e) => field("description", e.target.value)} className={inputClass} /></label>
        </div>
      </details>
      {draft.recurrence && <div className="flex items-center justify-between gap-2 rounded-xl bg-secondary/70 px-3 py-2.5 text-[13px]"><span className="flex items-center gap-2 font-medium"><Repeat className="h-4 w-4 text-accent" />{describeRecurrence(draft.recurrence)}</span><button type="button" onClick={() => field("recurrence", null)} className="btn btn-ghost btn-sm h-7">Don&apos;t repeat</button></div>}
      {!hideButton && <div className="flex items-center justify-between gap-3 pt-1">
        <p className="text-[12px] text-muted-foreground">Nothing is saved until you confirm.</p>
        <button disabled={disabled || !draft.title.trim()} onClick={() => onConfirm(draft)} className="btn btn-primary btn-sm">{saving ? <><Spinner />Saving…</> : <><Check className="h-4 w-4" />{buttonLabel}</>}</button>
      </div>}
    </div>
  </div>;
}

function MultipleEventConfirmationCard({ events, disabled, saving = false, onConfirm, timeFormat }: { events: ChatEventDraft[]; disabled: boolean; saving?: boolean; onConfirm: (events: ChatEventDraft[]) => void; timeFormat: TimeFormat }) {
  const [drafts, setDrafts] = useState<ChatEventDraft[]>(events);
  return <div className="mt-3 space-y-3">
    {drafts.map((event, index) => (
      <EventConfirmationCard
        key={`${event.start_time}-${index}`}
        event={event}
        disabled={disabled}
        hideButton
        timeFormat={timeFormat}
        onConfirm={() => undefined}
        onChange={(updated) => setDrafts((current) => current.map((item, itemIndex) => itemIndex === index ? updated : item))}
      />
    ))}
    <button disabled={disabled || drafts.some((event) => !event.title.trim())} onClick={() => onConfirm(drafts)} className="btn btn-primary btn-sm">{saving ? <><Spinner />Saving…</> : <><Check className="h-4 w-4" />Add all {drafts.length} events</>}</button>
  </div>;
}

function ScheduledEventCard({ event, timeFormat, recurrence, occurrenceCount }: { event: Partial<CalendarEvent> & Pick<CalendarEvent, "title">; timeFormat: TimeFormat; recurrence?: RecurrenceRule | null; occurrenceCount?: number }) {
  const { zoned } = useTimeFormat();
  const start = event.start_time ? zoned(event.start_time) : null;
  const end = event.end_time ? zoned(event.end_time) : null;
  const validStart = start && Number.isFinite(start.getTime());
  const timeLabel = event.all_day ? "All day"
    : validStart ? `${format(start!, "EEEE, MMMM d · ")}${formatClock(start!, timeFormat)}${event.end_mode === "finish" ? " · Ends when finished" : event.end_mode === "none" ? " · One-time item" : end && Number.isFinite(end.getTime()) && end > start! ? ` – ${formatClock(end, timeFormat)}` : ""}`
      : null;
  const details = [
    event.priority && ["Priority", event.priority],
    event.category && event.category !== "general" && ["Category", event.category],
    event.organization && ["Organization", event.organization],
    event.project && ["Project", event.project],
    event.location && ["Location", event.location],
    ["Reminder", event.reminder_enabled === false ? "Off" : event.reminder_lead_minutes == null ? "Account default" : event.reminder_lead_minutes === 0 ? "At event time" : `${event.reminder_lead_minutes} min before`],
    recurrence && ["Repeats", `${describeRecurrence(recurrence)}${occurrenceCount ? ` · ${occurrenceCount} upcoming` : ""}`],
  ].filter((item): item is [string, string] => Boolean(item));

  return <motion.article initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3, ease: EASE_OUT }} className="mt-3 overflow-hidden rounded-2xl border border-emerald-500/30 bg-card">
    <div className="flex items-center gap-2 bg-emerald-500/[0.08] px-4 py-2.5 text-[12.5px] font-semibold text-emerald-700 dark:text-emerald-400">
      <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 18, delay: 0.1 }} className="grid h-5 w-5 place-items-center rounded-full bg-emerald-500 text-white"><Check className="h-3 w-3" strokeWidth={3} /></motion.span>
      Added to your calendar
    </div>
    <div className="px-4 py-3.5"><h3 className="font-sans text-[15px] font-semibold leading-5 tracking-normal">{event.title}</h3>
      {timeLabel && <p className="mt-1 text-[13px] text-muted-foreground">{timeLabel}</p>}
      {event.description && <p className="mt-2 whitespace-pre-wrap text-[13px] leading-5 text-muted-foreground">{event.description}</p>}
      {details.length > 0 && <dl className="mt-3 grid gap-x-4 gap-y-1 border-t border-border pt-2.5 sm:grid-cols-2">{details.map(([label, value]) => <div key={label} className="flex min-w-0 gap-2 text-[12.5px]"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="truncate font-medium capitalize text-foreground">{value}</dd></div>)}</dl>}
    </div>
  </motion.article>;
}

export default function ChatPage() {
  const { timeFormat, zoned } = useTimeFormat();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const supabase = createClient();

  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    loadChatHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Grow the message box with its content, up to a limit.
  useEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 180)}px`;
  }, [input]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  useEffect(() => {
    const hasProcessingRequest = messages.some((message) => message.role === "user" && message.metadata?.status === "processing");
    if (!hasProcessingRequest) return;
    const timer = window.setInterval(() => { void loadChatHistory(false); }, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  async function loadChatHistory(showLoading = true) {
    if (showLoading) setInitialLoading(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const { data } = await supabase
        .from("chat_messages")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(100);

      setMessages(data ? [...data].reverse() : []);
    }
    if (showLoading) setInitialLoading(false);
  }

  async function handleSendMessage(textToSend?: string) {
    const text = textToSend || input;
    if (!text.trim() || loading) return;

    const tempUserMsg: ChatMessage = {
      id: "temp-" + Date.now(),
      user_id: "me",
      role: "user",
      content: text,
      metadata: null,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, tempUserMsg]);
    if (!textToSend) setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
        keepalive: true,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not process your request.");

      const assistantMsg: ChatMessage = {
        id: "ai-" + Date.now(),
        user_id: "nudg-ai",
        role: "assistant",
        content: data.message || "I've handled that for you!",
        metadata: data.action || null,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      console.error(err);
      const errMsg: ChatMessage = {
        id: "err-" + Date.now(),
        user_id: "nudg-ai",
        role: "assistant",
        content: "Sorry, I had trouble processing that request. Please try again!",
        metadata: null,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setLoading(false);
    }
  }

  async function confirmEvent(messageId: string, confirmationId: string, event: ChatEventDraft) {
    if (confirmingId) return;
    setConfirmingId(messageId);
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmEvent: event, confirmationId }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not add event.");
      setMessages((previous) => previous.map((message) => message.id === messageId ? { ...message, content: data.message, metadata: data.action } : message));
    } catch (error) {
      const assistantMsg: ChatMessage = { id: `err-${Date.now()}`, user_id: "nudg-ai", role: "assistant", content: error instanceof Error ? error.message : "Could not add event.", metadata: null, created_at: new Date().toISOString() };
      setMessages((previous) => [...previous, assistantMsg]);
    } finally { setConfirmingId(null); }
  }

  async function confirmEvents(messageId: string, confirmationId: string, events: ChatEventDraft[]) {
    if (confirmingId) return;
    setConfirmingId(messageId);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmEvents: events, confirmationId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not add events.");
      setMessages((previous) => previous.map((message) =>
        message.id === messageId
          ? { ...message, content: data.message, metadata: data.action }
          : message
      ));
    } catch (error) {
      setMessages((previous) => [...previous, {
        id: `err-${Date.now()}`,
        user_id: "nudg-ai",
        role: "assistant",
        content: error instanceof Error ? error.message : "Could not add events.",
        metadata: null,
        created_at: new Date().toISOString(),
      }]);
    } finally {
      setConfirmingId(null);
    }
  }

  async function confirmEventEdit(messageId: string, confirmationId: string, event: ChatEventDraft) {
    if (confirmingId) return;
    setConfirmingId(messageId);
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmEventEdit: event, confirmationId }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update event.");
      setMessages((previous) => previous.map((message) => message.id === messageId ? { ...message, metadata: { ...(message.metadata || {}), confirmation_status: "confirmed" } } : message));
      setMessages((previous) => [...previous, { id: `ai-${Date.now()}`, user_id: "nudg-ai", role: "assistant", content: data.message, metadata: data.action || null, created_at: new Date().toISOString() }]);
    } catch (error) {
      setMessages((previous) => [...previous, { id: `err-${Date.now()}`, user_id: "nudg-ai", role: "assistant", content: error instanceof Error ? error.message : "Could not update event.", metadata: null, created_at: new Date().toISOString() }]);
    } finally { setConfirmingId(null); }
  }

  async function confirmEventDelete(messageId: string, confirmationId: string, deleteSeries = false) {
    if (confirmingId) return;
    setConfirmingId(messageId);
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmEventDelete: true, confirmationId, deleteSeries }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not delete event.");
      setMessages((previous) => previous.map((message) => message.id === messageId ? { ...message, metadata: { ...(message.metadata || {}), confirmation_status: "confirmed" } } : message));
      setMessages((previous) => [...previous, { id: `ai-${Date.now()}`, user_id: "nudg-ai", role: "assistant", content: data.message, metadata: data.action || null, created_at: new Date().toISOString() }]);
    } catch (error) {
      setMessages((previous) => [...previous, { id: `err-${Date.now()}`, user_id: "nudg-ai", role: "assistant", content: error instanceof Error ? error.message : "Could not delete event.", metadata: null, created_at: new Date().toISOString() }]);
    } finally { setConfirmingId(null); }
  }

  async function confirmBulkDelete(messageId: string, confirmationId: string) {
    if (confirmingId) return;
    setConfirmingId(messageId);
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmEventBulkDelete: true, confirmationId }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not delete the events.");
      setMessages((previous) => previous.map((message) => message.id === messageId ? { ...message, metadata: { ...(message.metadata || {}), confirmation_status: "confirmed" } } : message));
      setMessages((previous) => [...previous, { id: `ai-${Date.now()}`, user_id: "nudg-ai", role: "assistant", content: data.message, metadata: data.action || null, created_at: new Date().toISOString() }]);
    } catch (error) {
      setMessages((previous) => [...previous, { id: `err-${Date.now()}`, user_id: "nudg-ai", role: "assistant", content: error instanceof Error ? error.message : "Could not delete the events.", metadata: null, created_at: new Date().toISOString() }]);
    } finally { setConfirmingId(null); }
  }

  const busy = (status?: string) => confirmingId !== null || loading || status !== "pending";

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col bg-background text-foreground md:h-screen">
      {/* ── Header ── */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card/60 px-4 backdrop-blur sm:h-16 md:px-8">
        <div className="flex items-center gap-3">
          <BrandMark className="h-9 w-9 text-[17px]" />
          <div>
            <h1 className="flex items-center gap-2 font-sans text-[15px] font-semibold tracking-normal text-foreground">
              Assistant
              <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Online</span>
            </h1>
            <p className="hidden text-[12.5px] text-muted-foreground sm:block">Plan in plain words. It remembers what you tell it.</p>
          </div>
        </div>
        <button onClick={() => void loadChatHistory()} className="btn btn-ghost btn-icon" title="Reload conversation" aria-label="Reload conversation">
          <RefreshCw className={cn("h-4 w-4", initialLoading && "animate-spin")} />
        </button>
      </header>

      {/* ── Thread ── */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 md:px-8 md:py-8" aria-live="polite">
        {initialLoading ? (
          <div className="space-y-4 pt-4">
            <div className="skeleton ml-auto h-11 w-2/5 rounded-2xl" />
            <div className="skeleton h-20 w-3/5 rounded-2xl" />
            <div className="skeleton ml-auto h-11 w-1/3 rounded-2xl" />
          </div>
        ) : messages.length === 0 ? (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE_OUT }} className="mx-auto flex max-w-lg flex-col items-center pt-[8vh] text-center">
            <BrandMark pulse className="h-14 w-14 rounded-2xl text-[28px] shadow-raised" />
            <h2 className="mt-5 text-2xl font-semibold">What&apos;s coming up?</h2>
            <p className="mt-2 text-[14px] leading-6 text-muted-foreground">
              Tell me about a plan the way you&apos;d text a friend, or ask what&apos;s on your calendar. I&apos;ll draft the event so you can check it before it&apos;s saved.
            </p>
            <div className="mt-7 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
              {SUGGESTED_PROMPTS.map(({ text, icon: Icon }, index) => (
                <motion.button
                  key={text}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.15 + index * 0.05, duration: 0.35, ease: EASE_OUT }}
                  onClick={() => handleSendMessage(text)}
                  className="group flex items-start gap-3 rounded-2xl border border-border bg-card p-3.5 text-left text-[13.5px] text-foreground shadow-soft hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-raised"
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground transition-colors group-hover:bg-accent/10 group-hover:text-accent"><Icon className="h-4 w-4" /></span>
                  <span className="pt-1.5 leading-snug">{text}</span>
                </motion.button>
              ))}
            </div>
          </motion.div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === "user";
            const interaction = (!isUser && msg.metadata ? msg.metadata as unknown as ChatInteraction : null);
            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 10, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: "spring", stiffness: 380, damping: 32 }}
                className={cn("flex gap-3", isUser ? "justify-end" : "justify-start")}
              >
                {!isUser && (
                  <BrandMark className="mt-0.5" />
                )}
                <div className={cn("min-w-0", isUser ? "max-w-[85%] md:max-w-[75%]" : "flex-1")}>
                  <div
                    className={cn(
                      "text-[14.5px] leading-relaxed",
                      isUser
                        ? "rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-primary-foreground"
                        : "pt-1 text-foreground"
                    )}
                  >
                    {isUser ? <p className="whitespace-pre-wrap">{msg.content}</p> : <AssistantMessage content={msg.content} />}
                  </div>
                  {isUser && msg.metadata?.status === "processing" && <p className="mt-1.5 flex items-center justify-end gap-1.5 text-[12px] text-muted-foreground"><Spinner className="h-3 w-3" />Still working on this…</p>}
                  {interaction?.type === "schedule_summary" && (() => {
                    const summary = interaction;
                    return summary.events.length ? <ScheduleSummaryCard periodLabel={summary.period_label} timezone={summary.timezone} events={summary.events} totalCount={summary.total_count} timeFormat={timeFormat} /> : null;
                  })()}
                  {interaction?.type === "event_created" && <ScheduledEventCard event={interaction.event} recurrence={interaction.recurrence} occurrenceCount={interaction.occurrence_count} timeFormat={timeFormat} />}
                  {interaction?.type === "events_created" && <div className="mt-3 space-y-2">{interaction.events.map((event) => <ScheduledEventCard key={event.id || event.title} event={event} timeFormat={timeFormat} />)}</div>}
                  {interaction?.type === "clarify_event" && (
                    <div className="mt-3">
                      <p className="mb-2 text-[13px] font-medium text-muted-foreground">{interaction.question}</p>
                      <div className="flex flex-wrap gap-2">{interaction.options.map((option) => <button key={option} disabled={loading} onClick={() => { if (option.toLowerCase().includes("another")) { setInput("Use this time: "); inputRef.current?.focus(); } else void handleSendMessage(option); }} className="btn btn-secondary btn-sm h-auto min-h-[34px] whitespace-normal py-1.5 text-left hover:border-accent hover:text-accent">{option}</button>)}</div>
                    </div>
                  )}
                  {interaction?.type === "select_event" && (
                    <div className="mt-3">
                      <p className="mb-2 text-[13px] font-medium text-muted-foreground">{interaction.question}</p>
                      <div className="flex flex-wrap gap-2">{interaction.options.map((option) => <button key={option.id} disabled={loading} onClick={() => void handleSendMessage(`I mean “${option.label}” (event ID: ${option.id}). Please continue with my request.`)} className="btn btn-secondary btn-sm h-auto min-h-[34px] whitespace-normal py-1.5 text-left hover:border-accent hover:text-accent">{option.label}</button>)}</div>
                    </div>
                  )}
                  {interaction?.type === "confirm_event" && <EventConfirmationCard event={interaction.event} disabled={busy(interaction.confirmation_status)} saving={confirmingId === msg.id} timeFormat={timeFormat} onConfirm={(event) => void confirmEvent(msg.id, interaction.confirmation_id, event)} />}
                  {interaction?.type === "confirm_events" && <MultipleEventConfirmationCard events={interaction.events} disabled={busy(interaction.confirmation_status)} saving={confirmingId === msg.id} timeFormat={timeFormat} onConfirm={(events) => void confirmEvents(msg.id, interaction.confirmation_id, events)} />}
                  {interaction?.type === "confirm_event_edit" && <EventConfirmationCard event={interaction.event} disabled={busy(interaction.confirmation_status)} saving={confirmingId === msg.id} timeFormat={timeFormat} buttonLabel={interaction.confirmation_status === "pending" ? "Save changes" : "Changes saved"} onConfirm={(event) => void confirmEventEdit(msg.id, interaction.confirmation_id, event)} />}
                  {interaction?.type === "confirm_event_delete" && (() => {
                    const date = zoned(interaction.event.start_time);
                    const pending = interaction.confirmation_status === "pending";
                    return <div className="mt-3 overflow-hidden rounded-2xl border border-destructive/25 bg-card">
                      <div className="flex items-start gap-3 p-4">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-destructive/10 text-destructive"><Trash2 className="h-4 w-4" /></span>
                        <div className="min-w-0">
                          <p className="text-[14px] font-semibold">{interaction.event.title}</p>
                          <p className="mt-0.5 text-[13px] text-muted-foreground">{Number.isFinite(date.getTime()) ? `${format(date, "EEEE, MMMM d · ")}${formatClock(date, timeFormat)}` : "Calendar event"}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 border-t border-border bg-background/50 px-4 py-3">
                        <button disabled={confirmingId !== null || loading || !pending} onClick={() => void confirmEventDelete(msg.id, interaction.confirmation_id)} className="btn btn-danger-solid btn-sm">{confirmingId === msg.id ? <><Spinner />Deleting…</> : pending ? (interaction.event.series_id ? "Delete this one" : "Delete event") : <><Check className="h-4 w-4" />Deleted</>}</button>
                        {interaction.event.series_id && pending && <button disabled={confirmingId !== null || loading} onClick={() => void confirmEventDelete(msg.id, interaction.confirmation_id, true)} className="btn btn-danger btn-sm border border-destructive/30">Delete this &amp; all following</button>}
                      </div>
                    </div>;
                  })()}
                  {interaction?.type === "confirm_event_bulk_delete" && (() => {
                    const pending = interaction.confirmation_status === "pending";
                    return <div className="mt-3 overflow-hidden rounded-2xl border border-destructive/25 bg-card">
                      <div className="p-4">
                        <p className="text-[14px] font-semibold">Events on {interaction.date}</p>
                        <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto text-[13px] text-muted-foreground">{interaction.events.map((event) => <li key={event.id} className="flex justify-between gap-3"><span className="truncate">{event.title}</span><span className="tabular shrink-0">{formatClock(zoned(event.start_time), timeFormat)}</span></li>)}</ul>
                      </div>
                      <div className="border-t border-border bg-background/50 px-4 py-3">
                        <button disabled={confirmingId !== null || loading || !pending} onClick={() => void confirmBulkDelete(msg.id, interaction.confirmation_id)} className="btn btn-danger-solid btn-sm">{confirmingId === msg.id ? <><Spinner />Deleting…</> : pending ? `Delete ${interaction.events.length} event${interaction.events.length === 1 ? "" : "s"}` : <><Check className="h-4 w-4" />Deleted</>}</button>
                      </div>
                    </div>;
                  })()}
                  <p className={cn("tabular mt-1.5 text-[11.5px] text-muted-foreground", isUser && "text-right")}>
                    {formatClock(zoned(msg.created_at), timeFormat)}
                  </p>
                </div>
              </motion.div>
            );
          })
        )}

        <AnimatePresence>
          {loading && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-3"
            >
              <BrandMark />
              <div className="flex items-center gap-2.5 rounded-2xl bg-secondary px-4 py-3 text-muted-foreground">
                <TypingDots />
                <span className="sr-only">The assistant is thinking</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div ref={messagesEndRef} />
        </div>
      </div>

      {/* ── Composer ── */}
      <div className="shrink-0 bg-gradient-to-t from-background via-background to-background/0 px-4 pb-4 pt-2 md:px-8 md:pb-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage();
          }}
          className="mx-auto flex max-w-3xl items-end gap-2 rounded-[20px] border border-border bg-card p-2 pl-4 shadow-raised transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--accent)_12%,transparent)]"
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            aria-label="Message the assistant"
            placeholder="Try “Doctor next Friday at 3pm” or “What's on tomorrow?”"
            className="max-h-[180px] min-h-[40px] flex-1 resize-none bg-transparent py-2.5 text-[14.5px] leading-5 text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
          />
          <motion.button
            type="submit"
            disabled={!input.trim() || loading}
            whileTap={{ scale: 0.9 }}
            aria-label="Send message"
            className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors disabled:cursor-not-allowed", input.trim() && !loading ? "bg-accent text-accent-foreground" : "bg-secondary text-muted-foreground")}
          >
            {loading ? <Spinner /> : <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.4} />}
          </motion.button>
        </form>
        <p className="mx-auto mt-2 hidden max-w-3xl px-2 text-[11.5px] text-muted-foreground sm:block"><span className="kbd">Enter</span> to send, <span className="kbd">Shift</span> + <span className="kbd">Enter</span> for a new line. Drafts are saved only when you confirm them.</p>
      </div>
    </div>
  );
}
