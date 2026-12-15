"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import type { CalendarEvent } from "@/lib/types";
import { formatClock, type TimeFormat } from "@/lib/time-format";
import { priorityColor } from "@/lib/priority-color";
import { EASE_OUT } from "@/components/ui/primitives";
import { useTimeFormat } from "@/components/time-format-provider";

const hourOf = (date: Date) => date.getHours() + date.getMinutes() / 60;

/**
 * Today as one horizontal strip: each event sits at its time, the signal dot marks now.
 * Purely a view of the events already loaded on the overview page.
 */
export function TodayRail({ events, timeFormat, loading }: { events: CalendarEvent[]; timeFormat: TimeFormat; loading: boolean }) {
  const { zoned, now: accountNow } = useTimeFormat();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(accountNow());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [accountNow]);

  const { blocks, startHour, endHour, lanes } = useMemo(() => {
    const items = events.filter((event) => event.status !== "cancelled").map((event) => {
      const start = zoned(event.start_time);
      const fixed = (event.end_mode ?? "fixed") === "fixed";
      const end = fixed ? zoned(event.end_time) : start;
      const startH = hourOf(start);
      const endH = Math.max(startH, fixed && end > start ? (end.getDate() !== start.getDate() ? 24 : hourOf(end)) : startH);
      return { event, start, startH, endH, point: !fixed || endH - startH < 0.01 };
    });
    const first = Math.min(8, ...items.map((item) => Math.floor(item.startH)));
    const last = Math.max(22, ...items.map((item) => Math.ceil(item.endH)));
    const startHour = Math.max(0, first);
    const endHour = Math.min(24, Math.max(last, startHour + 6));
    // Greedy lanes so overlapping events stack instead of hiding each other.
    const laneEnds: number[] = [];
    const placed = items.map((item) => {
      const visualEnd = item.point ? item.startH + 0.6 : Math.max(item.endH, item.startH + 0.6);
      let lane = laneEnds.findIndex((laneEnd) => laneEnd <= item.startH);
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(visualEnd); } else laneEnds[lane] = visualEnd;
      return { ...item, lane: Math.min(lane, 2) };
    });
    return { blocks: placed, startHour, endHour, lanes: Math.max(1, Math.min(3, laneEnds.length)) };
  }, [events, zoned]);

  const span = endHour - startHour;
  const pct = (hour: number) => `${((hour - startHour) / span) * 100}%`;
  const ticks = Array.from({ length: Math.floor(span / 3) + 1 }, (_, index) => startHour + index * 3).filter((hour) => hour <= endHour);
  const nowHour = now ? hourOf(now) : null;
  const nowVisible = nowHour !== null && nowHour >= startHour && nowHour <= endHour;
  const tickLabel = (hour: number) => {
    const date = new Date();
    date.setHours(hour % 24, 0, 0, 0);
    return timeFormat === "24h" ? `${String(hour % 24).padStart(2, "0")}:00` : formatClock(date, timeFormat).replace(":00", "");
  };
  const laneHeight = 30;

  return (
    <div>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-base font-semibold">Today at a glance</h2>
        {now && <span className="tabular text-[13px] text-muted-foreground">It&apos;s {formatClock(now, timeFormat)}</span>}
      </div>
      <div className="relative" style={{ height: lanes * laneHeight + 34 }}>
        {/* hour grid */}
        {ticks.map((hour, index) => (
          <div key={hour} className="absolute bottom-0 top-0" style={{ left: pct(hour) }}>
            <div className="absolute bottom-5 top-0 w-px bg-border" />
            <span className={`tabular absolute bottom-0 whitespace-nowrap text-[11px] text-muted-foreground ${index === 0 ? "" : hour === endHour ? "-translate-x-full" : "-translate-x-1/2"}`}>{tickLabel(hour)}</span>
          </div>
        ))}
        {/* past shading */}
        {nowVisible && (
          <motion.div
            aria-hidden="true"
            className="absolute bottom-5 left-0 top-0 rounded-l-lg bg-secondary/60"
            initial={{ width: 0 }}
            animate={{ width: pct(nowHour!) }}
            transition={{ duration: 0.9, ease: EASE_OUT }}
          />
        )}
        {/* events */}
        {loading ? (
          <div className="skeleton absolute left-0 right-0 top-1 h-5" />
        ) : blocks.length === 0 ? (
          <div className="absolute inset-x-0 top-0 grid place-items-center" style={{ height: lanes * laneHeight }}>
            <span className="rounded-full bg-card px-3 py-1 text-[12.5px] text-muted-foreground shadow-soft">Open day. Nothing scheduled.</span>
          </div>
        ) : (
          blocks.map(({ event, start, startH, endH, point, lane }, index) => {
            const color = priorityColor(event.priority);
            const done = event.status === "attended" || event.status === "attended_late" || event.status === "completed";
            const label = `${event.title} · ${formatClock(start, timeFormat)}`;
            return (
              <motion.div
                key={event.id}
                initial={{ opacity: 0, scaleX: 0.4 }}
                animate={{ opacity: 1, scaleX: 1 }}
                transition={{ duration: 0.5, delay: 0.15 + index * 0.05, ease: EASE_OUT }}
                className="absolute origin-left"
                style={{
                  left: pct(startH),
                  top: lane * laneHeight + 2,
                  width: point ? undefined : `max(10px, calc(${pct(endH)} - ${pct(startH)}))`,
                  maxWidth: point ? `calc(100% - ${pct(startH)})` : undefined,
                }}
              >
                <Link
                  href="/calendar"
                  title={label}
                  aria-label={label}
                  className="group/block relative flex h-[24px] items-center rounded-[7px] border-l-[3px] px-2 text-[11.5px] font-semibold text-foreground hover:z-10 hover:shadow-raised"
                  style={{ backgroundColor: `color-mix(in srgb, ${color} 18%, var(--card))`, borderLeftColor: color, opacity: done ? 0.55 : 1, maxWidth: point ? 180 : undefined, width: point ? "auto" : "100%" }}
                >
                  <span className="truncate">{event.title}</span>
                  <span role="tooltip" className="pointer-events-none absolute bottom-full left-0 z-30 mb-1.5 whitespace-nowrap rounded-lg bg-primary px-2.5 py-1.5 text-[12px] font-medium text-primary-foreground opacity-0 shadow-raised transition-opacity duration-150 group-hover/block:opacity-100 group-focus-visible/block:opacity-100">{label}</span>
                </Link>
              </motion.div>
            );
          })
        )}
        {/* now marker */}
        {nowVisible && (
          <div className="pointer-events-none absolute bottom-5 top-[-4px] z-20" style={{ left: pct(nowHour!) }}>
            <div className="absolute bottom-0 top-2 w-[2px] -translate-x-1/2 rounded-full bg-accent" />
            <span className="signal-dot absolute top-0 block h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-accent" />
          </div>
        )}
      </div>
    </div>
  );
}
