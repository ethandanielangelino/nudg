import { after, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActionResult } from "@/lib/chat/actions";
import { applyConfirmation, kindForProposalType } from "@/lib/chat/confirmations";
import { summarizeMemory } from "@/lib/chat/memory";
import { loadChatProfile, runChatTurn, type ChatProfile } from "@/lib/chat/pipeline";
import { formatAccountClock } from "@/lib/dates";
import { chatButtonExpiry, createTelegramButton, createTelegramWebhookSecret, verifyTelegramButton } from "@/lib/event-actions";
import { applyEventStatus, snoozeEventReminder } from "@/lib/event-status";
import { describeRecurrence, normalizeRecurrenceRule } from "@/lib/recurrence";
import { adminClient } from "@/lib/supabase/admin";
import { escapeTelegramHtml, markdownToTelegramHtml, telegramApi, type InlineButton } from "@/lib/telegram";
import { findTelegramOwner } from "@/lib/telegram-owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Draft = { title?: string; start_time?: string; end_time?: string; end_mode?: string; location?: string | null; recurrence?: unknown };

function authorized(request: Request) {
  const expected = Buffer.from(createTelegramWebhookSecret());
  const actual = Buffer.from(request.headers.get("x-telegram-bot-api-secret-token") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function draftLine(draft: Draft, profile: ChatProfile) {
  const date = draft.start_time ? new Date(draft.start_time).toLocaleDateString("en-US", { timeZone: profile.timezone, weekday: "short", month: "short", day: "numeric" }) : "";
  const start = draft.start_time ? formatAccountClock(draft.start_time, profile.timezone, profile.timeFormat) : "";
  const end = draft.end_mode === "fixed" && draft.end_time ? ` – ${formatAccountClock(draft.end_time, profile.timezone, profile.timeFormat)}` : "";
  const rule = normalizeRecurrenceRule(draft.recurrence);
  return [
    `<b>${escapeTelegramHtml(draft.title ?? "Event")}</b>`,
    `${date} · ${start}${end}`,
    rule ? `🔁 ${escapeTelegramHtml(describeRecurrence(rule))}` : "",
    draft.location ? `📍 ${escapeTelegramHtml(draft.location)}` : "",
  ].filter(Boolean).join("\n");
}

/** Render the assistant's reply and its card as a Telegram message with buttons. */
function renderTurn(message: string, action: ActionResult | null, profile: ChatProfile) {
  const parts = [markdownToTelegramHtml(message)];
  let keyboard: InlineButton[][] | undefined;
  let replyKeyboard: string[] | undefined;
  const confirmButtons = (label: string) => {
    const expiry = chatButtonExpiry();
    const id = String(action?.confirmation_id);
    return [[
      { text: label, callback_data: createTelegramButton({ kind: "confirm", confirmationId: id }, expiry) },
      { text: "Discard", callback_data: createTelegramButton({ kind: "discard", confirmationId: id }, expiry) },
    ]];
  };
  switch (action?.type) {
    case "confirm_event":
    case "confirm_event_edit":
      parts.push(draftLine(action.event as Draft, profile));
      keyboard = confirmButtons(action.type === "confirm_event" ? "✓ Add to calendar" : "✓ Save changes");
      break;
    case "confirm_events": {
      const events = action.events as Draft[];
      parts.push(events.slice(0, 15).map((event) => draftLine(event, profile)).join("\n\n") + (events.length > 15 ? `\n\n…and ${events.length - 15} more` : ""));
      keyboard = confirmButtons(`✓ Add ${events.length} events`);
      break;
    }
    case "confirm_event_delete":
      parts.push(draftLine(action.event as Draft, profile));
      keyboard = confirmButtons("Delete event");
      break;
    case "confirm_event_bulk_delete":
      keyboard = confirmButtons(`Delete ${(action.event_ids as string[]).length} events`);
      break;
    case "select_event": {
      const expiry = chatButtonExpiry();
      keyboard = (action.options as Array<{ id: string; label: string }>).map((option) => [
        { text: option.label.slice(0, 60), callback_data: createTelegramButton({ kind: "select", eventId: option.id }, expiry) },
      ]);
      break;
    }
    case "clarify_event":
      replyKeyboard = action.options as string[];
      break;
    case "schedule_summary": {
      const events = action.events as Draft[];
      if (events.length) parts.push(events.slice(0, 20).map((event) => draftLine(event, profile)).join("\n\n"));
      break;
    }
  }
  return {
    text: parts.filter(Boolean).join("\n\n").slice(0, 4000),
    reply_markup: keyboard ? { inline_keyboard: keyboard }
      : replyKeyboard?.length ? { keyboard: replyKeyboard.map((option) => [{ text: option }]), one_time_keyboard: true, resize_keyboard: true }
      : { remove_keyboard: true },
  };
}

async function chatTurn(supabase: SupabaseClient, userId: string, chatId: number, text: string) {
  const profile = await loadChatProfile(supabase, userId);
  await telegramApi("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => undefined);
  const result = await runChatTurn(supabase, userId, text.slice(0, 2000), profile);
  if (result.summarizeMemory) after(() => summarizeMemory(supabase, userId));
  await telegramApi("sendMessage", { chat_id: chatId, parse_mode: "HTML", ...renderTurn(result.message, result.action, profile) });
}

async function handleMessage(supabase: SupabaseClient, message: { chat: { id: number; type?: string }; text?: string }) {
  const chatId = message.chat.id;
  const text = message.text?.trim();
  if (!text) return;
  const owner = await findTelegramOwner(supabase, chatId);
  if (!owner) {
    await telegramApi("sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `👋 This chat isn't linked to a nudg account yet.\n\nYour chat ID is <code>${chatId}</code>. Paste it into <b>Settings → Telegram</b> in nudg, turn the channel on and save. Then you can message me here to schedule things.`,
    });
    return;
  }
  if (/^\/(start|help)\b/.test(text)) {
    await telegramApi("sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: "You're connected to nudg. Message me like you would in the app:\n\n• <i>Dentist Friday at 3pm</i>\n• <i>Gym every Mon, Wed and Fri at 7am</i>\n• <i>What's on tomorrow?</i>\n• <i>Move my 1:1 to Thursday</i>\n\nI'll show a draft first; nothing changes until you tap confirm.",
    });
    return;
  }
  await chatTurn(supabase, owner.userId, chatId, text);
}

async function handleCallback(supabase: SupabaseClient, callback: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } }) {
  const answer = (text: string, alert = false) => telegramApi("answerCallbackQuery", { callback_query_id: callback.id, text, show_alert: alert });
  const chatId = callback.message?.chat.id;
  const messageId = callback.message?.message_id;
  const action = typeof callback.data === "string" ? verifyTelegramButton(callback.data) : null;
  if (!action || !chatId || !messageId) return answer("This button is invalid or expired.", true);
  const owner = await findTelegramOwner(supabase, chatId);
  if (!owner) return answer("This button is not linked to your nudg account.", true);
  const clearButtons = () => telegramApi("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);

  switch (action.kind) {
    case "attended":
    case "completed":
    case "cancelled": {
      const outcome = await applyEventStatus(supabase, owner.userId, action.eventId, action.kind);
      if (outcome.kind === "missing") return answer("This event is no longer available.", true);
      if (outcome.kind === "unchanged") { await clearButtons(); return answer(`Already marked ${outcome.status.replaceAll("_", " ")}.`); }
      const label = outcome.status === "attended_late" ? "Attended late" : outcome.status === "attended" ? "Attended" : outcome.status === "completed" ? "Done" : "Cancelled";
      await answer(`Marked ${label.toLowerCase()}.`);
      await telegramApi("editMessageText", {
        chat_id: chatId, message_id: messageId, parse_mode: "HTML", reply_markup: { inline_keyboard: [] },
        text: `${outcome.status === "cancelled" ? "✕" : "✅"} <b>${label}</b>\n\n<b>${escapeTelegramHtml(outcome.event.title)}</b>\n<i>Updated in nudg. You won't get more reminders for this event.</i>`,
      });
      return;
    }
    case "snooze": {
      const snoozed = await snoozeEventReminder(supabase, owner.userId, action.eventId, owner.channelId, action.minutes);
      if (!snoozed) return answer("This event no longer needs reminders.", true);
      await clearButtons();
      return answer(action.minutes === 60 ? "Snoozed for 1 hour." : "Snoozed for 10 minutes.");
    }
    case "confirm":
    case "discard": {
      const { data: proposal } = await supabase.from("chat_messages").select("metadata").eq("user_id", owner.userId)
        .contains("metadata", { confirmation_id: action.confirmationId }).maybeSingle();
      const kind = action.kind === "discard" ? "discard" : kindForProposalType((proposal?.metadata as { type?: string } | null)?.type);
      if (!proposal || !kind) return answer("This proposal is no longer available.", true);
      const profile = await loadChatProfile(supabase, owner.userId);
      const outcome = await applyConfirmation(supabase, owner.userId, { kind, confirmationId: action.confirmationId }, profile.timezone);
      await clearButtons();
      if (outcome.status !== 200) return answer(outcome.body.error ?? "That didn't work.", true);
      await answer(action.kind === "discard" ? "Discarded." : "Done!");
      await telegramApi("sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `✅ ${escapeTelegramHtml(outcome.body.message ?? "Done.")}` });
      return;
    }
    case "select": {
      const { data: event } = await supabase.from("events").select("title,start_time").eq("id", action.eventId).eq("user_id", owner.userId).maybeSingle();
      if (!event) return answer("This event is no longer available.", true);
      await answer("Got it.");
      await clearButtons();
      const profile = await loadChatProfile(supabase, owner.userId);
      const when = new Date(event.start_time).toLocaleString("en-US", { timeZone: profile.timezone, dateStyle: "medium", timeStyle: "short" });
      await chatTurn(supabase, owner.userId, chatId, `I mean “${event.title}” on ${when} (event id ${action.eventId}).`);
      return;
    }
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized webhook." }, { status: 401 });
  let chatId: number | undefined;
  try {
    const supabase = adminClient();
    const update = await request.json();
    if (update?.callback_query?.id) {
      await handleCallback(supabase, update.callback_query);
    } else if (update?.message?.chat?.id) {
      chatId = update.message.chat.id;
      await handleMessage(supabase, update.message);
    }
  } catch (error) {
    console.error("Telegram update failed:", error instanceof Error ? error.message : error);
    if (chatId) await telegramApi("sendMessage", { chat_id: chatId, text: "Sorry, something went wrong on my side. Please try again in a moment." }).catch(() => undefined);
  }
  // Always acknowledge, so Telegram does not redeliver the update and repeat a chat turn.
  return NextResponse.json({ ok: true });
}
