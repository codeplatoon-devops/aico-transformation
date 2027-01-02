/** Cohort schedule model: sessions from GET /schedule/instructors. */

export const DENVER = "America/Denver";
export const NO_INSTRUCTOR = "__none__";

export interface Session {
  date: string;
  weekday: string;
  instructor: string | null;
  week: string | null;
  start: string | null;
  end: string | null;
  allDay: boolean;
  notes?: string;
  instructorValue?: string;
}

export interface CohortEvent {
  Id: string;
  Subject: string;
  StartTime: Date;
  EndTime: Date;
  IsAllDay: boolean;
  InstructorKey: string;
  Instructor: string;
  DateKey: string;
  Notes: string;
  TimeLabel: string;
}

/** Offset of America/Denver from UTC, in minutes, at an instant. */
function denverOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DENVER,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000;
}

/** The instant when the Denver wall clock reads dateKey at hhmm. */
export function denverWallTime(dateKey: string, hhmm: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offset = denverOffsetMinutes(new Date(guess));
  let instant = guess - offset * 60000;
  const again = denverOffsetMinutes(new Date(instant));
  if (again !== offset) instant = guess - again * 60000;
  return new Date(instant);
}

/** Weekday of a YYYY-MM-DD calendar date, 0 = Sunday. */
export function weekdayOf(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Recurring Foxtrot rules, used only when the sheet lists no dated sessions. */
export const RECURRING: Record<number, { start: string; end: string }> = {
  1: { start: "16:30", end: "20:30" },
  2: { start: "16:30", end: "20:30" },
  6: { start: "07:00", end: "16:00" },
};

export function recurringSessions(fromKey: string, toKey: string): Session[] {
  const out: Session[] = [];
  for (let key = fromKey; key <= toKey; key = addDays(key, 1)) {
    const rule = RECURRING[weekdayOf(key)];
    if (!rule) continue;
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    out.push({ date: key, weekday: names[weekdayOf(key)], instructor: null, week: null, start: rule.start, end: rule.end, allDay: false });
  }
  return out;
}

export function sessionsToEvents(sessions: Session[]): CohortEvent[] {
  return sessions.map((s, i) => {
    const instructor = s.instructor?.trim() || "";
    const label = instructor || "Instructor not listed";
    let start: Date;
    let end: Date;
    if (s.allDay || !s.start || !s.end) {
      start = new Date(s.date + "T12:00:00Z");
      end = start;
    } else {
      start = denverWallTime(s.date, s.start);
      end = denverWallTime(s.date, s.end);
    }
    return {
      Id: s.date + "-" + i,
      Subject: "Foxtrot · " + label,
      StartTime: start,
      EndTime: end,
      IsAllDay: s.allDay || !s.start || !s.end,
      InstructorKey: instructor || NO_INSTRUCTOR,
      Instructor: label,
      DateKey: s.date,
      Notes: s.notes?.trim() || "",
      TimeLabel: s.allDay || !s.start || !s.end ? "All day" : s.start + "–" + s.end + " MT",
    };
  });
}

const COLORS = ["#3b6fd8", "#2e8b6a", "#b5651d", "#8a4fbf", "#c2415d", "#0f7c8c", "#6b7280"];

export function instructorResources(sessions: Session[]): { id: string; text: string; color: string }[] {
  const names = Array.from(new Set(sessions.map((s) => s.instructor?.trim()).filter((n): n is string => Boolean(n)))).sort();
  const list = names.map((n, i) => ({ id: n, text: n, color: COLORS[i % (COLORS.length - 1)] }));
  if (sessions.some((s) => !s.instructor?.trim())) list.push({ id: NO_INSTRUCTOR, text: "Instructor not listed", color: COLORS[COLORS.length - 1] });
  return list;
}

export function isSession(value: unknown): value is Session {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.date);
}
