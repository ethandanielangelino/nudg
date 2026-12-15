"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { TimeFormat } from "@/lib/time-format";
import { formatTimeValue, parseTimeValue } from "@/lib/time-format";

export function TimePicker({ value, onChange, timeFormat, label, className = "" }: {
  value: string;
  onChange: (value: string) => void;
  timeFormat: TimeFormat;
  label: string;
  className?: string;
}) {
  const generatedId = useId();
  const listId = `time-options-${generatedId.replaceAll(":", "")}`;
  const [raw, setRaw] = useState(formatTimeValue(value, timeFormat));
  const [editing, setEditing] = useState(false);

  const options = Array.from({ length: 96 }, (_, index) => {
    const hour = Math.floor(index / 4);
    const minute = (index % 4) * 15;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  });

  return <div className={`relative ${className}`}>
    <input
      type="text"
      aria-label={label}
      list={listId}
      value={editing ? raw : formatTimeValue(value, timeFormat)}
      placeholder={timeFormat === "24h" ? "15:00" : "3:00 PM"}
      onFocus={() => {
        setRaw(formatTimeValue(value, timeFormat));
        setEditing(true);
      }}
      onChange={(event) => {
        const next = event.target.value;
        setRaw(next);
        const parsed = parseTimeValue(next);
        if (parsed) onChange(parsed);
      }}
      onBlur={() => {
        const parsed = parseTimeValue(raw);
        setRaw(formatTimeValue(parsed ?? value, timeFormat));
        setEditing(false);
        if (parsed) onChange(parsed);
      }}
      className="w-full rounded-xl border border-border bg-secondary/40 px-3 py-2.5 pr-9 text-sm outline-none focus:ring-2 focus:ring-primary"
    />
    <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
    <datalist id={listId}>
      {options.map((time) => <option key={time} value={formatTimeValue(time, timeFormat)} />)}
    </datalist>
  </div>;
}
