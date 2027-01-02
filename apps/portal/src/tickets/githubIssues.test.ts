import { describe, expect, it, vi } from "vitest";
import { GitHubTicketsDataSource, issueToTicket } from "./githubIssues";

describe("GitHub issue mapping", () => {
  it("maps number, labels, assignee, and link onto a card", () => {
    const ticket = issueToTicket({
      number: 9,
      title: "Connect Kanban",
      body: "Load issues",
      labels: ["type:story", "status:triage"],
      type: "Story",
      status: "Triage",
      priority: "Medium",
      assignee: "Bigessfour",
      assigneeInitials: "BI",
      dueDate: "2026-04-01",
      url: "https://github.com/codeplatoon-devops/aico-transformation/issues/9",
    });
    expect(ticket.Id).toBe("#9");
    expect(ticket.GitHubIssue).toBe(9);
    expect(ticket.Labels).toContain("type:story");
    expect(ticket.Body).toBe("Load issues");
    expect(ticket.DueDate).toBe("2026-04-01");
    expect(ticket.AssigneeName).toBe("Bigessfour");
    expect(ticket.Url).toContain("/issues/9");
  });

  it("lists issues through the authenticated API", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          writesEnabled: false,
          authenticated: false,
          issues: [
            {
              number: 8,
              title: "Epic",
              body: "",
              labels: ["type:epic"],
              type: "Epic",
              status: "Triage",
              priority: "Medium",
              assignee: "",
              assigneeInitials: "UA",
              url: "https://github.com/codeplatoon-devops/aico-transformation/issues/8",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const ds = new GitHubTicketsDataSource("https://api.example.com", async () => ({ Authorization: "Bearer test" }));
    const tickets = await ds.listTickets();
    expect(tickets).toHaveLength(1);
    expect(tickets[0].Id).toBe("#8");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/issues",
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer test" }) }),
    );
    vi.unstubAllGlobals();
  });
});

describe("GitHub issue writes", () => {
  const ticket = {
    Id: "#9",
    Title: "Connect Kanban",
    Type: "Story" as const,
    Status: "To Do" as const,
    Priority: "Medium" as const,
    Assignee: "UA",
    AssigneeName: "Unassigned",
    DueDate: "",
    GitHubIssue: 9,
    Body: "Updated notes",
  };

  it("sends title, status, and body when saving an edit", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          issue: {
            number: 9,
            title: "Connect Kanban",
            body: "Updated notes",
            labels: ["type:story"],
            type: "Story",
            status: "To Do",
            priority: "Medium",
            assignee: "",
            assigneeInitials: "UA",
            url: "https://github.com/codeplatoon-devops/aico-transformation/issues/9",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const ds = new GitHubTicketsDataSource("https://api.example.com", async () => ({ Authorization: "Bearer test" }));
    await ds.updateTicket(ticket);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/issues/9",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ status: "To Do", title: "Connect Kanban", body: "Updated notes" }),
      }),
    );
    vi.unstubAllGlobals();
  });

  it("explains a GitHub token that cannot write issues", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Resource not accessible by personal access token" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const ds = new GitHubTicketsDataSource("https://api.example.com", async () => ({ Authorization: "Bearer test" }));
    await expect(
      ds.createTicket({ ...ticket, Title: "New", Body: "" }),
    ).rejects.toThrow(/cannot write issues/);
    vi.unstubAllGlobals();
  });

  it("sends assignee and due date only when the editor asks to", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          issue: {
            number: 9,
            title: "Connect Kanban",
            body: "Updated notes",
            labels: ["type:story"],
            type: "Story",
            status: "To Do",
            priority: "Medium",
            assignee: "Bigessfour",
            assigneeInitials: "BI",
            dueDate: "2026-04-01",
            url: "https://github.com/codeplatoon-devops/aico-transformation/issues/9",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const ds = new GitHubTicketsDataSource("https://api.example.com", async () => ({ Authorization: "Bearer test" }));
    const saved = await ds.updateTicket(
      { ...ticket, AssigneeName: "Bigessfour", Assignee: "BI", DueDate: "2026-04-01" },
      { includeAssignment: true },
    );
    expect(saved.DueDate).toBe("2026-04-01");
    expect(saved.AssigneeName).toBe("Bigessfour");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/issues/9",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          status: "To Do",
          title: "Connect Kanban",
          body: "Updated notes",
          assignee: "Bigessfour",
          dueDate: "2026-04-01",
        }),
      }),
    );
    vi.unstubAllGlobals();
  });
});
