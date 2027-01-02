import { useEffect, useId, useRef, useState } from "react";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import Markdown from "./Markdown";
import { formatDue, isOverdue } from "../tickets/dueDate";
import { PRIORITIES, STATUSES, WIP_LIMITS } from "../tickets/types";
import type { Ticket, TicketPriority, TicketStatus } from "../tickets/types";
import type { TicketDetail as TicketDetailData } from "../tickets/dataSource";

export interface TicketDetailPatch {
  Status?: TicketStatus;
  Priority?: TicketPriority;
  AssigneeName?: string;
  DueDate?: string;
}

export interface TicketDetailProps {
  ticket: Ticket;
  tickets: Ticket[];
  detail: TicketDetailData | null;
  detailLoading: boolean;
  detailError: string;
  assignees: string[];
  saving: boolean;
  saveError: string;
  onPatch: (patch: TicketDetailPatch) => Promise<boolean>;
  onAskCodeBuddy: () => void;
  onEdit: () => void;
  onClose: () => void;
  onOpenTicket: (number: number) => void;
}

const ASSIGNEE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const ISSUES_URL = "https://github.com/codeplatoon-devops/aico-transformation/issues";

function formatWhen(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function loginOf(ticket: Ticket): string {
  return !ticket.AssigneeName || ticket.AssigneeName === "Unassigned" ? "" : ticket.AssigneeName;
}

export default function TicketDetail({
  ticket,
  tickets,
  detail,
  detailLoading,
  detailError,
  assignees,
  saving,
  saveError,
  onPatch,
  onAskCodeBuddy,
  onEdit,
  onClose,
  onOpenTicket,
}: TicketDetailProps) {
  const id = useId();
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [assigneeDraft, setAssigneeDraft] = useState(loginOf(ticket));
  const [assigneeError, setAssigneeError] = useState("");
  const [savedNote, setSavedNote] = useState("");

  useEffect(() => {
    setAssigneeDraft(loginOf(ticket));
    setAssigneeError("");
  }, [ticket.Id, ticket.AssigneeName]);

  // Move focus into the dialog when it opens or shows another ticket.
  useEffect(() => {
    closeRef.current?.focus();
  }, [ticket.Id]);

  const commitAssignee = async () => {
    const login = assigneeDraft.trim().replace(/^@/, "");
    if (login === loginOf(ticket)) {
      setAssigneeError("");
      return;
    }
    if (login && !ASSIGNEE_RE.test(login)) {
      setAssigneeError("Use a GitHub username, or leave it blank to unassign.");
      return;
    }
    setAssigneeError("");
    const ok = await onPatch({ AssigneeName: login || "Unassigned" });
    if (ok) setSavedNote("Assignee saved.");
  };

  const changeStatus = async (status: TicketStatus) => {
    if (status === ticket.Status) return;
    const limit = WIP_LIMITS[status];
    if (limit !== undefined && tickets.filter((t) => t.Status === status && t.Id !== ticket.Id).length >= limit) {
      setSavedNote("");
      setAssigneeError("");
      await Promise.resolve();
      setStatusNote(status + " is at its WIP limit of " + limit + ". Finish or move another ticket first.");
      return;
    }
    setStatusNote("");
    const ok = await onPatch({ Status: status });
    if (ok) setSavedNote("Status saved.");
  };
  const [statusNote, setStatusNote] = useState("");

  const labels = (detail?.labels ?? ticket.Labels ?? []).filter(Boolean);
  const body = detail ? detail.body : ticket.Body || "";
  const overdue = Boolean(ticket.DueDate) && ticket.Status !== "Done" && isOverdue(ticket.DueDate);
  const comments = detail?.comments ?? [];
  const commentCount = detail?.commentCount ?? comments.length;
  const linked = detail?.linked ?? [];
  const issueUrl = ticket.Url || (ticket.GitHubIssue ? ISSUES_URL + "/" + ticket.GitHubIssue : ISSUES_URL);

  return (
    <section
      ref={panelRef}
      className="tk-side tk-detail"
      role="dialog"
      aria-modal="true"
      aria-labelledby={id + "-title"}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const root = panelRef.current;
        if (!root) return;
        const focusable = Array.from(
          root.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div className="tk-side-head">
        <span className="tk-card-id">{ticket.GitHubIssue ? "#" + ticket.GitHubIssue : ticket.Id}</span>
        <span className="tk-type">{ticket.Type}</span>
        {detail?.state ? (
          <span className={"tk-detail-state" + (detail.state === "closed" ? " tk-detail-state-closed" : "")}>
            {detail.state === "closed" ? "Closed" : "Open"}
          </span>
        ) : null}
        <button ref={closeRef} type="button" aria-label="Close ticket details" onClick={onClose}>
          ×
        </button>
      </div>
      <h3 id={id + "-title"}>{ticket.Title}</h3>
      {detail?.author || detail?.createdAt ? (
        <p className="tk-detail-meta">
          {detail.author ? "Opened by " + detail.author : "Opened"}
          {detail.createdAt ? " on " + formatWhen(detail.createdAt) : ""}
          {detail.updatedAt ? " · Updated " + formatWhen(detail.updatedAt) : ""}
          {detail.milestone ? " · Milestone: " + detail.milestone : ""}
        </p>
      ) : null}

      <div className="tk-detail-actions">
        <ButtonComponent
          cssClass="e-primary tk-detail-ask"
          content="✦ Ask CodeBuddy about this ticket"
          onClick={onAskCodeBuddy}
        />
        <ButtonComponent cssClass="e-outline" content="Edit title / notes" onClick={onEdit} />
        <a className="tk-detail-gh" href={issueUrl} target="_blank" rel="noreferrer">
          Open on GitHub
        </a>
      </div>

      <div className="tk-detail-fields" role="group" aria-label="Ticket fields">
        <label htmlFor={id + "-status"}>
          Status
          <select
            id={id + "-status"}
            value={ticket.Status}
            disabled={saving}
            onChange={(e) => void changeStatus(e.target.value as TicketStatus)}
          >
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label htmlFor={id + "-priority"}>
          Priority
          <select
            id={id + "-priority"}
            value={ticket.Priority}
            disabled={saving}
            onChange={(e) => {
              const next = e.target.value as TicketPriority;
              if (next !== ticket.Priority) {
                void onPatch({ Priority: next }).then((ok) => ok && setSavedNote("Priority saved."));
              }
            }}
          >
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label htmlFor={id + "-assignee"}>
          Assignee
          <input
            id={id + "-assignee"}
            list={id + "-assignees"}
            value={assigneeDraft}
            placeholder="GitHub username"
            maxLength={39}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={saving}
            aria-invalid={assigneeError ? "true" : undefined}
            aria-describedby={assigneeError ? id + "-assignee-error" : undefined}
            onChange={(e) => {
              setAssigneeDraft(e.target.value);
              setAssigneeError("");
            }}
            onBlur={() => void commitAssignee()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void commitAssignee();
              }
            }}
          />
          <datalist id={id + "-assignees"}>
            {assignees.map((login) => (
              <option key={login} value={login} />
            ))}
          </datalist>
        </label>
        <label htmlFor={id + "-due"}>
          Due
          <span className="tk-detail-due">
            <input
              id={id + "-due"}
              type="date"
              value={ticket.DueDate || ""}
              disabled={saving}
              onChange={(e) => {
                const next = e.target.value;
                if (next !== (ticket.DueDate || "")) {
                  void onPatch({ DueDate: next }).then((ok) => ok && setSavedNote(next ? "Due date saved." : "Due date cleared."));
                }
              }}
            />
            {ticket.DueDate ? (
              <button
                type="button"
                className="tk-detail-clear"
                disabled={saving}
                onClick={() => void onPatch({ DueDate: "" }).then((ok) => ok && setSavedNote("Due date cleared."))}
              >
                Clear
              </button>
            ) : null}
          </span>
        </label>
      </div>
      <p className="tk-detail-duehint">
        {ticket.DueDate ? (
          <span className={overdue ? "tk-due-overdue" : undefined}>
            Due {formatDue(ticket.DueDate)}
            {overdue ? " · overdue" : ""}
          </span>
        ) : (
          "No due date"
        )}
        {" · Changes save to GitHub right away."}
      </p>
      {assigneeError ? (
        <p id={id + "-assignee-error"} className="tk-editor-error" role="alert">
          {assigneeError}
        </p>
      ) : null}
      {statusNote ? (
        <p className="tk-editor-error" role="alert">
          {statusNote}
        </p>
      ) : null}
      {saveError ? (
        <p className="tk-editor-error" role="alert">
          {saveError}
        </p>
      ) : null}
      <p className="tk-detail-saved" role="status" aria-live="polite">
        {saving ? "Saving…" : saveError ? "" : savedNote}
      </p>

      <section className="tk-detail-section" aria-labelledby={id + "-labels"}>
        <h4 id={id + "-labels"}>Labels</h4>
        {labels.length ? (
          <ul className="tk-detail-labels">
            {labels.map((label) => (
              <li key={label} className="tk-label">
                {label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="tk-detail-empty">No labels</p>
        )}
      </section>

      <section className="tk-detail-section" aria-labelledby={id + "-desc"}>
        <h4 id={id + "-desc"}>Description</h4>
        {detailLoading && !detail ? <p className="tk-detail-empty">Loading from GitHub…</p> : null}
        {body.trim() ? <Markdown source={body} /> : !detailLoading ? <p className="tk-detail-empty">No description.</p> : null}
      </section>

      <section className="tk-detail-section" aria-labelledby={id + "-links"}>
        <h4 id={id + "-links"}>Linked issues</h4>
        {linked.length ? (
          <ul className="tk-detail-linked">
            {linked.map((link) => {
              const onBoard = tickets.some((t) => t.GitHubIssue === link.number);
              return (
                <li key={link.number}>
                  <span className="tk-detail-relation">{link.relation}</span>
                  {onBoard ? (
                    <button type="button" className="tk-detail-linkbtn" onClick={() => onOpenTicket(link.number)}>
                      #{link.number} {link.title}
                    </button>
                  ) : (
                    <a href={link.url || ISSUES_URL + "/" + link.number} target="_blank" rel="noreferrer">
                      #{link.number} {link.title}
                    </a>
                  )}
                  {link.state === "closed" ? <span className="tk-detail-state tk-detail-state-closed">Closed</span> : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="tk-detail-empty">{detailLoading ? "Loading…" : "No linked issues."}</p>
        )}
      </section>

      <section className="tk-detail-section" aria-labelledby={id + "-comments"}>
        <h4 id={id + "-comments"}>
          Comments{commentCount ? " (" + commentCount + ")" : ""}
        </h4>
        {detailError ? (
          <p className="tk-detail-empty" role="alert">
            {detailError}
          </p>
        ) : null}
        {comments.length ? (
          <ol className="tk-detail-comments">
            {comments.map((c) => (
              <li key={c.id ?? c.url}>
                <p className="tk-detail-comment-head">
                  <strong>{c.author}</strong>
                  {c.createdAt ? <span> · {formatWhen(c.createdAt)}</span> : null}
                  {c.url ? (
                    <a href={c.url} target="_blank" rel="noreferrer" aria-label={"Open " + c.author + "'s comment on GitHub"}>
                      GitHub
                    </a>
                  ) : null}
                </p>
                <Markdown source={c.body} />
              </li>
            ))}
          </ol>
        ) : !detailLoading && !detailError ? (
          <p className="tk-detail-empty">No comments yet.</p>
        ) : null}
        {commentCount > comments.length ? (
          <a href={issueUrl + "#issuecomment-new"} target="_blank" rel="noreferrer">
            See all {commentCount} comments on GitHub
          </a>
        ) : commentCount ? (
          <a href={issueUrl} target="_blank" rel="noreferrer">
            See {commentCount === 1 ? "the comment" : "all comments"} on GitHub
          </a>
        ) : null}
      </section>
    </section>
  );
}
