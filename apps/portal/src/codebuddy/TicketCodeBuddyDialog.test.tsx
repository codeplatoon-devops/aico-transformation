import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TicketCodeBuddyDialog, { splitProposal } from "./TicketCodeBuddyDialog";
import type { Ticket } from "../tickets/types";

const ticket = {
  Id: "#68",
  GitHubIssue: 68,
  Title: "Temporary test ticket",
  Status: "Done",
  Priority: "Medium",
  Type: "Task",
  Assignee: "UA",
  AssigneeName: "Unassigned",
  Labels: ["type:task"],
} as unknown as Ticket;

afterEach(() => {
  try {
    cleanup();
  } catch {
    /* jsdom teardown of the relocated Syncfusion dialog */
  }
  document.body.innerHTML = "";
});

describe("splitProposal", () => {
  const fence = String.fromCharCode(96).repeat(3);
  it("separates the reply from a ticket-proposal block", () => {
    const text = "Here is a suggestion.\n" + fence + 'ticket-proposal\n{"priority":"High","notes":"Add criteria"}\n' + fence;
    const { reply, proposal } = splitProposal(text);
    expect(reply).toBe("Here is a suggestion.");
    expect(proposal).toEqual({ priority: "High", notes: "Add criteria" });
  });
  it("ignores invalid JSON and unknown field values", () => {
    expect(splitProposal("Reply\n" + fence + "ticket-proposal\n{bad\n" + fence).proposal).toBeNull();
    const { proposal } = splitProposal(fence + 'ticket-proposal\n{"priority":"Urgent","status":"Done"}\n' + fence);
    expect(proposal).toEqual({ status: "Done" });
  });
});

describe("ticket CodeBuddy dialog", () => {
  it("renders outside the React root but still handles its own button clicks", async () => {
    const root = document.createElement("div");
    root.id = "root";
    document.body.appendChild(root);
    const onClose = vi.fn();
    render(
      <TicketCodeBuddyDialog
        ticket={ticket}
        detail={null}
        getAuthHeaders={async () => ({})}
        authEnabled={false}
        onApprove={async () => true}
        onClose={onClose}
      />,
      { container: root },
    );
    await waitFor(() => expect(document.querySelector(".tcb-footer")).not.toBeNull());
    const close = [...document.querySelectorAll<HTMLButtonElement>(".tcb-footer button")].find((b) => b.textContent === "Close")!;
    // The Syncfusion dialog moves itself to document.body, outside #root.
    expect(root.contains(close)).toBe(false);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    // jsdom cannot put the dialog back where Syncfusion moved it from; ignore that teardown error only.
    try {
      cleanup();
    } catch {
      /* see afterEach */
    }
  });
});
