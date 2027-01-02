import { describe, expect, it } from "vitest";
import {
  UNASSIGNED,
  assigneeResources,
  denverDateKey,
  dueDateToDate,
  resizedDueKey,
  schedulePatch,
  ticketsToEvents,
  undatedTickets,
} from "./calendarModel";
import type { Ticket } from "../tickets/types";

const base: Ticket = {
  Id: "#1",
  Title: "One",
  Type: "Story",
  Status: "To Do",
  Priority: "Medium",
  Assignee: "UA",
  AssigneeName: "Unassigned",
  DueDate: "",
};

describe("calendar model", () => {
  it("puts a due date on the same Denver calendar day", () => {
    expect(denverDateKey(dueDateToDate("2027-01-15"))).toBe("2027-01-15");
    expect(denverDateKey(dueDateToDate("2027-03-14"))).toBe("2027-03-14");
    expect(denverDateKey(dueDateToDate("2027-11-07"))).toBe("2027-11-07");
  });

  it("maps dated tickets to one-day all-day events and lists undated ones", () => {
    const tickets = [
      { ...base, Id: "#1", GitHubIssue: 1, DueDate: "2027-01-15" },
      { ...base, Id: "#2", GitHubIssue: 2, DueDate: "" },
    ];
    const events = ticketsToEvents(tickets);
    expect(events).toHaveLength(1);
    expect(events[0].Subject).toBe("#1 One");
    expect(events[0].IsAllDay).toBe(true);
    expect(events[0].AssigneeKey).toBe(UNASSIGNED);
    expect(undatedTickets(tickets).map((t) => t.Id)).toEqual(["#2"]);
  });

  it("builds assignee rows with Unassigned first", () => {
    const rows = assigneeResources(
      [{ ...base, AssigneeName: "Bigessfour", Assignee: "BI" }],
      ["Troy", "Bigessfour"],
    );
    expect(rows.map((r) => r.id)).toEqual([UNASSIGNED, "Bigessfour", "Troy"]);
  });

  it("saves only changed due dates and assignees", () => {
    const t = { ...base, DueDate: "2027-01-15" };
    expect(schedulePatch(t, "2027-01-15")).toEqual({});
    expect(schedulePatch(t, "2027-01-16")).toEqual({ DueDate: "2027-01-16" });
    expect(schedulePatch(t, "2027-01-15", "Bigessfour")).toEqual({ AssigneeName: "Bigessfour" });
    expect(schedulePatch({ ...t, AssigneeName: "Bigessfour", Assignee: "BI" }, null, UNASSIGNED)).toEqual({ AssigneeName: "Unassigned" });
    expect(schedulePatch(t, "2027-01-15", UNASSIGNED)).toEqual({});
  });

  it("uses the last covered day when an all-day event is resized", () => {
    const start = dueDateToDate("2027-01-15");
    const end = new Date(dueDateToDate("2027-01-18").getTime());
    expect(resizedDueKey(start, end)).toBe("2027-01-18");
  });
});
