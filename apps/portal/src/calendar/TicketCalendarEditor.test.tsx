import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TicketCalendarEditor from "./TicketCalendarEditor";
import { addSchedulerToolbarActions, customLabelsOnly, parseLabelInput } from "./schedulerConfig";
import type { Ticket } from "../tickets/types";

const sampleTicket: Ticket = {
  Id: "#90",
  GitHubIssue: 90,
  Title: "Full Scheduler features",
  Type: "Story",
  Status: "In Progress",
  Priority: "Medium",
  Assignee: "BI",
  AssigneeName: "Bigessfour",
  DueDate: "2027-01-10",
  Labels: ["type:story", "status:in-progress", "scheduler", "ux"],
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("schedulerConfig helpers", () => {
  it("strips managed status/type labels and deduplicates custom labels", () => {
    expect(customLabelsOnly(["type:story", "status:to-do", "scheduler", "ux"])).toEqual(["scheduler", "ux"]);
    expect(parseLabelInput("scheduler, UX, ux, status:done, type:bug,  calendar ")).toEqual(["scheduler", "UX", "calendar"]);
  });

  it("appends Refresh, Print, ICS, and Excel toolbar actions once", () => {
    const items: Array<Record<string, unknown>> = [];
    const onRefresh = vi.fn();
    const onPrint = vi.fn();
    const onExportIcs = vi.fn();
    const onExportExcel = vi.fn();
    const args = { requestType: "toolbarItemRendering", items } as never;
    addSchedulerToolbarActions(args, { onRefresh, onPrint, onExportIcs, onExportExcel });
    addSchedulerToolbarActions(args, { onRefresh, onPrint, onExportIcs, onExportExcel });
    expect(items.map((i) => i.text)).toEqual(["Refresh", "Print", "ICS", "Excel"]);
    for (const item of items) {
      (item.click as () => void)();
    }
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(onExportIcs).toHaveBeenCalledTimes(1);
    expect(onExportExcel).toHaveBeenCalledTimes(1);
  });
});

describe("TicketCalendarEditor", () => {
  it("saves edited fields and keeps Open full ticket working", async () => {
    const onClose = vi.fn();
    const onOpenFullTicket = vi.fn();
    const onSaveTicket = vi.fn(async () => ({ ok: true }));
    render(
      <TicketCalendarEditor
        request={{ mode: "edit", ticket: sampleTicket }}
        assignees={["Bigessfour", "troyarris"]}
        writesEnabled
        onClose={onClose}
        onOpenFullTicket={onOpenFullTicket}
        onSaveTicket={onSaveTicket}
        onCreateTicket={vi.fn(async () => ({ ok: true }))}
        onCloseIssue={vi.fn(async () => ({ ok: true }))}
      />,
    );

    const titleInput = document.querySelector<HTMLInputElement>('input[type="text"]')!;
    fireEvent.change(titleInput, { target: { value: "Updated Scheduler title" } });
    const saveBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Save changes")!;
    fireEvent.click(saveBtn);

    await waitFor(() => expect(onSaveTicket).toHaveBeenCalledTimes(1));
    expect(onSaveTicket).toHaveBeenCalledWith(sampleTicket, { Title: "Updated Scheduler title" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("requires confirmation before closing an issue", async () => {
    const onCloseIssue = vi.fn(async () => ({ ok: true }));
    render(
      <TicketCalendarEditor
        request={{ mode: "edit", ticket: sampleTicket }}
        assignees={["Bigessfour"]}
        writesEnabled
        onClose={vi.fn()}
        onOpenFullTicket={vi.fn()}
        onSaveTicket={vi.fn(async () => ({ ok: true }))}
        onCreateTicket={vi.fn(async () => ({ ok: true }))}
        onCloseIssue={onCloseIssue}
      />,
    );

    const closeBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Close issue")!;
    fireEvent.click(closeBtn);
    expect(onCloseIssue).not.toHaveBeenCalled();

    const confirmBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent === "Confirm close issue",
    )!;
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(onCloseIssue).toHaveBeenCalledWith(sampleTicket));
  });

  it("blocks writes and shows a clear read-only alert when writesEnabled is false", () => {
    render(
      <TicketCalendarEditor
        request={{ mode: "create", dueDate: "2027-01-15" }}
        assignees={[]}
        writesEnabled={false}
        onClose={vi.fn()}
        onOpenFullTicket={vi.fn()}
        onSaveTicket={vi.fn(async () => ({ ok: true }))}
        onCreateTicket={vi.fn(async () => ({ ok: true }))}
        onCloseIssue={vi.fn(async () => ({ ok: true }))}
      />,
    );
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/read-only/i);
    const submitBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Create issue")!;
    expect(submitBtn.disabled).toBe(true);
  });
});

describe("TicketCalendarEditor submission and focus", () => {
  it("sends only one create request for repeated submissions and blocks dismissal while saving", async () => {
    let resolve!: (value: { ok: boolean }) => void;
    const pending = new Promise<{ ok: boolean }>((r) => { resolve = r; });
    const create = vi.fn(() => pending);
    const close = vi.fn();
    render(
      <TicketCalendarEditor
        request={{ mode: "create", dueDate: "2027-01-15" }}
        assignees={[]}
        writesEnabled
        onClose={close}
        onOpenFullTicket={vi.fn()}
        onSaveTicket={vi.fn()}
        onCreateTicket={create}
        onCloseIssue={vi.fn()}
      />,
    );
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="text"]')!, { target: { value: "One ticket" } });
    const form = document.querySelector("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(create).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.mouseDown(document.querySelector(".ce-overlay")!);
    expect(close).not.toHaveBeenCalled();
    await act(async () => { resolve({ ok: false } as { ok: boolean }); await pending; });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  });

  it("keeps focus across rerenders, traps Tab, and restores focus when closed", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const props = {
      request: { mode: "edit" as const, ticket: sampleTicket },
      assignees: [],
      writesEnabled: true,
      onClose: () => {},
      onOpenFullTicket: vi.fn(),
      onSaveTicket: vi.fn(),
      onCreateTicket: vi.fn(),
      onCloseIssue: vi.fn(),
    };
    const view = render(<TicketCalendarEditor {...props} />);
    const date = document.querySelector<HTMLInputElement>('input[type="date"]')!;
    date.focus();
    const close = vi.fn();
    view.rerender(<TicketCalendarEditor {...props} onClose={close} />);
    expect(document.activeElement).toBe(date);
    const buttons = document.querySelectorAll<HTMLButtonElement>(".ce-dialog button:not(:disabled)");
    const last = buttons[buttons.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(document.querySelector(".ce-dialog button"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(document.activeElement).toBe(trigger);
  });
});
