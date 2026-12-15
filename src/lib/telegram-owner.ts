import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptChannelConfig, destinationLookupHash } from "@/lib/channel-secrets";

export interface TelegramOwner { userId: string; channelId: string }

/**
 * Find the Nudg account whose active Telegram channel is this chat. Uses the
 * keyed destination hash; rows saved before the hash existed are matched by
 * decrypting them once and then backfilled.
 */
export async function findTelegramOwner(supabase: SupabaseClient, chatId: string | number): Promise<TelegramOwner | null> {
  const chat = String(chatId);
  const hash = destinationLookupHash("telegram", chat);
  const { data: hit, error } = await supabase.from("reminder_channels").select("id,user_id")
    .eq("channel_type", "telegram").eq("is_active", true).eq("destination_hash", hash).limit(1).maybeSingle();
  if (error) throw error;
  if (hit) return { userId: hit.user_id, channelId: hit.id };

  const { data: legacy, error: legacyError } = await supabase.from("reminder_channels").select("id,user_id,channel_config")
    .eq("channel_type", "telegram").eq("is_active", true).is("destination_hash", null).limit(500);
  if (legacyError) throw legacyError;
  for (const row of legacy ?? []) {
    const config = decryptChannelConfig(row.channel_config);
    if (String(config.chatId ?? "").trim() !== chat) continue;
    await supabase.from("reminder_channels").update({ destination_hash: hash }).eq("id", row.id);
    return { userId: row.user_id, channelId: row.id };
  }
  return null;
}
