import { describe, expect, it } from "vitest";
import { denverWallTime, instructorResources, recurringSessions, sessionsToEvents, weekdayOf } from "./cohortModel";

describe("cohort schedule model", () => {
  it("converts Denver wall time in winter and summer", () => {
    expect(denverWallTime("2027-01-04", "16:30").toISOString()).toBe("2027-01-04T23:30:00.000Z");
    expect(denverWallTime("2027-07-06", "16:30").toISOString()).toBe("2027-07-06T22:30:00.000Z");
    expect(denverWallTime("2027-01-02", "07:00").toISOString()).toBe("2027-01-02T14:00:00.000Z");
  });

  it("labels sessions with the instructor", () => {
    const events = sessionsToEvents([
      { date: "2027-01-04", weekday: "Mon", instructor: "Kim", week: "W8", start: "16:30", end: "20:30", allDay: false },
      { date: "2027-01-06", weekday: "Wed", instructor: null, week: null, start: null, end: null, allDay: true },
    ]);
    expect(events[0].Subject).toBe("Foxtrot · Kim");
    expect(events[0].EndTime.toISOString()).toBe("2027-01-05T03:30:00.000Z");
    expect(events[1].IsAllDay).toBe(true);
    expect(events[1].Subject).toBe("Foxtrot · Instructor not listed");
  });

  it("builds recurring Mon/Tue/Sat sessions only", () => {
    const sessions = recurringSessions("2027-01-04", "2027-01-10");
    expect(sessions.map((s) => s.date + " " + s.start)).toEqual(["2027-01-04 16:30", "2027-01-05 16:30", "2027-01-09 07:00"]);
    expect(weekdayOf("2027-01-09")).toBe(6);
  });

  it("lists instructor resources", () => {
    const res = instructorResources([
      { date: "2027-01-04", weekday: "Mon", instructor: "Kim", week: null, start: "16:30", end: "20:30", allDay: false },
      { date: "2027-01-05", weekday: "Tue", instructor: null, week: null, start: "16:30", end: "20:30", allDay: false },
    ]);
    expect(res.map((r) => r.text)).toEqual(["Kim", "Instructor not listed"]);
  });
});
