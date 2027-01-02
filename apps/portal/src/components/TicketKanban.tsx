import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import {
  KanbanComponent,
  ColumnsDirective,
  ColumnDirective,
} from "@syncfusion/ej2-react-kanban";
import type {
  ActionEventArgs,
  CardClickEventArgs,
  CardRenderedEventArgs,
  DialogEventArgs,
} from "@syncfusion/ej2-react-kanban";

import type { BoardActionProposal } from "@aico/codebuddy";
import CodeBuddyAssistPanel from "../codebuddy/CodeBuddyAssistPanel";
import { applyBoardAction } from "../codebuddy/boardActions";
import TicketNoteEditor from "../codebuddy/TicketNoteEditor";
import TicketDetail, { type TicketDetailPatch } from "./TicketDetail";
import TicketCodeBuddyDialog, { type TicketProposal } from "../codebuddy/TicketCodeBuddyDialog";
import type { TicketDetail as TicketDetailData } from "../tickets/dataSource";
import { useStaffAuth } from "../auth/StaffAuthContext";
import type { TicketsDataSource } from "../tickets/dataSource";
import { PRIORITIES, STATUSES, WIP_LIMITS, type Ticket, type TicketStatus, type TicketType } from "../tickets/types";
import { formatDue, isOverdue } from "../tickets/dueDate";
import { assigneeChoices, readGithubLogin } from "../welcome/staffProfile";
import TicketCalendar from "../calendar/TicketCalendar";
import { navigateToView, usePortalView } from "../navigation/navigation";
import CohortSchedule from "../calendar/CohortSchedule";
import type { SchedulePatch } from "../calendar/calendarModel";
import "./TicketKanban.css";

const PRIORITY_COLOR: Record<Ticket["Priority"], string> = {
  High: "var(--ux-priority-high)",
  Medium: "var(--ux-priority-medium)",
  Low: "var(--ux-priority-low)",
};

const PRIORITY_TEXT_COLOR: Record<Ticket["Priority"], string> = {
  High: "var(--ux-priority-high-text)",
  Medium: "var(--ux-priority-medium-text)",
  Low: "var(--ux-priority-low-text)",
};

const GITHUB_ISSUES_URL = "https://github.com/codeplatoon-devops/aico-transformation/issues";

const TYPE_LABEL: Record<Ticket["Type"], string> = {
  Epic: "Epic",
  Story: "Story",
  Bug: "Bug",
  Chore: "Chore",
  Task: "Task",
};

const CREATE_TYPES: Ticket["Type"][] = ["Story", "Bug", "Chore", "Task", "Epic"];
const ASSIGNEE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

function loginInitials(login: string): string {
  const parts = login.split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return "UA";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}


export interface TicketKanbanProps {
  dataSource: TicketsDataSource;
}

export default function TicketKanban({ dataSource }: TicketKanbanProps) {
  const { authEnabled, getAuthHeaders } = useStaffAuth();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [priority, setPriority] = useState<string>("All");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [notice, setNotice] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftNote, setDraftNote] = useState("");
  const [draftType, setDraftType] = useState<TicketType>("Story");
  const [draftAssignee, setDraftAssignee] = useState("");
  const [draftDue, setDraftDue] = useState("");
  const [editing, setEditing] = useState<Ticket | null>(null);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState("");
  const [assistOpen, setAssistOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("aico.codebuddy.open") !== "false";
    } catch {
      return true;
    }
  });
  const [knownAssignees, setKnownAssignees] = useState<string[]>([]);
  const [detail, setDetail] = useState<TicketDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailSaving, setDetailSaving] = useState(false);
  const [detailSaveError, setDetailSaveError] = useState("");
  const [detailVersion, setDetailVersion] = useState(0);
  const [discussing, setDiscussing] = useState<Ticket | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [ticketChat, setTicketChat] = useState<Ticket | null>(null);
  const view = usePortalView();
  const chooseView = navigateToView;

  const toggleAssist = () => {
    setAssistOpen((open) => {
      try {
        window.localStorage.setItem("aico.codebuddy.open", String(!open));
      } catch {
        /* storage unavailable: keep the choice for this visit only */
      }
      return !open;
    });
  };

  const reloadTickets = useCallback(async () => {
    try {
      const next = await dataSource.listTickets();
      setTickets(next);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not load GitHub issues.");
    }
  }, [dataSource]);

  useEffect(() => {
    void reloadTickets();
  }, [reloadTickets]);

  const detailTarget = selected ?? discussing;
  const selectedNumber = detailTarget?.GitHubIssue;
  useEffect(() => {
    const selected = detailTarget;
    if (!selected) {
      setDetail(null);
      setDetailError("");
      return;
    }
    const load = dataSource.getTicketDetail?.bind(dataSource);
    if (!load || !selected.GitHubIssue) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError("");
    load(selected)
      .then((next) => {
        if (!cancelled) setDetail(next);
      })
      .catch((err) => {
        if (!cancelled) setDetailError(err instanceof Error ? err.message : "Could not load ticket details from GitHub.");
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataSource, selectedNumber, detailVersion]);

  // Keep the selected and discussed tickets in sync with reloaded board data.
  useEffect(() => {
    setSelected((cur) => (cur ? tickets.find((t) => t.Id === cur.Id) ?? cur : cur));
    setDiscussing((cur) => (cur ? tickets.find((t) => t.Id === cur.Id) ?? cur : cur));
  }, [tickets]);

  const collaborators = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    const apply = () => {
      if (!cancelled) setKnownAssignees(assigneeChoices(tickets, readGithubLogin(), collaborators.current));
    };
    apply();
    const list = dataSource.listAssignees?.bind(dataSource);
    if (list) {
      void list()
        .then((logins) => {
          collaborators.current = logins;
          apply();
        })
        .catch(() => apply());
    }
    window.addEventListener("aico-staff-updated", apply);
    return () => {
      cancelled = true;
      window.removeEventListener("aico-staff-updated", apply);
    };
  }, [dataSource, tickets]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter(
      (t) =>
        (priority === "All" || t.Priority === priority) &&
        (!q || [t.Id, t.Title, t.Type, t.AssigneeName].join(" ").toLowerCase().includes(q)),
    );
  }, [tickets, priority, search]);

  const cardTemplate = (props: Ticket) => {
    const overdue = isOverdue(props.DueDate);
    return (
      <div
        className="tk-card"
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            setSelected(tickets.find((t) => t.Id === props.Id) ?? props);
          }
        }}
      >
        <span className="tk-card-bar" style={{ background: PRIORITY_COLOR[props.Priority] }} aria-hidden="true" />
        <div className="tk-card-body">
          <div className="tk-card-top">
            <span className="tk-type">{TYPE_LABEL[props.Type]}</span>
            <span className="tk-card-id">{props.GitHubIssue ? "#" + props.GitHubIssue : props.Id}</span>
            <span className="tk-priority" style={{ color: PRIORITY_TEXT_COLOR[props.Priority] }}>
              {props.Priority}
            </span>
          </div>
          <div className="tk-card-title">{props.Title}</div>
          {props.Labels?.length ? (
            <div className="tk-card-labels">
              {props.Labels.slice(0, 4).map((label) => (
                <span key={label} className="tk-label">{label}</span>
              ))}
            </div>
          ) : null}
          <div className="tk-card-foot">
            <span
              className={"tk-avatar" + (props.Assignee === "UA" ? " tk-avatar-empty" : "")}
              title={props.AssigneeName}
            >
              {props.Assignee === "UA" ? "–" : props.Assignee}
            </span>
            <span className={"tk-due" + (overdue ? " tk-due-overdue" : "")}>
              {props.DueDate ? formatDue(props.DueDate) : props.AssigneeName}
              {overdue ? <span className="tk-overdue-tag"> · overdue</span> : null}
            </span>
            {props.Url ? (
              <a
                className="tk-card-link"
                href={props.Url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
              >
                GitHub
              </a>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  const columnTemplate = (props: { headerText: string; keyField: string }) => {
    const status = props.keyField as TicketStatus;
    const count = tickets.filter((t) => t.Status === status).length;
    const limit = WIP_LIMITS[status];
    const over = limit !== undefined && count > limit;
    return (
      <div className="tk-col-header">
        <span className="tk-col-title">{props.headerText}</span>
        <span className={"tk-col-count" + (over ? " tk-over" : "")}>
          {limit !== undefined ? `${count}/${limit}` : count}
        </span>
      </div>
    );
  };

  const tooltipTemplate = (props: Ticket) => (
    <div className="tk-tooltip">
      <strong>{props.Id} · {props.Title}</strong>
      <div>{props.Type} · {props.Priority} priority</div>
      <div>Assignee: {props.AssigneeName || "Unassigned"}</div>
      <div>Due: {props.DueDate ? formatDue(props.DueDate) : "No due date"}{props.DueDate && isOverdue(props.DueDate) ? " (overdue)" : ""}</div>
    </div>
  );

  const onCardRendered = (args: CardRenderedEventArgs) => {
    const card = tickets.find((t) => t.Id === args.data?.Id);
    if (!card) return;
    const element = args.element as HTMLElement;
    element.setAttribute("tabindex", "0");
    element.setAttribute("role", "button");
    element.setAttribute("aria-label", [card.Id, card.Title, card.Status, card.Priority + " priority"].join(", "));
  };

  const onCardClick = (args: CardClickEventArgs) => {
    args.cancel = true;
    returnFocus.current = document.activeElement as HTMLElement | null;
    setDetailSaveError("");
    setSelected(args.data as Ticket);
  };

  const persistChange = useCallback(
    async (changed: Ticket[]) => {
      try {
        for (const c of changed) {
          const merged = { ...(tickets.find((t) => t.Id === c.Id) as Ticket), ...c };
          await dataSource.updateTicket(merged);
        }
        setNotice(`Moved ${changed.map((c) => `${c.Id} → ${c.Status}`).join(", ")}.`);
        await reloadTickets();
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "Could not update the GitHub issue.");
        await reloadTickets();
      }
    },
    [dataSource, tickets, reloadTickets],
  );

  const onActionComplete = (args: ActionEventArgs) => {
    const changed = (args.changedRecords ?? []) as Ticket[];
    if (!changed.length) return;
    setTickets((prev) =>
      prev.map((t) => {
        const c = changed.find((x) => x.Id === t.Id);
        return c ? { ...t, ...c } : t;
      }),
    );
    setNotice(`Saving ${changed.map((c) => `${c.Id} → ${c.Status}`).join(", ")}…`);
    void persistChange(changed);
  };

  const onApplyBoardAction = useCallback(
    async (action: BoardActionProposal) => {
      const prev = tickets;
      const next = applyBoardAction(prev, action);
      setTickets(next);
      try {
        for (const t of next) {
          if (!prev.find((p) => p.Id === t.Id)) {
            if (!dataSource.createTicket) {
              throw new Error("Creating tickets is not available.");
            }
            const created = await dataSource.createTicket({
              ...t,
              Body: (action.payload as { body?: string }).body || t.Body || "",
            });
            setTickets((current) => current.map((row) => (row.Id === t.Id ? created : row)));
          } else if (prev.find((p) => p.Id === t.Id && p.Status !== t.Status)) {
            await dataSource.updateTicket(t);
          }
        }
        setNotice(`Saved approved action: ${action.summary}`);
        await reloadTickets();
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not save the approved board change.";
        setNotice(message);
        await reloadTickets();
        throw err instanceof Error ? err : new Error(message);
      }
    },
    [dataSource, reloadTickets, tickets],
  );

  const openTicketFromKanban = (data: Record<string, unknown> | undefined, edit: boolean) => {
    const ticket = tickets.find((t) => t.Id === data?.Id);
    if (!ticket) return false;
    if (edit) {
      setEditing(ticket);
      setDraftTitle(ticket.Title);
      setDraftNote(ticket.Body || "");
      setDraftType(ticket.Type);
      setDraftAssignee(ticket.AssigneeName === "Unassigned" ? "" : ticket.AssigneeName);
      setDraftDue(ticket.DueDate || "");
      setEditorError("");
      setSelected(ticket);
      setEditorOpen(true);
    } else {
      setSelected(ticket);
    }
    return true;
  };

  const onCardDoubleClick = (args: CardClickEventArgs) => {
    args.cancel = true;
    openTicketFromKanban(args.data as Record<string, unknown>, true);
  };

  // Use the portal's ticket editor instead of a second, built-in editing dialog.
  const onDialogOpen = (args: DialogEventArgs) => {
    args.cancel = true;
    if (!openTicketFromKanban(args.data, true)) {
      setEditing(null);
      setDraftTitle("");
      setDraftNote("");
      setDraftType("Story");
      setDraftAssignee("");
      setDraftDue("");
      setEditorError("");
      setEditorOpen(true);
    }
  };

  const onActionBegin = (args: ActionEventArgs) => {
    const changed = (args.changedRecords ?? []) as Ticket[];
    for (const c of changed) {
      if (!c.Status || !STATUSES.includes(c.Status)) continue;
      const current = tickets.find((t) => t.Id === c.Id);
      if (!current || current.Status === c.Status) continue;
      const limit = WIP_LIMITS[c.Status];
      if (limit !== undefined && tickets.filter((t) => t.Status === c.Status).length >= limit) {
        setNotice([c.Status, "is at its WIP limit of", String(limit) + ".", "Finish or move another ticket first."].join(" "));
        (args as ActionEventArgs & { cancel?: boolean }).cancel = true;
        return;
      }
    }
  };

  const onActionFailure = () => {
    setNotice("The board couldn't complete that action. Try again.");
  };

  const openCreate = () => {
    setEditing(null);
    setDraftTitle("");
    setDraftNote("");
    setDraftType("Story");
    setDraftAssignee("");
    setDraftDue("");
    setEditorError("");
    setEditorOpen(true);
  };

  const openEdit = (ticket: Ticket) => {
    setEditing(ticket);
    setDraftTitle(ticket.Title);
    setDraftNote(ticket.Body || "");
    setDraftType(ticket.Type);
    setDraftAssignee(ticket.AssigneeName === "Unassigned" ? "" : ticket.AssigneeName);
    setDraftDue(ticket.DueDate || "");
    setEditorError("");
    setEditorOpen(true);
  };

  const saveTicketForm = async () => {
    if (!draftTitle.trim() || saving) return;
    const login = draftAssignee.trim();
    if (login && !ASSIGNEE_RE.test(login)) {
      setEditorError("Assignee must be a GitHub username, or leave it blank.");
      return;
    }
    const assignment = {
      Assignee: login ? loginInitials(login) : "UA",
      AssigneeName: login || "Unassigned",
      DueDate: draftDue,
    };
    setSaving(true);
    setEditorError("");
    try {
    if (editing) {
      const updated = { ...editing, Title: draftTitle.trim(), Body: draftNote, ...assignment };
      setTickets((prev) => prev.map((t) => (t.Id === editing.Id ? updated : t)));
      const saved = await dataSource.updateTicket(updated, { includeAssignment: true });
      setTickets((prev) => prev.map((t) => (t.Id === editing.Id ? saved : t)));
      setSelected(saved);
      setNotice("Updated " + saved.Id + ".");
    } else {
      const draft: Ticket = {
        Id: "new",
        Title: draftTitle.trim(),
        Type: draftType,
        Status: "Triage",
        Priority: "Medium",
        ...assignment,
        Body: draftNote,
      };
      if (!dataSource.createTicket) {
        setNotice("Creating tickets is not available.");
        return;
      }
      const created = await dataSource.createTicket(draft);
      setTickets((prev) => [...prev.filter((t) => t.Id !== created.Id), created]);
      setNotice("Created " + created.Id + ".");
    }
    setEditorOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save the ticket.";
      setEditorError(message);
      setNotice(message);
      if (editing) {
        setTickets((prev) => prev.map((t) => (t.Id === editing.Id ? editing : t)));
      }
    } finally {
      setSaving(false);
    }
  };


  const closeDetail = () => {
    setSelected(null);
    const target = returnFocus.current;
    returnFocus.current = null;
    if (target && document.contains(target)) {
      window.setTimeout(() => target.focus(), 0);
    }
  };

  const askCodeBuddy = (ticket: Ticket) => {
    // Open a dedicated temporary chat for this ticket; the main side panel is untouched.
    setTicketChat(ticket);
  };

  const approveProposal = async (proposal: TicketProposal): Promise<boolean> => {
    const ticket = ticketChat;
    if (!ticket) return false;
    try {
      const patch: TicketDetailPatch = {};
      if (proposal.status && proposal.status !== ticket.Status) patch.Status = proposal.status;
      if (proposal.priority && proposal.priority !== ticket.Priority) patch.Priority = proposal.priority;
      if (proposal.assignee && proposal.assignee !== ticket.AssigneeName) patch.AssigneeName = proposal.assignee;
      if (proposal.dueDate && proposal.dueDate !== ticket.DueDate) patch.DueDate = proposal.dueDate;
      if (Object.keys(patch).length) {
        if (dataSource.patchTicket) {
          await dataSource.patchTicket(ticket, patch);
        } else {
          await dataSource.updateTicket({ ...ticket, ...patch }, { includeAssignment: true });
        }
      }
      if (proposal.notes) {
        if (!dataSource.addComment) throw new Error("Adding comments is not available.");
        await dataSource.addComment(ticket, "**CodeBuddy proposal (approved by staff):**\n\n" + proposal.notes);
      }
      setNotice("Saved the approved CodeBuddy change to " + ticket.Id + ".");
      await reloadTickets();
      setDetailVersion((v) => v + 1);
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not save the approved change.");
      await reloadTickets();
      setDetailVersion((v) => v + 1);
      return false;
    }
  };

  const closeTicketChat = () => {
    setTicketChat(null);
    setDetailVersion((v) => v + 1);
  };

  const scheduleTicket = async (ticket: Ticket, patch: SchedulePatch): Promise<boolean> => {
    try {
      let saved: Ticket;
      if (dataSource.patchTicket) {
        saved = await dataSource.patchTicket(ticket, patch);
      } else {
        saved = await dataSource.updateTicket({ ...ticket, ...patch }, { includeAssignment: true });
      }
      const merged: Ticket = {
        ...ticket,
        ...saved,
        DueDate: patch.DueDate !== undefined ? saved.DueDate || patch.DueDate : saved.DueDate || ticket.DueDate,
      };
      if (patch.AssigneeName !== undefined) {
        const login = patch.AssigneeName === "Unassigned" ? "" : patch.AssigneeName;
        merged.Assignee = login ? loginInitials(login) : "UA";
        merged.AssigneeName = login || "Unassigned";
      }
      setTickets((prev) => prev.map((t) => (t.Id === ticket.Id ? merged : t)));
      setSelected((cur) => (cur && cur.Id === ticket.Id ? merged : cur));
      await reloadTickets();
      setDetailVersion((v) => v + 1);
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not save the ticket.");
      await reloadTickets();
      return false;
    }
  };

  const saveCalendarTicket = async (
    ticket: Ticket,
    patch: import("../tickets/dataSource").TicketPatch,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      if (dataSource.patchTicket) {
        await dataSource.patchTicket(ticket, patch);
      } else {
        await dataSource.updateTicket({ ...ticket, ...patch }, { includeAssignment: true });
      }
      setNotice("Updated " + ticket.Id + ".");
      await reloadTickets();
      setDetailVersion((v) => v + 1);
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : "Could not save the ticket.";
      setNotice(error);
      await reloadTickets();
      return { ok: false, error };
    }
  };

  const createCalendarTicket = async (draft: {
    Title: string;
    Type: Ticket["Type"];
    Status: Ticket["Status"];
    Priority: Ticket["Priority"];
    AssigneeName: string;
    DueDate: string;
    Labels: string[];
    Body: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!dataSource.createTicket) {
      return { ok: false, error: "Creating issues is not supported by this data source." };
    }
    try {
      const login = draft.AssigneeName === "Unassigned" ? "" : draft.AssigneeName;
      const created = await dataSource.createTicket({
        Id: "NEW",
        Title: draft.Title,
        Type: draft.Type,
        Status: draft.Status,
        Priority: draft.Priority,
        Assignee: login ? loginInitials(login) : "UA",
        AssigneeName: login || "Unassigned",
        DueDate: draft.DueDate,
        Labels: draft.Labels,
        Body: draft.Body,
      });
      setNotice("Created " + created.Id + ".");
      await reloadTickets();
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : "Could not create the ticket.";
      setNotice(error);
      return { ok: false, error };
    }
  };

  const closeCalendarTicket = async (ticket: Ticket): Promise<{ ok: boolean; error?: string }> => {
    try {
      if (dataSource.patchTicket) {
        await dataSource.patchTicket(ticket, { State: "closed" });
      } else {
        return { ok: false, error: "Closing issues is not supported by this data source." };
      }
      setTickets((prev) => prev.filter((t) => t.Id !== ticket.Id));
      setSelected((cur) => (cur && cur.Id === ticket.Id ? null : cur));
      setNotice("Closed " + ticket.Id + " on GitHub.");
      await reloadTickets();
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : "Could not close the issue.";
      setNotice(error);
      await reloadTickets();
      return { ok: false, error };
    }
  };

  const patchSelected = async (patch: TicketDetailPatch): Promise<boolean> => {
    if (!selected || detailSaving) return false;
    const before = selected;
    const optimistic: Ticket = { ...selected, ...patch };
    if (patch.AssigneeName !== undefined) {
      const login = patch.AssigneeName === "Unassigned" ? "" : patch.AssigneeName;
      optimistic.Assignee = login ? loginInitials(login) : "UA";
      optimistic.AssigneeName = login || "Unassigned";
    }
    setDetailSaving(true);
    setDetailSaveError("");
    setTickets((prev) => prev.map((t) => (t.Id === before.Id ? optimistic : t)));
    setSelected(optimistic);
    try {
      let saved: Ticket;
      if (dataSource.patchTicket) {
        saved = await dataSource.patchTicket(before, patch);
      } else {
        saved = await dataSource.updateTicket(optimistic, { includeAssignment: true });
      }
      // The PATCH response may omit Project fields it did not touch; keep known values.
      const merged: Ticket = {
        ...optimistic,
        ...saved,
        Priority: patch.Priority ?? saved.Priority ?? optimistic.Priority,
        DueDate: patch.DueDate !== undefined ? saved.DueDate || patch.DueDate : saved.DueDate || optimistic.DueDate,
      };
      setTickets((prev) => prev.map((t) => (t.Id === before.Id ? merged : t)));
      setSelected((cur) => (cur && cur.Id === before.Id ? merged : cur));
      setNotice("Updated " + merged.Id + ".");
      await reloadTickets();
      setDetailVersion((v) => v + 1);
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save the ticket.";
      setDetailSaveError(message);
      setTickets((prev) => prev.map((t) => (t.Id === before.Id ? before : t)));
      setSelected((cur) => (cur && cur.Id === before.Id ? before : cur));
      return false;
    } finally {
      setDetailSaving(false);
    }
  };

  useEffect(() => {
    if (!editorOpen && !selected) return;
    if (ticketChat) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Let the Inline AI Assist popup handle its own Escape first.
      const target = event.target as HTMLElement | null;
      if (target?.closest(".tk-inline-ai-wrap, .e-inline-ai")) return;
      if (editorOpen) setEditorOpen(false);
      else closeDetail();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [editorOpen, selected, ticketChat]);

  return (
    <div className={"tk-layout" + (assistOpen ? "" : " tk-assist-collapsed")}>
      <div className="tk-board">
        <header className="tk-head">
          <div className="tk-head-text">
            <h2>Ticket board</h2>
            <p>
              {tickets.length} {tickets.length === 1 ? "ticket" : "tickets"} · loaded from{" "}
              <a href={GITHUB_ISSUES_URL}>GitHub Issues</a>
            </p>
          </div>
          <div className="tk-head-actions">
            <div className="tc-view-switch" role="group" aria-label="Ticket view">
              <button type="button" aria-pressed={view === "board"} onClick={() => chooseView("board")}>Board</button>
              <button type="button" aria-pressed={view === "calendar"} onClick={() => chooseView("calendar")}>Calendar</button>
              <button type="button" aria-pressed={view === "cohort"} onClick={() => chooseView("cohort")}>Cohort schedule</button>
            </div>
            <ButtonComponent
              cssClass="e-primary tk-btn-lg"
              iconCss="e-icons e-plus"
              content="New ticket"
              onClick={openCreate}
            />
            <ButtonComponent
              cssClass={"e-outline tk-btn-lg tk-assist-toggle" + (assistOpen ? " e-active" : "")}
              content={assistOpen ? "Hide CodeBuddy" : "CodeBuddy"}
              aria-pressed={assistOpen ? "true" : "false"}
              aria-controls="aico-codebuddy-panel"
              onClick={toggleAssist}
            />
          </div>
        </header>

      {tickets.length === 0 ? (
        <section className="tk-empty" aria-labelledby="tk-empty-title">
          <span className="tk-empty-icon" aria-hidden="true">▦</span>
          <h3 id="tk-empty-title">No tickets on the board yet</h3>
          <p>
            Create the first ticket, or ask CodeBuddy to draft one. Open issues from GitHub appear
            here after staff sign-in. GitHub stays the official record.
          </p>
          <div className="tk-empty-actions">
            <ButtonComponent cssClass="e-primary" content="Create the first ticket" onClick={openCreate} />
            <a className="tk-empty-link" href={GITHUB_ISSUES_URL}>
              Open GitHub Issues
            </a>
          </div>
        </section>
      ) : null}

        <div className="tk-toolbar" role="group" aria-label="Find tickets">
          <input
            aria-label="Search tickets"
            placeholder="Search ID, title, type…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select aria-label="Filter by priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option>All</option>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          {search || priority !== "All" ? (
            <>
              <span className="tk-filter-count" role="status">
                {visible.length} of {tickets.length} shown
              </span>
              <ButtonComponent
                cssClass="e-flat e-small"
                content="Clear filters"
                onClick={() => {
                  setSearch("");
                  setPriority("All");
                }}
              />
            </>
          ) : null}
        </div>

        {notice ? (
          <div role="status" className="tk-status">
            {notice}
          </div>
        ) : null}

        {view === "cohort" ? (
          <CohortSchedule getAuthHeaders={getAuthHeaders} />
        ) : view === "calendar" ? (
          <TicketCalendar
            tickets={visible}
            assignees={knownAssignees}
            writesEnabled={dataSource.writesEnabled !== false}
            onOpenTicket={(ticket) => {
              returnFocus.current = document.activeElement as HTMLElement | null;
              setDetailSaveError("");
              setSelected(ticket);
            }}
            onSchedule={scheduleTicket}
            onSaveTicket={saveCalendarTicket}
            onCreateTicket={createCalendarTicket}
            onCloseTicket={closeCalendarTicket}
            onRefresh={reloadTickets}
          />
        ) : (
        <div
          className="tk-kanban"
          role="region"
          aria-label="Ticket Kanban board"
          aria-describedby="tk-keyboard-help"
        >
        <p id="tk-keyboard-help" className="tk-sr-only">
          Use Tab to move through tickets. Press Enter to view a ticket.
        </p>
        <KanbanComponent
          id="aico-tickets"
          cssClass="tk-kanban-control"
          keyField="Status"
          width="100%"
          height="auto"
          cardHeight="auto"
          dataSource={visible as unknown as Record<string, unknown>[]}
          allowDragAndDrop
          allowColumnDragAndDrop={false}
          allowKeyboard
          enableHtmlSanitizer
          showEmptyColumn
          constraintType="Column"
          cardSettings={{
            headerField: "Id",
            contentField: "Title",
            template: cardTemplate,
            selectionType: "Single",
            showHeader: false,
          }}
          enableTooltip
          tooltipTemplate={tooltipTemplate}
          dialogSettings={{
            model: {
              isModal: true,
              closeOnEscape: true,
              showCloseIcon: true,
              width: "560px",
            },
          }}
          cardClick={onCardClick}
          cardDoubleClick={onCardDoubleClick}
          dialogOpen={onDialogOpen}
          cardRendered={onCardRendered}
          actionBegin={onActionBegin}
          actionComplete={onActionComplete}
          actionFailure={onActionFailure}
        >
          <ColumnsDirective>
            {STATUSES.map((s) => (
              <ColumnDirective
                key={s}
                headerText={s}
                keyField={s}
                template={columnTemplate}
                minCount={0}
                maxCount={WIP_LIMITS[s]}
                showItemCount={false}
                showAddButton={false}
                allowDrag
                allowDrop
              />
            ))}
          </ColumnsDirective>
        </KanbanComponent>
        </div>
        )}

        {selected && !editorOpen && !ticketChat ? (
          <TicketDetail
            ticket={selected}
            tickets={tickets}
            detail={detail && detail.number === selected.GitHubIssue ? detail : null}
            detailLoading={detailLoading}
            detailError={detailError}
            assignees={knownAssignees}
            saving={detailSaving}
            saveError={detailSaveError}
            onPatch={patchSelected}
            onAskCodeBuddy={() => askCodeBuddy(selected)}
            onEdit={() => openEdit(selected)}
            onClose={closeDetail}
            onOpenTicket={(number) => {
              const next = tickets.find((t) => t.GitHubIssue === number);
              if (next) {
                setDetailSaveError("");
                setSelected(next);
              }
            }}
          />
        ) : null}

        {editorOpen ? (
          <aside className="tk-modal" role="dialog" aria-modal="true" aria-labelledby="tk-modal-title">
            <h3 id="tk-modal-title">{editing ? `Edit ${editing.Id}` : "New ticket"}</h3>
            <label>
              Title
              <input
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && draftTitle.trim()) {
                    e.preventDefault();
                    void saveTicketForm();
                  }
                }}
                maxLength={500}
                required
                autoFocus
              />
            </label>
            {!editing ? (
              <label>
                Type
                <select value={draftType} onChange={(e) => setDraftType(e.target.value as TicketType)}>
                  {CREATE_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              Assignee
              <input
                aria-label="Assignee GitHub username"
                placeholder="GitHub username"
                list="aico-assignees"
                value={draftAssignee}
                onChange={(e) => setDraftAssignee(e.target.value)}
                maxLength={39}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
              <datalist id="aico-assignees">
                {knownAssignees.map((login) => (
                  <option key={login} value={login} />
                ))}
              </datalist>
            </label>
            <label>
              Due date
              <input
                aria-label="Due date"
                type="date"
                value={draftDue}
                onChange={(e) => setDraftDue(e.target.value)}
              />
            </label>
            <TicketNoteEditor
              value={draftNote}
              onChange={setDraftNote}
              getAuthHeaders={getAuthHeaders}
              authEnabled={authEnabled}
            />
            {editorError ? (
              <p className="tk-editor-error" role="alert">
                {editorError}
              </p>
            ) : null}
            <div className="tk-modal-actions">
              <ButtonComponent cssClass="e-outline" content="Cancel" disabled={saving} onClick={() => setEditorOpen(false)} />
              <ButtonComponent
                cssClass="e-primary"
                content={saving ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create ticket"}
                disabled={!draftTitle.trim() || saving}
                onClick={() => void saveTicketForm()}
              />
            </div>
          </aside>
        ) : null}
      </div>

      {ticketChat ? (
        <TicketCodeBuddyDialog
          ticket={tickets.find((t) => t.Id === ticketChat.Id) ?? ticketChat}
          detail={detail && detail.number === ticketChat.GitHubIssue ? detail : null}
          getAuthHeaders={getAuthHeaders}
          authEnabled={authEnabled}
          onApprove={approveProposal}
          onClose={closeTicketChat}
        />
      ) : null}

      <div id="aico-codebuddy-panel" className="tk-assist-slot" hidden={!assistOpen}>
        <CodeBuddyAssistPanel
          tickets={tickets}
          selectedTicket={discussing ?? selected}
          discussingTicket={discussing}
          ticketDetail={discussing && detail && detail.number === discussing.GitHubIssue ? detail : null}
          onClearDiscussion={() => setDiscussing(null)}
          getAuthHeaders={getAuthHeaders}
          authEnabled={authEnabled}
          onApplyBoardAction={onApplyBoardAction}
          onCollapse={toggleAssist}
        />
      </div>
    </div>
  );
}