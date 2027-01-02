import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PRIORITIES, STATUSES, type Ticket, type TicketPriority, type TicketStatus, type TicketType } from "../tickets/types";
import type { TicketPatch } from "../tickets/dataSource";
import { customLabelsOnly, parseLabelInput } from "./schedulerConfig";

const TYPES: TicketType[] = ["Task", "Story", "Bug", "Chore", "Epic"];

export type TicketEditorRequest =
  | { mode: "edit"; ticket: Ticket; confirmClose?: boolean }
  | { mode: "create"; dueDate: string; assigneeName?: string; initialTitle?: string };

export interface TicketCalendarEditorProps {
  request: TicketEditorRequest;
  assignees: string[];
  writesEnabled: boolean;
  onClose: () => void;
  onOpenFullTicket: (ticket: Ticket) => void;
  onSaveTicket: (ticket: Ticket, patch: TicketPatch) => Promise<{ ok: boolean; error?: string }>;
  onCreateTicket: (draft: {
    Title: string;
    Type: TicketType;
    Status: TicketStatus;
    Priority: TicketPriority;
    AssigneeName: string;
    DueDate: string;
    Labels: string[];
    Body: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCloseIssue: (ticket: Ticket) => Promise<{ ok: boolean; error?: string }>;
}

export default function TicketCalendarEditor({
  request,
  assignees,
  writesEnabled,
  onClose,
  onOpenFullTicket,
  onSaveTicket,
  onCreateTicket,
  onCloseIssue,
}: TicketCalendarEditorProps) {
  const titleId = useId();
  const isEdit = request.mode === "edit";
  const ticket = isEdit ? request.ticket : null;

  const [title, setTitle] = useState(() => (isEdit ? request.ticket.Title : request.initialTitle || ""));
  const [type, setType] = useState<TicketType>(() => (isEdit ? request.ticket.Type : "Task"));
  const [status, setStatus] = useState<TicketStatus>(() => (isEdit ? request.ticket.Status : "Triage"));
  const [priority, setPriority] = useState<TicketPriority>(() => (isEdit ? request.ticket.Priority : "Medium"));
  const [assignee, setAssignee] = useState<string>(() =>
    isEdit
      ? request.ticket.AssigneeName === "Unassigned" ? "" : request.ticket.AssigneeName
      : request.assigneeName && request.assigneeName !== "Unassigned" ? request.assigneeName : "",
  );
  const [dueDate, setDueDate] = useState<string>(() => (isEdit ? request.ticket.DueDate || "" : request.dueDate || ""));
  const [labelsInput, setLabelsInput] = useState<string>(() =>
    isEdit ? customLabelsOnly(request.ticket.Labels).join(", ") : "",
  );
  const [body, setBody] = useState<string>("");
  const [confirmingClose, setConfirmingClose] = useState<boolean>(() => Boolean(isEdit && request.confirmClose));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const assigneeOptions = useMemo(() => {
    const list = new Set<string>(assignees.filter((a) => a && a !== "Unassigned"));
    if (assignee) list.add(assignee);
    return [...list].sort((a, b) => a.localeCompare(b));
  }, [assignees, assignee]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    const focusable = dialog?.querySelector<HTMLElement>("[data-autofocus]") ??
      dialog?.querySelector<HTMLElement>("input, select, button");
    focusable?.focus();
  }, [confirmingClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]",
      ));
      if (!items.length) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (saving) dialogRef.current?.focus();
  }, [saving]);

  const parsedLabels = useMemo(() => parseLabelInput(labelsInput), [labelsInput]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    if (!writesEnabled) {
      setError("This portal is read-only; GitHub issue writes are disabled.");
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Title is required.");
      return;
    }
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      setError("Due date must be YYYY-MM-DD.");
      return;
    }
    busyRef.current = true;
    setSaving(true);
    setError("");
    try {
      if (isEdit && ticket) {
        const patch: TicketPatch = {};
        if (trimmedTitle !== ticket.Title) patch.Title = trimmedTitle;
        if (status !== ticket.Status) patch.Status = status;
        if (priority !== ticket.Priority) patch.Priority = priority;
        const currentAssignee = ticket.AssigneeName === "Unassigned" ? "" : ticket.AssigneeName;
        if (assignee !== currentAssignee) patch.AssigneeName = assignee || "Unassigned";
        if (dueDate !== (ticket.DueDate || "")) patch.DueDate = dueDate;
        const prevCustom = customLabelsOnly(ticket.Labels);
        if (JSON.stringify(parsedLabels) !== JSON.stringify(prevCustom)) patch.Labels = parsedLabels;
        if (Object.keys(patch).length === 0) {
          onClose();
          return;
        }
        const res = await onSaveTicket(ticket, patch);
        if (res.ok) onClose();
        else setError(res.error || "Could not save ticket changes.");
      } else {
        const res = await onCreateTicket({
          Title: trimmedTitle,
          Type: type,
          Status: status,
          Priority: priority,
          AssigneeName: assignee || "Unassigned",
          DueDate: dueDate,
          Labels: parsedLabels,
          Body: body.trim(),
        });
        if (res.ok) onClose();
        else setError(res.error || "Could not create GitHub issue.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the ticket.");
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const handleConfirmCloseIssue = async () => {
    if (!ticket || busyRef.current) return;
    if (!writesEnabled) {
      setError("This portal is read-only; closing issues is disabled.");
      return;
    }
    busyRef.current = true;
    setSaving(true);
    setError("");
    try {
      const res = await onCloseIssue(ticket);
      if (res.ok) onClose();
      else setError(res.error || "Could not close this issue on GitHub.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not close this issue on GitHub.");
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="ce-overlay"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busyRef.current) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ce-dialog tce-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="tce-head">
          <h2 id={titleId}>
            {isEdit && ticket
              ? confirmingClose
                ? "Close issue " + ticket.Id + "?"
                : "Edit ticket " + ticket.Id
              : "New ticket"}
          </h2>
          {isEdit && ticket ? (
            <button
              type="button"
              className="cs-btn tce-link-btn"
              disabled={saving}
              onClick={() => {
                onClose();
                onOpenFullTicket(ticket);
              }}
            >
              Open full ticket
            </button>
          ) : null}
        </div>

        {!writesEnabled ? (
          <div className="ce-error" role="alert">
            Read-only mode: this portal cannot write to GitHub Issues right now.
          </div>
        ) : null}

        {error ? (
          <div className="ce-error" role="alert">
            {error}
          </div>
        ) : null}

        {isEdit && ticket && confirmingClose ? (
          <div className="tce-confirm">
            <p>
              Close <strong>{ticket.Id} — {ticket.Title}</strong> on GitHub?
            </p>
            <p className="ce-hint">
              Closing removes this issue from the open board and calendar. You can reopen it anytime on GitHub.
            </p>
            <div className="ce-actions">
              <button
                type="button"
                className="cs-btn"
                disabled={saving}
                onClick={() => {
                  setConfirmingClose(false);
                  setError("");
                }}
              >
                Back
              </button>
              <button type="button" className="cs-btn" disabled={saving} onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="cs-btn tce-danger"
                data-autofocus
                disabled={saving || !writesEnabled}
                onClick={() => void handleConfirmCloseIssue()}
              >
                {saving ? "Closing…" : "Confirm close issue"}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)}>
            <label className="ce-field">
              <span>Title</span>
              <input
                type="text"
                data-autofocus
                value={title}
                maxLength={500}
                required
                disabled={saving || !writesEnabled}
                placeholder="Short summary of the ticket"
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            <div className="tce-grid">
              {!isEdit ? (
                <label className="ce-field">
                  <span>Type</span>
                  <select value={type} disabled={saving || !writesEnabled} onChange={(e) => setType(e.target.value as TicketType)}>
                    {TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </label>
              ) : null}

              <label className="ce-field">
                <span>Status</span>
                <select value={status} disabled={saving || !writesEnabled} onChange={(e) => setStatus(e.target.value as TicketStatus)}>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>

              <label className="ce-field">
                <span>Priority</span>
                <select value={priority} disabled={saving || !writesEnabled} onChange={(e) => setPriority(e.target.value as TicketPriority)}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </label>

              <label className="ce-field">
                <span>Assignee</span>
                <select value={assignee} disabled={saving || !writesEnabled} onChange={(e) => setAssignee(e.target.value)}>
                  <option value="">Unassigned</option>
                  {assigneeOptions.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </label>

              <label className="ce-field">
                <span>Due date</span>
                <input
                  type="date"
                  value={dueDate}
                  disabled={saving || !writesEnabled}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </label>
            </div>

            <label className="ce-field">
              <span>Labels (comma-separated)</span>
              <input
                type="text"
                value={labelsInput}
                disabled={saving || !writesEnabled}
                placeholder="e.g. scheduler, ux, enhancement"
                onChange={(e) => setLabelsInput(e.target.value)}
              />
              {parsedLabels.length > 0 ? (
                <span className="tce-chips">
                  {parsedLabels.map((l) => (
                    <span key={l} className="tce-chip">{l}</span>
                  ))}
                </span>
              ) : null}
            </label>

            {!isEdit ? (
              <label className="ce-field">
                <span>Description (optional)</span>
                <textarea
                  rows={3}
                  value={body}
                  maxLength={8000}
                  disabled={saving || !writesEnabled}
                  placeholder="Context or acceptance criteria"
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>
            ) : null}

            <div className="ce-actions tce-actions-split">
              {isEdit && ticket ? (
                <button
                  type="button"
                  className="cs-btn tce-danger-outline"
                  disabled={saving || !writesEnabled}
                  onClick={() => {
                    setConfirmingClose(true);
                    setError("");
                  }}
                >
                  Close issue
                </button>
              ) : <span />}
              <div className="tce-actions-right">
                <button type="button" className="cs-btn" disabled={saving} onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="cs-btn ce-primary" disabled={saving || !writesEnabled}>
                  {saving ? "Saving…" : isEdit ? "Save changes" : "Create issue"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
