"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { TimeFormat } from "@/lib/time-format";

const TimeFormatContext = createContext<{ timeFormat: TimeFormat; setTimeFormat: (format: TimeFormat) => void }>({
  timeFormat: "12h",
  setTimeFormat: () => undefined,
});

export function TimeFormatProvider({ children }: { children: ReactNode }) {
  const [timeFormat, setTimeFormat] = useState<TimeFormat>("12h");

  useEffect(() => {
    let active = true;
    void fetch("/api/settings").then((response) => response.ok ? response.json() : null).then((data) => {
      if (active && (data?.timeFormat === "12h" || data?.timeFormat === "24h")) setTimeFormat(data.timeFormat);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  return <TimeFormatContext.Provider value={{ timeFormat, setTimeFormat }}>{children}</TimeFormatContext.Provider>;
}

export function useTimeFormat() {
  return useContext(TimeFormatContext);
}
