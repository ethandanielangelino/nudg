/**
 * What every outgoing message says and how it looks on each channel.
 * Pure functions only: notifications.ts does the sending.
 */
import type { TimeFormat } from "@/lib/time-format";
import { primaryOutcome } from "@/lib/event-kind";

export const BRAND = "nudg.";
const ACCENT = "#e65332";
const INK = "#171714";
const MUTED = "#6b6a64";
const LINE = "#e7e5de";
const PAPER = "#f4f3ef";

export interface ReminderInput {
  title: string;
  description?: string;
  startTime: string;
  endTime?: string;
  endMode?: string | null;
  allDay?: boolean | null;
  timezone?: string;
  timeFormat?: TimeFormat;
  priority?: string;
  category?: string;
  organization?: string;
  project?: string;
  location?: string;
  manageUrl?: string;
  followUpNote?: string;
  isFollowUp?: boolean;
  /** A "Send test" message from Settings, not a real event. */
  isTest?: boolean;
  /** Which channel the test was sent to, for its wording. */
  channelLabel?: string;
}

export interface ReminderContent {
  /** The one-line reason for the message, like "Starts in 15 minutes". */
  headline: string;
  title: string;
  /** "Today · 3:00 PM – 4:00 PM" in the account time zone. */
  when?: string;
  location?: string;
  description?: string;
  /** Short facts worth knowing: "High priority", "Client", "Acme / Website". */
  meta: string[];
  note?: string;
  manageUrl?: string;
  /** Link buttons for channels without callback buttons (email, Discord). */
  actions: Array<{ label: string; url: string; primary?: boolean }>;
  /** Subject line / notification preview. */
  subject: string;
  isTest: boolean;
}

// ── Time wording ──────────────────────────────────────────────────────────

function dayKey(value: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

function clock(value: Date, timezone: string, timeFormat: TimeFormat) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hour: timeFormat === "24h" ? "2-digit" : "numeric", minute: "2-digit",
    hourCycle: timeFormat === "24h" ? "h23" : "h12",
  }).format(value);
}

/** "Today", "Tomorrow", or "Tue, Dec 15" in the account zone. */
export function dayLabel(value: Date, timezone: string, now: Date) {
  const key = dayKey(value, timezone);
  if (key === dayKey(now, timezone)) return "Today";
  if (key === dayKey(new Date(now.getTime() + 86_400_000), timezone)) return "Tomorrow";
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(value);
}

function plural(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function span(minutes: number) {
  if (minutes < 60) return plural(minutes, "minute");
  if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${plural(hours, "hour")} ${rest} min` : plural(hours, "hour");
  }
  return plural(Math.round(minutes / (24 * 60)), "day");
}

/** "Starts in 15 minutes", "Starting now", "Started 10 minutes ago". */
export function startsLabel(startTime: string, now: Date) {
  const minutes = Math.round((Date.parse(startTime) - now.getTime()) / 60_000);
  if (Math.abs(minutes) <= 1) return "Starting now";
  return minutes > 0 ? `Starts in ${span(minutes)}` : `Started ${span(-minutes)} ago`;
}

export function whenLabel(input: Pick<ReminderInput, "startTime" | "endTime" | "endMode" | "allDay" | "timezone" | "timeFormat">, now: Date) {
  const timezone = input.timezone || "UTC";
  const timeFormat = input.timeFormat ?? "12h";
  const start = new Date(input.startTime);
  if (!Number.isFinite(start.getTime())) return undefined;
  const day = dayLabel(start, timezone, now);
  if (input.allDay) return `${day} · All day`;
  const end = input.endTime ? new Date(input.endTime) : null;
  const fixed = (input.endMode ?? "fixed") === "fixed";
  if (fixed && end && end.getTime() > start.getTime()) {
    const sameDay = dayKey(end, timezone) === dayKey(start, timezone);
    return `${day} · ${clock(start, timezone, timeFormat)} – ${sameDay ? "" : `${dayLabel(end, timezone, now)}, `}${clock(end, timezone, timeFormat)}`;
  }
  return `${day} · ${clock(start, timezone, timeFormat)}`;
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function actionUrl(manageUrl: string, status: "attended" | "completed" | "cancelled") {
  const url = new URL(manageUrl);
  url.searchParams.set("action", status);
  return url.toString();
}

// ── Shared content ────────────────────────────────────────────────────────

export function reminderContent(input: ReminderInput, now = new Date()): ReminderContent {
  if (input.isTest) {
    const channel = input.channelLabel ? `${input.channelLabel} ` : "";
    return {
      headline: "Test message",
      title: `Your ${channel}reminders are set up`,
      description: input.description || "This is how event reminders will look here. Nothing else to do.",
      meta: [], actions: [], isTest: true,
      subject: `Test message from ${BRAND}`,
    };
  }
  const started = Date.parse(input.startTime) <= now.getTime() + 60_000;
  const relative = startsLabel(input.startTime, now);
  const task = primaryOutcome({ category: input.category, end_mode: input.endMode }) === "completed";
  const question = task ? "Is it done?" : "Did you make it?";
  const headline = input.isFollowUp && started ? question : relative;
  const meta = [
    input.priority === "urgent" ? "Urgent" : input.priority === "high" ? "High priority" : null,
    input.category && input.category !== "general" ? capitalize(input.category) : null,
    [input.organization, input.project].filter(Boolean).join(" / ") || null,
  ].filter((item): item is string => Boolean(item));
  const when = whenLabel(input, now);
  const followUpActions = input.manageUrl && input.isFollowUp ? [
    task
      ? { label: "Mark done", url: actionUrl(input.manageUrl, "completed"), primary: true }
      : { label: "I attended", url: actionUrl(input.manageUrl, "attended"), primary: true },
    { label: "Cancel event", url: actionUrl(input.manageUrl, "cancelled") },
  ] : [];
  return {
    headline,
    title: input.title,
    when: input.isFollowUp && started ? `${when ?? ""}${when ? " · " : ""}${relative.toLowerCase()}` : when,
    location: input.location || undefined,
    description: input.description?.trim() || undefined,
    meta,
    note: input.followUpNote,
    manageUrl: input.manageUrl,
    actions: followUpActions.length ? followUpActions : input.manageUrl ? [{ label: "Open event", url: input.manageUrl, primary: true }] : [],
    subject: input.isFollowUp && started ? `${question} ${input.title}` : `${input.title} · ${relative.toLowerCase()}`,
    isTest: false,
  };
}

// ── Telegram (HTML parse mode) ────────────────────────────────────────────

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}

const present = (items: Array<string | null | undefined | false>) => items.filter((item): item is string => Boolean(item));

export function telegramReminder(content: ReminderContent, options: { hasButtons: boolean }) {
  const footer = present([options.hasButtons && !content.isTest ? "Tap a button below to update this event." : null, content.note]).join(" ");
  const blocks = present([
    `🔔 <b>${escapeHtml(content.headline)}</b>`,
    present([
      `<b>${escapeHtml(content.title)}</b>`,
      content.when && `🗓 ${escapeHtml(content.when)}`,
      content.location && `📍 ${escapeHtml(content.location)}`,
      content.meta.length > 0 && `🏷 ${escapeHtml(content.meta.join(" · "))}`,
    ]).join("\n"),
    content.description && `<blockquote>${escapeHtml(content.description)}</blockquote>`,
    footer && `<i>${escapeHtml(footer)}</i>`,
  ]);
  return blocks.join("\n\n");
}

// ── WhatsApp (plain text with *bold* and _italic_) ────────────────────────

export function whatsappReminder(content: ReminderContent) {
  return present([
    `🔔 *${content.headline}*`,
    present([
      `*${content.title}*`,
      content.when && `🗓 ${content.when}`,
      content.location && `📍 ${content.location}`,
      content.meta.length > 0 && `🏷 ${content.meta.join(" · ")}`,
    ]).join("\n"),
    content.description,
    content.manageUrl && `Update this event: ${content.manageUrl}`,
    content.note && `_${content.note}_`,
    `— ${BRAND}`,
  ]).join("\n\n").slice(0, 4000);
}

// ── Discord (webhook embed) ───────────────────────────────────────────────

export const DISCORD_COLOR = 0xe65332;

export function discordReminder(content: ReminderContent, startTime?: string) {
  const unix = startTime ? Math.floor(Date.parse(startTime) / 1000) : NaN;
  const fields = [
    content.when && { name: "When", value: Number.isFinite(unix) && !content.isTest ? `${content.when}\n<t:${unix}:R>` : content.when, inline: true },
    content.location && { name: "Where", value: content.location, inline: true },
    content.meta.length ? { name: "Details", value: content.meta.join(" · "), inline: false } : null,
  ].filter(Boolean);
  return {
    username: BRAND,
    embeds: [{
      author: { name: content.headline },
      title: content.title.slice(0, 256),
      ...(content.manageUrl ? { url: content.manageUrl } : {}),
      ...(content.description ? { description: content.description.slice(0, 4000) } : {}),
      color: DISCORD_COLOR,
      fields,
      footer: { text: content.note ? `${BRAND}  ·  ${content.note}` : BRAND },
    }],
    ...(content.actions.length ? {
      components: [{ type: 1, components: content.actions.map((action) => ({ type: 2, style: 5, label: action.label, url: action.url })) }],
    } : {}),
    allowed_mentions: { parse: [] },
  };
}

// ── Email ─────────────────────────────────────────────────────────────────

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function button(label: string, url: string, primary: boolean) {
  const style = primary
    ? `background:${INK};color:#ffffff;border:1px solid ${INK};`
    : `background:#ffffff;color:${INK};border:1px solid ${LINE};`;
  return `<a href="${escapeHtml(url)}" style="${style}display:inline-block;padding:11px 20px;border-radius:10px;font-family:${FONT};font-size:14px;font-weight:600;text-decoration:none;margin:0 8px 8px 0;">${escapeHtml(label)}</a>`;
}

/** The shared frame: wordmark, white card, footer. Table layout for email clients. */
export function emailShell(options: { preheader: string; body: string; footer: string }) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(options.preheader)}</title></head>
<body style="margin:0;padding:0;background:${PAPER};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(options.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
      <tr><td style="padding:0 4px 16px;font-family:${FONT};font-size:22px;font-weight:700;letter-spacing:-0.5px;color:${INK};">nudg<span style="color:${ACCENT};">.</span></td></tr>
      <tr><td style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;padding:28px;font-family:${FONT};color:${INK};">${options.body}</td></tr>
      <tr><td style="padding:16px 4px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED};">${options.footer}</td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

function emailFooter(settingsUrl?: string) {
  const link = settingsUrl ? `<a href="${escapeHtml(settingsUrl)}" style="color:${MUTED};text-decoration:underline;">notification settings</a>` : "notification settings";
  return `You're getting this because email is turned on in your nudg ${link}.`;
}

function settingsUrlFrom(url?: string) {
  if (!url) return undefined;
  try { return new URL("/settings", url).toString(); } catch { return undefined; }
}

export function emailReminder(content: ReminderContent) {
  const row = (label: string, value: string) => `<tr><td style="padding:10px 0;border-top:1px solid ${LINE};width:84px;vertical-align:top;font-size:13px;color:${MUTED};">${label}</td><td style="padding:10px 0;border-top:1px solid ${LINE};font-size:14px;color:${INK};">${escapeHtml(value)}</td></tr>`;
  const rows = [
    content.when && row("When", content.when),
    content.location && row("Where", content.location),
    content.meta.length ? row("Details", content.meta.join(" · ")) : "",
  ].filter(Boolean).join("");
  const body = [
    `<p style="margin:0 0 6px;font-size:13px;font-weight:600;color:${ACCENT};">${escapeHtml(content.headline)}</p>`,
    `<h1 style="margin:0 0 ${rows || content.description ? "18px" : "4px"};font-size:22px;line-height:28px;font-weight:700;letter-spacing:-0.3px;color:${INK};">${escapeHtml(content.title)}</h1>`,
    rows && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:${content.description ? "18px" : "4px"};">${rows}</table>`,
    content.description && `<p style="margin:0;padding:14px 16px;background:${PAPER};border-radius:10px;font-size:14px;line-height:21px;color:#3d3c37;white-space:pre-wrap;">${escapeHtml(content.description)}</p>`,
    content.actions.length ? `<div style="margin-top:24px;">${content.actions.map((action) => button(action.label, action.url, Boolean(action.primary))).join("")}</div>` : "",
    content.note && `<p style="margin:12px 0 0;font-size:13px;line-height:19px;color:${MUTED};">${escapeHtml(content.note)}</p>`,
  ].filter(Boolean).join("\n");
  const text = [
    content.headline, "", content.title,
    content.when && `When: ${content.when}`,
    content.location && `Where: ${content.location}`,
    content.meta.length ? `Details: ${content.meta.join(" · ")}` : null,
    content.description && `\n${content.description}`,
    ...content.actions.map((action) => `\n${action.label}: ${action.url}`),
    content.note && `\n${content.note}`,
    `\n— ${BRAND}`,
  ].filter(Boolean).join("\n");
  const preheader = [content.headline, content.when].filter(Boolean).join(" · ");
  return {
    subject: content.subject,
    html: emailShell({ preheader, body, footer: emailFooter(settingsUrlFrom(content.manageUrl)) }),
    text,
  };
}

// ── Non-event messages (daily agenda) ─────────────────────────────────────

export interface PlainMessage {
  subject: string;
  /** Light Markdown: **bold**, "- " bullet lines and blank-line paragraphs. */
  markdown: string;
  linkUrl?: string;
  linkLabel?: string;
}

function markdownToEmailHtml(markdown: string) {
  const inline = (value: string) => escapeHtml(value).replace(/\*\*(.+?)\*\*/g, `<strong style="color:${INK};">$1</strong>`);
  return markdown.split(/\n{2,}/).map((block) => {
    const lines = block.split("\n");
    if (lines.every((line) => line.startsWith("- "))) {
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:4px 0 0;">${lines.map((line) => `<tr><td style="padding:10px 0;border-top:1px solid ${LINE};font-size:14px;line-height:20px;color:#3d3c37;">${inline(line.slice(2))}</td></tr>`).join("")}</table>`;
    }
    return `<p style="margin:0 0 12px;font-size:15px;line-height:22px;color:#3d3c37;">${inline(lines.join(" "))}</p>`;
  }).join("\n");
}

export function emailPlain(message: PlainMessage) {
  const body = [
    `<h1 style="margin:0 0 14px;font-size:22px;line-height:28px;font-weight:700;letter-spacing:-0.3px;color:${INK};">${escapeHtml(message.subject)}</h1>`,
    markdownToEmailHtml(message.markdown),
    message.linkUrl ? `<div style="margin-top:24px;">${button(message.linkLabel || "Open nudg", message.linkUrl, true)}</div>` : "",
  ].join("\n");
  return {
    subject: message.subject,
    html: emailShell({ preheader: message.markdown.replace(/\*\*|^- /gm, "").split("\n")[0].slice(0, 120), body, footer: emailFooter(settingsUrlFrom(message.linkUrl)) }),
    text: [message.subject, "", message.markdown.replace(/\*\*(.+?)\*\*/g, "$1"), message.linkUrl && `\n${message.linkLabel || "Open nudg"}: ${message.linkUrl}`, `\n— ${BRAND}`].filter(Boolean).join("\n"),
  };
}

export function whatsappPlain(message: PlainMessage) {
  const body = message.markdown.replace(/\*\*(.+?)\*\*/g, "*$1*").replace(/^- /gm, "• ");
  return [`*${message.subject}*`, "", body, message.linkUrl && `\n${message.linkLabel || "Open nudg"}: ${message.linkUrl}`, `\n— ${BRAND}`].filter(Boolean).join("\n").slice(0, 4000);
}

export function discordPlain(message: PlainMessage) {
  return {
    username: BRAND,
    embeds: [{
      title: message.subject.slice(0, 256),
      description: message.markdown.replace(/^- /gm, "• ").slice(0, 4000),
      color: DISCORD_COLOR,
      ...(message.linkUrl ? { url: message.linkUrl } : {}),
      footer: { text: BRAND },
    }],
    ...(message.linkUrl?.startsWith("https:") ? { components: [{ type: 1, components: [{ type: 2, style: 5, label: message.linkLabel || "Open nudg", url: message.linkUrl }] }] } : {}),
    allowed_mentions: { parse: [] },
  };
}
