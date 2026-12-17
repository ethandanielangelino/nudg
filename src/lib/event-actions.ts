import { timingSafeEqual } from "node:crypto";
import { sign } from "@/lib/signing";

type ActionToken = { eventId: string; userId: string; exp: number };

const DAY_MS = 24 * 60 * 60 * 1000;
/** Reminder links stay valid for a week after the event starts (or after sending, if later). */
export const EVENT_LINK_GRACE_MS = 7 * DAY_MS;

function safeEqual(a: Buffer, b: Buffer) {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createEventActionToken(eventId: string, userId: string, eventStart?: string | Date, now = Date.now()) {
  const startMs = eventStart ? new Date(eventStart).getTime() : NaN;
  const exp = Math.max(now, Number.isFinite(startMs) ? startMs : now) + EVENT_LINK_GRACE_MS;
  const payload = Buffer.from(JSON.stringify({ eventId, userId, exp } satisfies ActionToken)).toString("base64url");
  const signature = sign("event-link", payload).toString("base64url");
  return `${payload}.${signature}`;
}

export function verifyEventActionToken(token: string, now = Date.now()): ActionToken | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  let actual: Buffer;
  try { actual = Buffer.from(signature, "base64url"); } catch { return null; }
  if (!safeEqual(actual, sign("event-link", payload))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as ActionToken;
    if (!decoded.eventId || !decoded.userId || !Number.isFinite(decoded.exp) || decoded.exp < now) return null;
    return decoded;
  } catch { return null; }
}

/*
 * Telegram inline-button payloads. Telegram limits callback_data to 64 bytes,
 * so the target UUID is packed into 22 base64url characters and the HMAC is
 * truncated to 96 bits. Every button carries its own expiry.
 *
 *   <code>.<uuid22>.<expiry base36 seconds>.<signature16>
 */
export type TelegramButtonAction =
  | { kind: "attended"; eventId: string }
  | { kind: "cancelled"; eventId: string }
  | { kind: "completed"; eventId: string }
  | { kind: "snooze"; eventId: string; minutes: 10 | 60 }
  | { kind: "confirm"; confirmationId: string }
  | { kind: "discard"; confirmationId: string }
  | { kind: "select"; eventId: string };

const CODES = { attended: "a", cancelled: "c", completed: "d", snooze10: "z1", snooze60: "z2", confirm: "k", discard: "x", select: "s" } as const;

function packUuid(uuid: string) {
  const hex = uuid.replaceAll("-", "");
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error("Expected a UUID.");
  return Buffer.from(hex, "hex").toString("base64url");
}

function unpackUuid(packed: string) {
  const hex = Buffer.from(packed, "base64url").toString("hex");
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function buttonSignature(body: string) {
  return sign("telegram-button", body).subarray(0, 12).toString("base64url");
}

export function createTelegramButton(action: TelegramButtonAction, expiresAt: number) {
  const code = action.kind === "snooze" ? (action.minutes === 10 ? CODES.snooze10 : CODES.snooze60) : CODES[action.kind];
  const id = "eventId" in action ? action.eventId : action.confirmationId;
  const body = `${code}.${packUuid(id)}.${Math.ceil(expiresAt / 1000).toString(36)}`;
  return `${body}.${buttonSignature(body)}`;
}

export function verifyTelegramButton(value: string, now = Date.now()): TelegramButtonAction | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [code, packed, expiry, signature] = parts;
  const body = `${code}.${packed}.${expiry}`;
  let actual: Buffer;
  try { actual = Buffer.from(signature, "base64url"); } catch { return null; }
  if (!safeEqual(actual, Buffer.from(buttonSignature(body), "base64url"))) return null;
  const expiresAt = parseInt(expiry, 36) * 1000;
  if (!Number.isFinite(expiresAt) || expiresAt < now) return null;
  const id = unpackUuid(packed);
  if (!id) return null;
  switch (code) {
    case CODES.attended: return { kind: "attended", eventId: id };
    case CODES.cancelled: return { kind: "cancelled", eventId: id };
    case CODES.completed: return { kind: "completed", eventId: id };
    case CODES.snooze10: return { kind: "snooze", eventId: id, minutes: 10 };
    case CODES.snooze60: return { kind: "snooze", eventId: id, minutes: 60 };
    case CODES.confirm: return { kind: "confirm", confirmationId: id };
    case CODES.discard: return { kind: "discard", confirmationId: id };
    case CODES.select: return { kind: "select", eventId: id };
    default: return null;
  }
}

/** Event buttons on a reminder stay usable until a day after the event starts. */
export function eventButtonExpiry(eventStart: string, now = Date.now()) {
  const start = new Date(eventStart).getTime();
  return Math.max(now, Number.isFinite(start) ? start : now) + DAY_MS;
}

/** Chat confirmation buttons expire after two days, like a stale draft. */
export function chatButtonExpiry(now = Date.now()) {
  return now + 2 * DAY_MS;
}

export function createTelegramWebhookSecret() {
  return sign("telegram-webhook", "webhook").toString("hex");
}
