import type { Ticket, TicketPriority } from "./types";

export interface TicketComment {
  id?: number;
  author: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
  url: string;
}

export interface LinkedIssue {
  number: number;
  title: string;
  state: string;
  url: string;
  relation: string;
}

/** Extra GitHub detail for one ticket: description, labels, comments, linked issues. */
export interface TicketDetail {
  number: number;
  body: string;
  labels: string[];
  state: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string;
  milestone: string;
  commentCount: number;
  comments: TicketComment[];
  linked: LinkedIssue[];
}

export interface TicketPatch {
  Title?: string;
  Status?: Ticket["Status"];
  Priority?: TicketPriority;
  AssigneeName?: string;
  DueDate?: string;
  Labels?: string[];
  State?: "open" | "closed";
}

/** Abstraction over GitHub Issues/Projects or an in-memory store. */
export interface TicketsDataSource {
  writesEnabled?: boolean;
  listTickets(): Promise<Ticket[]>;
  updateTicket(ticket: Ticket, options?: { includeAssignment?: boolean }): Promise<Ticket>;
  createTicket?(ticket: Ticket): Promise<Ticket>;
  listAssignees?(): Promise<string[]>;
  getTicketDetail?(ticket: Ticket): Promise<TicketDetail>;
  patchTicket?(ticket: Ticket, patch: TicketPatch): Promise<Ticket>;
  addComment?(ticket: Ticket, body: string): Promise<void>;
}

/** In-memory store used when no API URL is configured. */
export class InMemoryTicketsDataSource implements TicketsDataSource {
  writesEnabled = true;
  private tickets: Ticket[];

  constructor(seed: Ticket[] = []) {
    this.tickets = seed.map((t) => ({ ...t }));
  }

  async listTickets(): Promise<Ticket[]> {
    return this.tickets.map((t) => ({ ...t }));
  }

  async updateTicket(ticket: Ticket): Promise<Ticket> {
    const idx = this.tickets.findIndex((t) => t.Id === ticket.Id);
    if (idx >= 0) {
      this.tickets[idx] = { ...ticket };
    }
    return { ...ticket };
  }

  async createTicket(ticket: Ticket): Promise<Ticket> {
    this.tickets.push({ ...ticket });
    return { ...ticket };
  }

  async patchTicket(ticket: Ticket, patch: TicketPatch): Promise<Ticket> {
    if (patch.State === "closed") {
      this.tickets = this.tickets.filter((t) => t.Id !== ticket.Id);
      return { ...ticket, ...patch };
    }
    return this.updateTicket({ ...ticket, ...patch });
  }

  async addComment(): Promise<void> {
    return;
  }

  async getTicketDetail(ticket: Ticket): Promise<TicketDetail> {
    return {
      number: ticket.GitHubIssue ?? 0,
      body: ticket.Body || "",
      labels: ticket.Labels || [],
      state: "open",
      author: "",
      createdAt: "",
      updatedAt: "",
      closedAt: "",
      milestone: "",
      commentCount: 0,
      comments: [],
      linked: [],
    };
  }
}

/** Local builds without an API URL stay in memory. Deployed builds load GitHub Issues. */
export { createDefaultTicketsDataSource } from "./githubIssues";
