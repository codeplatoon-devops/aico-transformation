import { denverDateKey } from "./calendarModel";

export interface CalendarExportEvent {
  Id: string;
  Subject: string;
  StartTime: Date;
  EndTime: Date;
  IsAllDay: boolean;
  Description?: string;
  DateKey?: string;
}


function icsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function utc(value: Date): string {
  return value.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** Fold at 75 octets without splitting a UTF-8 character (RFC 5545). */
function fold(line: string): string {
  const encoder = new TextEncoder();
  let out = "";
  let size = 0;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    if (size + bytes > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += ch;
    size += bytes;
  }
  return out;
}

export function buildICalendar(name: string, input: CalendarExportEvent[], now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//AICO Staff Portal//Calendar//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:" + icsText(name),
    "X-WR-TIMEZONE:America/Denver",
  ];
  const events = [...input].sort((a, b) => a.StartTime.getTime() - b.StartTime.getTime());
  for (const event of events) {
    lines.push("BEGIN:VEVENT", "UID:" + icsText(name + "-" + event.Id) + "@aico-transformation", "DTSTAMP:" + utc(now));
    if (event.IsAllDay) {
      const key = event.DateKey ?? denverDateKey(event.StartTime);
      const [y, m, d] = key.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
      lines.push("DTSTART;VALUE=DATE:" + key.replace(/-/g, ""), "DTEND;VALUE=DATE:" + next.replace(/-/g, ""));
    } else {
      lines.push("DTSTART:" + utc(event.StartTime), "DTEND:" + utc(event.EndTime));
    }
    lines.push("SUMMARY:" + icsText(event.Subject));
    if (event.Description) lines.push("DESCRIPTION:" + icsText(event.Description));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function downloadICalendar(name: string, events: CalendarExportEvent[]): void {
  const blob = new Blob([buildICalendar(name, events)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name + ".ics";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A local Date whose fields show the Denver wall clock, for Excel exports. */
export function denverWallDate(instant: Date): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return new Date(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
}
