import { describe, expect, it } from "vitest";
import {
  createEventActionToken, createTelegramButton, createTelegramWebhookSecret, verifyEventActionToken, verifyTelegramButton,
  type TelegramButtonAction,
} from "@/lib/event-actions";
import { destinationLookupHash } from "@/lib/channel-secrets";

const EVENT = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const USER = "11111111-2222-4333-8444-555555555555";
const DAY = 86_400_000;

describe("event link tokens", () => {
  it("round-trips and expires a week after the event", () => {
    const now = Date.parse("2026-12-15T00:00:00Z");
    const token = createEventActionToken(EVENT, USER, "2026-12-20T00:00:00Z", now);
    expect(verifyEventActionToken(token, now)).toMatchObject({ eventId: EVENT, userId: USER });
    expect(verifyEventActionToken(token, Date.parse("2026-12-26T23:00:00Z"))).not.toBeNull();
    expect(verifyEventActionToken(token, Date.parse("2026-12-27T01:00:00Z"))).toBeNull();
  });

  it("rejects a tampered token", () => {
    const token = createEventActionToken(EVENT, USER, undefined);
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ eventId: EVENT, userId: "attacker", exp: Date.now() + DAY })).toString("base64url");
    expect(verifyEventActionToken(`${forged}.${signature}`)).toBeNull();
    expect(verifyEventActionToken(`${payload}.${signature}x`)).toBeNull();
    expect(verifyEventActionToken("nonsense")).toBeNull();
  });
});

describe("Telegram buttons", () => {
  const actions: TelegramButtonAction[] = [
    { kind: "attended", eventId: EVENT },
    { kind: "cancelled", eventId: EVENT },
    { kind: "completed", eventId: EVENT },
    { kind: "snooze", eventId: EVENT, minutes: 10 },
    { kind: "snooze", eventId: EVENT, minutes: 60 },
    { kind: "confirm", confirmationId: EVENT },
    { kind: "discard", confirmationId: EVENT },
    { kind: "select", eventId: EVENT },
  ];

  it.each(actions)("round-trips %o within Telegram's 64-byte limit", (action) => {
    const data = createTelegramButton(action, Date.now() + DAY);
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    expect(verifyTelegramButton(data)).toEqual(action);
  });

  it("rejects expired and tampered buttons", () => {
    const data = createTelegramButton({ kind: "attended", eventId: EVENT }, Date.now() + 1000);
    expect(verifyTelegramButton(data, Date.now() + 5000)).toBeNull();
    const [, packed, expiry, signature] = data.split(".");
    expect(verifyTelegramButton(`c.${packed}.${expiry}.${signature}`)).toBeNull();
  });

  it("derives a stable webhook secret that Telegram accepts", () => {
    const secret = createTelegramWebhookSecret();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(createTelegramWebhookSecret()).toBe(secret);
  });
});

describe("destination lookup hash", () => {
  it("is stable, trimmed and channel-specific", () => {
    expect(destinationLookupHash("telegram", " 12345 ")).toBe(destinationLookupHash("telegram", "12345"));
    expect(destinationLookupHash("telegram", "12345")).not.toBe(destinationLookupHash("whatsapp", "12345"));
  });
});
