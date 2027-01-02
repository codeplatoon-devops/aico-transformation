import { codebuddyApiBaseUrl } from "../config/staffEnv";
import type { TicketDetail, TicketPatch, TicketsDataSource } from "./dataSource";
import { InMemoryTicketsDataSource } from "./dataSource";
import type { Ticket, TicketPriority, TicketStatus, TicketType } from "./types";

export interface GitHubIssueDto {
  number: number;
  title: string;
  body: string;
  labels: string[];
  type: TicketType;
  status: TicketStatus;
  priority: TicketPriority;
  assignee: string;
  assigneeInitials: string;
  dueDate?: string;
  url: string;
}

export interface IssueDetailDto extends GitHubIssueDto {
  state?: string;
  author?: string;
  createdAt?: string;
  updatedAt?: string;
  closedAt?: string;
  milestone?: string;
  commentCount?: number;
  comments?: TicketDetail["comments"];
  linked?: TicketDetail["linked"];
}

interface IssuesListResponse {
  issues: GitHubIssueDto[];
  writesEnabled: boolean;
  authenticated: boolean;
}

export function issueToTicket(issue: GitHubIssueDto): Ticket {
  const assignee = issue.assignee || "";
  return {
    Id: "#" + issue.number,
    Title: issue.title,
    Type: issue.type,
    Status: issue.status,
    Priority: issue.priority,
    Assignee: assignee ? issue.assigneeInitials || assignee.slice(0, 2).toUpperCase() : "UA",
    AssigneeName: assignee || "Unassigned",
    DueDate: issue.dueDate || "",
    GitHubIssue: issue.number,
    Body: issue.body || "",
    Url: issue.url,
    Labels: issue.labels || [],
  };
}

export class GitHubTicketsDataSource implements TicketsDataSource {
  writesEnabled = false;
  private readonly baseUrl: string;
  private readonly getAuthHeaders: () => Promise<Record<string, string>>;

  constructor(baseUrl: string, getAuthHeaders: () => Promise<Record<string, string>>) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.getAuthHeaders = getAuthHeaders;
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = await this.getAuthHeaders();
    const res = await fetch(this.baseUrl + path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...headers,
        ...(init.headers || {}),
      },
    });
    if (!res.ok) {
      let message = "GitHub issues request failed (" + res.status + ").";
      try {
        const parsed = (await res.json()) as { error?: string };
        if (parsed.error) message = parsed.error;
      } catch {
        /* keep status message */
      }
      if (res.status === 403 && /not accessible by personal access token/i.test(message)) {
        message = "GitHub refused this change because the stored token cannot write issues. Grant the fine-grained token Issues: Read and write on codeplatoon-devops/aico-transformation.";
      }
      throw new Error(message);
    }
    return res;
  }

  private assignmentPayload(ticket: Ticket): { assignee: string; dueDate: string } {
    const name = (ticket.AssigneeName || "").trim();
    const assignee = !name || name.toLowerCase() === "unassigned" ? "" : name;
    return { assignee, dueDate: ticket.DueDate || "" };
  }

  async listTickets(): Promise<Ticket[]> {
    const res = await this.request("/issues");
    const payload = (await res.json()) as IssuesListResponse;
    this.writesEnabled = Boolean(payload.writesEnabled);
    return (payload.issues || []).map(issueToTicket);
  }

  async listAssignees(): Promise<string[]> {
    const res = await this.request("/assignees");
    const payload = (await res.json()) as { assignees?: { login?: string }[] };
    return (payload.assignees || [])
      .map((person) => person.login || "")
      .filter((login) => login.length > 0);
  }

  async addComment(ticket: Ticket, body: string): Promise<void> {
    if (!ticket.GitHubIssue) {
      throw new Error("This ticket is not linked to a GitHub issue.");
    }
    await this.request("/issues/" + ticket.GitHubIssue + "/comments", {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  }

  async getTicketDetail(ticket: Ticket): Promise<TicketDetail> {
    if (!ticket.GitHubIssue) {
      throw new Error("This ticket is not linked to a GitHub issue.");
    }
    const res = await this.request("/issues/" + ticket.GitHubIssue);
    const { issue } = (await res.json()) as { issue: IssueDetailDto };
    return {
      number: issue.number,
      body: issue.body || "",
      labels: issue.labels || [],
      state: issue.state || "open",
      author: issue.author || "",
      createdAt: issue.createdAt || "",
      updatedAt: issue.updatedAt || "",
      closedAt: issue.closedAt || "",
      milestone: issue.milestone || "",
      commentCount: issue.commentCount ?? (issue.comments || []).length,
      comments: issue.comments || [],
      linked: issue.linked || [],
    };
  }

  /** Sends only the fields that changed, so other fields on GitHub are left alone. */
  async patchTicket(ticket: Ticket, patch: TicketPatch): Promise<Ticket> {
    if (!ticket.GitHubIssue) {
      throw new Error("This ticket is not linked to a GitHub issue.");
    }
    const payload: Record<string, unknown> = {};
    if (patch.Title !== undefined) payload.title = patch.Title;
    if (patch.Status !== undefined) payload.status = patch.Status;
    if (patch.Priority !== undefined) payload.priority = patch.Priority;
    if (patch.AssigneeName !== undefined) {
      const name = patch.AssigneeName.trim();
      payload.assignee = !name || name.toLowerCase() === "unassigned" ? "" : name;
    }
    if (patch.DueDate !== undefined) payload.dueDate = patch.DueDate;
    if (patch.Labels !== undefined) payload.labels = patch.Labels;
    if (patch.State !== undefined) payload.state = patch.State;
    const res = await this.request("/issues/" + ticket.GitHubIssue, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    const parsed = (await res.json()) as { issue: GitHubIssueDto };
    return issueToTicket(parsed.issue);
  }

  async createTicket(ticket: Ticket): Promise<Ticket> {
    const res = await this.request("/issues", {
      method: "POST",
      body: JSON.stringify({
        title: ticket.Title,
        body: ticket.Body || "",
        type: ticket.Type,
        status: ticket.Status || "Triage",
        priority: ticket.Priority || "Medium",
        ...(ticket.Labels?.length ? { labels: ticket.Labels } : {}),
        ...this.assignmentPayload(ticket),
      }),
    });
    const payload = (await res.json()) as { issue: GitHubIssueDto };
    return issueToTicket(payload.issue);
  }

  async updateTicket(ticket: Ticket, options?: { includeAssignment?: boolean }): Promise<Ticket> {
    if (!ticket.GitHubIssue) {
      throw new Error("This ticket is not linked to a GitHub issue.");
    }
    const payload: Record<string, string> = {
      status: ticket.Status,
      title: ticket.Title,
      body: ticket.Body ?? "",
    };
    if (options?.includeAssignment) {
      Object.assign(payload, this.assignmentPayload(ticket));
    }
    const res = await this.request("/issues/" + ticket.GitHubIssue, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    const parsed = (await res.json()) as { issue: GitHubIssueDto };
    return issueToTicket(parsed.issue);
  }
}

export function createDefaultTicketsDataSource(
  getAuthHeaders: () => Promise<Record<string, string>>,
): TicketsDataSource {
  const base = codebuddyApiBaseUrl();
  if (!base) return new InMemoryTicketsDataSource();
  return new GitHubTicketsDataSource(base, getAuthHeaders);
}
