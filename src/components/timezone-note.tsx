"use client";

import { Globe2 } from "lucide-react";
import Link from "next/link";
import { useTimeFormat } from "@/components/time-format-provider";
import { timezoneLabel } from "@/lib/zoned";

/** Says which zone times are shown in, but only when it isn't the device's own. */
export function TimezoneNote({ className = "" }: { className?: string }) {
  const { timezone, deviceZone, ready } = useTimeFormat();
  if (!ready || timezone === deviceZone) return null;
  return <p className={`flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted-foreground ${className}`}>
    <Globe2 className="h-3.5 w-3.5 shrink-0" />
    <span>Times are in <span className="font-medium text-foreground">{timezoneLabel(timezone)}</span>, your account time zone. This device is on {timezoneLabel(deviceZone)}.</span>
    <Link href="/settings" className="font-medium text-foreground underline-offset-2 hover:underline">Change</Link>
  </p>;
}
