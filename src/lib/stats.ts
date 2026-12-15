export interface StatsEvent { start_time: string; status?: string | null }

export interface AttendanceStats {
  /** Past events in the window. */
  total: number;
  onTime: number;
  late: number;
  completed: number;
  cancelled: number;
  /** Past events still marked scheduled: nobody said whether they happened. */
  noResponse: number;
  /** On-time share of attended events, 0–1, or null when nothing was attended. */
  onTimeRate: number | null;
  /** Share of past events the user responded to, 0–1, or null when there are none. */
  responseRate: number | null;
  /** Consecutive most-recent attended events that were on time. */
  onTimeStreak: number;
}

/** Summarize how the user followed through on events that started in [fromMs, nowMs). */
export function attendanceStats(events: StatsEvent[], fromMs: number, nowMs: number): AttendanceStats {
  const past = events
    .filter((event) => { const start = Date.parse(event.start_time); return start >= fromMs && start < nowMs; })
    .sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time));
  const count = (status: string) => past.filter((event) => (event.status ?? "scheduled") === status).length;
  const onTime = count("attended");
  const late = count("attended_late");
  const noResponse = count("scheduled");
  let onTimeStreak = 0;
  for (const event of past) {
    if (event.status === "attended") onTimeStreak += 1;
    else if (event.status === "attended_late") break;
  }
  return {
    total: past.length,
    onTime, late, completed: count("completed"), cancelled: count("cancelled"), noResponse,
    onTimeRate: onTime + late ? onTime / (onTime + late) : null,
    responseRate: past.length ? (past.length - noResponse) / past.length : null,
    onTimeStreak,
  };
}
