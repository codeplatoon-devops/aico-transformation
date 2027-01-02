import type { Ticket } from "./types";

/** Abstraction over GitHub Issues/Projects or an in-memory store. */
export interface TicketsDataSource {
  listTickets(): Promise<Ticket[]>;
  updateTicket(ticket: Ticket, options?: { includeAssignment?: boolean }): Promise<Ticket>;
  createTicket?(ticket: Ticket): Promise<Ticket>;
  listAssignees?(): Promise<string[]>;
}

/** In-memory store used when no API URL is configured. */
export class InMemoryTicketsDataSource implements TicketsDataSource {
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
}

/** Local builds without an API URL stay in memory. Deployed builds load GitHub Issues. */
export { createDefaultTicketsDataSource } from "./githubIssues";
