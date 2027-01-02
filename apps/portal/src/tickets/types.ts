export type TicketStatus = "Triage" | "To Do" | "In Progress" | "Review" | "Done";

export type TicketType = "Epic" | "Story" | "Bug" | "Chore" | "Task";

export type TicketPriority = "High" | "Medium" | "Low";

export interface Ticket {
  Id: string;
  Title: string;
  Type: TicketType;
  Status: TicketStatus;
  Priority: TicketPriority;
  Assignee: string;
  AssigneeName: string;
  DueDate: string;
  GitHubIssue?: number;
  Body?: string;
  Url?: string;
  Labels?: string[];
}

export const STATUSES: TicketStatus[] = ["Triage", "To Do", "In Progress", "Review", "Done"];

export const WIP_LIMITS: Partial<Record<TicketStatus, number>> = {
  "In Progress": 4,
  Review: 3,
};

export const PRIORITIES: TicketPriority[] = ["High", "Medium", "Low"];