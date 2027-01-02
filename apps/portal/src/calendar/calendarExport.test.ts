import { describe, expect, it } from "vitest";
import { buildICalendar, denverWallDate } from "./calendarExport";
import { denverWallTime } from "./cohortModel";

describe("calendar exports", () => {
  const now = new Date("2027-01-02T12:00:00Z");

  it("exports timed sessions as unambiguous UTC instants across DST", () => {
    const events = [
      ["2027-01-04", "16:30", "20:30"],
      ["2027-03-15", "16:30", "20:30"],
    ].map(([day, start, end]) => ({
      Id: day,
      Subject: "Class",
      StartTime: denverWallTime(day, start),
      EndTime: denverWallTime(day, end),
      IsAllDay: false,
    }));
    const ics = buildICalendar("course", events, now);
    expect(ics).toContain("DTSTART:20270104T233000Z\r\nDTEND:20270105T033000Z");
    expect(ics).toContain("DTSTART:20270315T223000Z\r\nDTEND:20270316T023000Z");
    const wall = denverWallDate(events[0].StartTime);
    expect([wall.getFullYear(), wall.getMonth(), wall.getDate(), wall.getHours(), wall.getMinutes()]).toEqual([2027, 0, 4, 16, 30]);
  });

  it("gives all-day events an exclusive end on the following day", () => {
    const at = new Date("2027-03-13T12:00:00Z");
    const ics = buildICalendar("tickets", [{
      Id: "#1", Subject: "Due", StartTime: at, EndTime: at, IsAllDay: true, DateKey: "2027-03-13",
    }, {
      Id: "#2", Subject: "DST", StartTime: new Date("2027-03-14T12:00:00Z"),
      EndTime: new Date("2027-03-14T12:00:00Z"), IsAllDay: true, DateKey: "2027-03-14",
    }], now);
    expect(ics).toContain("DTSTART;VALUE=DATE:20270313\r\nDTEND;VALUE=DATE:20270314");
    expect(ics).toContain("DTSTART;VALUE=DATE:20270314\r\nDTEND;VALUE=DATE:20270315");
  });

  it("escapes and folds text without allowing new calendar properties", () => {
    const at = new Date("2027-01-04T12:00:00Z");
    const ics = buildICalendar("course", [{
      Id: "1", Subject: "A, B; C\\D", StartTime: at, EndTime: at, IsAllDay: true,
      Description: "First\nBEGIN:VEVENT\r\n" + "é".repeat(80),
    }], now);
    expect(ics).toContain("SUMMARY:A\\, B\\; C\\\\D\r\n");
    expect(ics).toContain("DESCRIPTION:First\\nBEGIN:VEVENT\\n");
    expect(ics.split("\r\n").filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n /g, "")).toContain("é".repeat(80));
  });
});
