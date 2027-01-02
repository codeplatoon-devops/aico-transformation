import type { Ticket } from "../tickets/types";

export const DENVER = "America/Denver";
export const UNASSIGNED = "__unassigned__";

/** YYYY-MM-DD for an instant, as seen on a calendar in America/Denver. */
export function denverDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DENVER,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * A Date for a stored due date (YYYY-MM-DD). Noon UTC is between 5 AM and 6 AM in Denver
 * and mid-day in every zone from UTC-11 to UTC+11, so the calendar day is the same
 * whichever zone the browser runs in when the Scheduler shows America/Denver.
 */
export function dueDateToDate(due: string): Date {
  return new Date(due + "T12:00:00Z");
}

export function isDueKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export interface CalendarEvent {
  Id: string;
  Subject: string;
  StartTime: Date;
  EndTime: Date;
  IsAllDay: boolean;
  AssigneeKey: string;
  Assignee: string;
  TicketId: string;
  DueDate: string;
  Priority: Ticket["Priority"];
  Status: Ticket["Status"];
  Labels: string[];
}

export function assigneeKey(ticket: Ticket): string {
  const name = (ticket.AssigneeName || "").trim();
  return !name || name === "Unassigned" || ticket.Assignee === "UA" ? UNASSIGNED : name;
}

/** Open tickets that have a due date become one-day all-day events on that date. */
export function ticketsToEvents(tickets: Ticket[]): CalendarEvent[] {
  return tickets
    .filter((t) => t.DueDate && isDueKey(t.DueDate))
    .map((t) => {
      const at = dueDateToDate(t.DueDate);
      return {
        Id: t.Id,
        Subject: (t.GitHubIssue ? "#" + t.GitHubIssue + " " : "") + t.Title,
        StartTime: at,
        EndTime: at,
        IsAllDay: true,
        AssigneeKey: assigneeKey(t),
        Assignee: t.AssigneeName || "Unassigned",
        TicketId: t.Id,
        DueDate: t.DueDate,
        Priority: t.Priority,
        Status: t.Status,
        Labels: t.Labels || [],
      };
    });
}

export function undatedTickets(tickets: Ticket[]): Ticket[] {
  return tickets.filter((t) => !t.DueDate || !isDueKey(t.DueDate));
}

export interface AssigneeResource {
  text: string;
  id: string;
  color: string;
}

/** Timeline rows: Unassigned first, then every assignee who has an open ticket. The collaborator list is ~100 logins, which would make the timeline unusable. */
export function assigneeResources(tickets: Ticket[], known: string[]): AssigneeResource[] {
  const names = new Set<string>();
  for (const t of tickets) {
    const key = assigneeKey(t);
    if (key !== UNASSIGNED) names.add(key);
  }
  for (const k of known) {
    const name = (k || "").trim();
    if (name && name !== "Unassigned") names.add(name);
  }
  const palette = ["#4f46e5", "#0f766e", "#b45309", "#be185d", "#1d4ed8", "#15803d", "#7c3aed", "#b91c1c"];
  const rows: AssigneeResource[] = [{ text: "Unassigned", id: UNASSIGNED, color: "#64748b" }];
  [...names].sort((a, b) => a.localeCompare(b)).forEach((name, i) => {
    rows.push({ text: name, id: name, color: palette[i % palette.length] });
  });
  return rows;
}

export interface SchedulePatch {
  DueDate?: string;
  AssigneeName?: string;
}

/**
 * What a drop or resize should save. newDue is the Denver date the event landed on.
 * newAssignee is the row it landed on in the timeline, or undefined outside the timeline.
 */
export function schedulePatch(ticket: Ticket, newDue: string | null, newAssignee?: string): SchedulePatch {
  const patch: SchedulePatch = {};
  if (newDue && isDueKey(newDue) && newDue !== ticket.DueDate) patch.DueDate = newDue;
  if (newAssignee !== undefined) {
    const current = assigneeKey(ticket);
    if (newAssignee !== current) patch.AssigneeName = newAssignee === UNASSIGNED ? "Unassigned" : newAssignee;
  }
  return patch;
}

/** Due date for a resized all-day event: the last day it covers, in Denver. */
export function resizedDueKey(start: Date, end: Date): string {
  const endKey = denverDateKey(new Date(end.getTime() - 1));
  const startKey = denverDateKey(start);
  return endKey < startKey ? startKey : endKey;
}
