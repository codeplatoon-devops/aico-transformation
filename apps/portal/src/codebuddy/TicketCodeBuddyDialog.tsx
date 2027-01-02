import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AIAssistViewComponent } from "@syncfusion/ej2-react-interactive-chat";
import type { PromptRequestEventArgs } from "@syncfusion/ej2-interactive-chat";
import { DialogComponent } from "@syncfusion/ej2-react-popups";
import { CodeBuddyApiError, codeBuddyErrorMessage } from "@aico/codebuddy";
import { createPortalCodeBuddyClient } from "./client";
import Markdown from "../components/Markdown";
import type { Ticket, TicketPriority, TicketStatus } from "../tickets/types";
import { PRIORITIES, STATUSES } from "../tickets/types";
import type { TicketDetail } from "../tickets/dataSource";
import "./TicketCodeBuddyDialog.css";

export interface TicketProposal {
  notes?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  assignee?: string;
  dueDate?: string;
}

export interface TicketCodeBuddyDialogProps {
  ticket: Ticket;
  detail: TicketDetail | null;
  getAuthHeaders: () => Promise<Record<string, string>>;
  authEnabled: boolean;
  /** Applies an approved proposal. Resolves true when everything saved. */
  onApprove: (proposal: TicketProposal) => Promise<boolean>;
  onClose: () => void;
}

const PROPOSAL_RE = new RegExp(String.fromCharCode(96) + "{3}ticket-proposal\\s*([\\s\\S]*?)" + String.fromCharCode(96) + "{3}", "i");
const ASSIGNEE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

export function splitProposal(text: string): { reply: string; proposal: TicketProposal | null } {
  const match = PROPOSAL_RE.exec(text);
  if (!match) return { reply: text.trim(), proposal: null };
  const reply = text.replace(PROPOSAL_RE, "").trim();
  try {
    const raw = JSON.parse(match[1].trim()) as Record<string, unknown>;
    const proposal: TicketProposal = {};
    if (typeof raw.notes === "string" && raw.notes.trim()) proposal.notes = raw.notes.trim().slice(0, 6000);
    if (typeof raw.description === "string" && raw.description.trim() && !proposal.notes) {
      proposal.notes = raw.description.trim().slice(0, 6000);
    }
    if (typeof raw.status === "string" && (STATUSES as string[]).includes(raw.status)) proposal.status = raw.status as TicketStatus;
    if (typeof raw.priority === "string" && (PRIORITIES as string[]).includes(raw.priority)) proposal.priority = raw.priority as TicketPriority;
    if (typeof raw.assignee === "string" && ASSIGNEE_RE.test(raw.assignee.trim())) proposal.assignee = raw.assignee.trim();
    if (typeof raw.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate)) proposal.dueDate = raw.dueDate;
    return { reply, proposal: Object.keys(proposal).length ? proposal : null };
  } catch {
    return { reply, proposal: null };
  }
}

export function ticketContext(ticket: Ticket, detail: TicketDetail | null): string {
  const lines = [
    "Ticket " + ticket.Id + ": " + ticket.Title,
    "Status: " + ticket.Status + " | Priority: " + ticket.Priority + " | Type: " + ticket.Type +
      " | Assignee: " + (ticket.AssigneeName || "Unassigned") + " | Due: " + (ticket.DueDate || "none"),
  ];
  const labels = detail?.labels ?? ticket.Labels ?? [];
  lines.push("Labels: " + (labels.length ? labels.join(", ") : "none"));
  const description = (detail?.body ?? ticket.Body ?? "").trim();
  lines.push("Description:\n" + (description ? description.slice(0, 2500) : "(no description)"));
  const comments = detail?.comments ?? [];
  if (comments.length) {
    lines.push(
      "Recent comments (newest first):\n" +
        comments.slice(0, 5).map((c) => "- " + c.author + ": " + c.body.replace(/\s+/g, " ").trim().slice(0, 400)).join("\n"),
    );
  }
  lines.push(
    [
      "You are helping staff with this one ticket only.",
      "When you recommend changes to the ticket, end your reply with a fenced code block named ticket-proposal containing one JSON object.",
      'Allowed keys: "notes" (Markdown notes or an updated description to add as a comment on the issue), "status" (Triage, To Do, In Progress, Review, Done), "priority" (High, Medium, Low), "assignee" (GitHub username), "dueDate" (YYYY-MM-DD).',
      "Include only the keys you recommend changing. Staff review the proposal and choose Approve or Dismiss; nothing changes until they approve.",
      "If you are only answering a question, do not include the block.",
    ].join(" "),
  );
  return lines.join("\n").slice(0, 7000);
}

const SUGGESTIONS = [
  { label: "Recommend next steps", prompt: "Recommend next steps for this ticket and propose any changes to its notes, status, or priority." },
  { label: "Draft acceptance criteria", prompt: "Draft acceptance criteria for this ticket as notes I can add." },
  { label: "Summarize this ticket", prompt: "Summarize this ticket, its description, and recent comments." },
];

export default function TicketCodeBuddyDialog({
  ticket,
  detail,
  getAuthHeaders,
  authEnabled,
  onApprove,
  onClose,
}: TicketCodeBuddyDialogProps) {
  const assistRef = useRef<AIAssistViewComponent>(null);
  const activeRef = useRef<AbortController | null>(null);
  const [proposal, setProposal] = useState<TicketProposal | null>(null);
  const [phase, setPhase] = useState<"chat" | "saving" | "done">("chat");
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const ticketRef = useRef(ticket);
  const detailRef = useRef(detail);
  ticketRef.current = ticket;
  detailRef.current = detail;

  useEffect(() => () => activeRef.current?.abort(), []);

  const onPromptRequest = useCallback(
    async (args: PromptRequestEventArgs) => {
      const writer = args.responseWriter;
      if (activeRef.current) {
        args.cancel = true;
        return;
      }
      const userPrompt = args.prompt?.trim() ?? "";
      if (!userPrompt) {
        writer?.failResponse("Enter a question or choose a suggestion.");
        return;
      }
      const api = createPortalCodeBuddyClient(getAuthHeaders, undefined);
      if (!api) {
        writer?.failResponse("CodeBuddy is not connected in this build. Contact the portal administrator.");
        return;
      }
      const controller = new AbortController();
      activeRef.current = controller;
      setError("");
      try {
        if (authEnabled) {
          try {
            await getAuthHeaders();
          } catch {
            throw new CodeBuddyApiError("unauthorized", "Sign in with staff credentials to use CodeBuddy.", 401);
          }
        }
        const history = (args.messages ?? []).map((m) => ({
          role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: m.content ?? "",
        }));
        const last = history[history.length - 1];
        if (last && last.role === "user" && last.content.includes(userPrompt)) history.pop();
        const current = ticketRef.current;
        const res = await api.advise({
          title: current.Title,
          body: ticketContext(current, detailRef.current) + "\n\nStaff message:\n" + userPrompt,
          labels: (detailRef.current?.labels ?? current.Labels ?? []).slice(0, 20),
          type: current.Type,
          status: current.Status,
          priority: current.Priority,
          intent: "chat",
          messages: history,
          stream: true,
        });
        if (controller.signal.aborted) return;
        const { reply, proposal: next } = splitProposal(res.plan || "");
        if (!reply && !next) throw new CodeBuddyApiError("server", "CodeBuddy returned an empty answer. Please try again.");
        if (next) {
          setProposal(next);
          setDismissed(false);
          setPhase("chat");
        }
        writer?.addPromptResponse(reply || "CodeBuddy proposed the changes below.", true);
      } catch (err) {
        if (controller.signal.aborted) return;
        const message = codeBuddyErrorMessage(err);
        writer?.failResponse(message);
        setError(message);
      } finally {
        if (activeRef.current === controller) activeRef.current = null;
      }
    },
    [authEnabled, getAuthHeaders],
  );

  // Guards against a second Approve (double click or Enter) before the disabled state renders.
  const savingRef = useRef(false);
  const dismissedFrom = useRef<Element | null>(null);
  // Dismiss removes the focused button, which drops focus to <body>; put it back inside the dialog so Escape still closes it.
  useEffect(() => {
    if (!dismissed || !dismissedFrom.current) return;
    dismissedFrom.current = null;
    const close = document.querySelector<HTMLButtonElement>("#aico-ticket-codebuddy .tcb-footer button:not([disabled])");
    close?.focus();
  }, [dismissed]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const approve = async () => {
    if (!proposal || phase !== "chat" || savingRef.current) return;
    savingRef.current = true;
    setPhase("saving");
    setError("");
    let ok = false;
    try {
      ok = await onApprove(proposal);
    } catch {
      ok = false;
    }
    savingRef.current = false;
    // The chat may have been closed while the save was in flight; the save itself still finishes.
    if (!mountedRef.current) return;
    if (ok) {
      setPhase("done");
    } else {
      setPhase("chat");
      setError("The approved change could not be saved completely. Check the ticket before approving again.");
    }
  };

  const id = ticket.GitHubIssue ? "#" + ticket.GitHubIssue : ticket.Id;
  const fieldRows: [string, string][] = [];
  if (proposal?.status && proposal.status !== ticket.Status) fieldRows.push(["Status", ticket.Status + " → " + proposal.status]);
  if (proposal?.priority && proposal.priority !== ticket.Priority) fieldRows.push(["Priority", ticket.Priority + " → " + proposal.priority]);
  if (proposal?.assignee && proposal.assignee !== ticket.AssigneeName) fieldRows.push(["Assignee", (ticket.AssigneeName || "Unassigned") + " → " + proposal.assignee]);
  if (proposal?.dueDate && proposal.dueDate !== ticket.DueDate) fieldRows.push(["Due", (ticket.DueDate || "No due date") + " → " + proposal.dueDate]);

  // Render through a React portal on document.body. The Syncfusion Dialog with
  // target=document.body moves its DOM outside #root; without a React portal, React's
  // delegated events never reach these buttons, so Approve, Dismiss, and Close did nothing.
  return createPortal(
    <DialogComponent
      id="aico-ticket-codebuddy"
      cssClass="tcb-dialog"
      header={"✦ CodeBuddy · Discussing " + id}
      width="min(760px, calc(100vw - 32px))"
      height="min(760px, calc(100vh - 48px))"
      isModal
      showCloseIcon
      closeOnEscape
      allowDragging={false}
      visible
      target={document.body}
      close={onClose}
      aria-label={"CodeBuddy chat about ticket " + id}
    >
      <div className="tcb-body">
        <p className="tcb-scope" role="status">
          <span className="tcb-chip">Discussing {id}</span>
          <span className="tcb-title">{ticket.Title}</span>
        </p>
        <div className="tcb-assist">
          <AIAssistViewComponent
            id="aico-ticket-codebuddy-assist"
            ref={assistRef}
            width="100%"
            height="100%"
            assistantName="CodeBuddy"
            promptRequest={onPromptRequest}
            promptSuggestions={SUGGESTIONS}
            promptSuggestionsHeader="Try asking about this ticket"
            promptPlaceholder="Ask CodeBuddy about this ticket…"
            promptMaxLength={4000}
            enableAttachments={false}
            showHeader={false}
            showDisclaimer
            disclaimerContent="CodeBuddy can make mistakes. Nothing changes on the ticket until you approve it."
          />
        </div>
        {proposal && !dismissed ? (
          <section className="tcb-proposal" aria-labelledby="tcb-proposal-title">
            <h4 id="tcb-proposal-title">Proposed change to {id}</h4>
            {fieldRows.length ? (
              <dl className="tcb-fields">
                {fieldRows.map(([name, value]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {proposal.notes ? (
              <div className="tcb-notes">
                <p className="tcb-notes-label">Notes to add as a comment</p>
                <Markdown source={proposal.notes} />
              </div>
            ) : null}
            {!fieldRows.length && !proposal.notes ? <p>CodeBuddy suggested no changes to this ticket.</p> : null}
            {error ? (
              <p className="tcb-error" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        ) : null}
        {error && (!proposal || dismissed) ? (
          <p className="tcb-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="tcb-footer">
          {proposal && !dismissed ? (
            <div className="tcb-actions">
              {phase === "done" ? (
                <>
                  <span role="status">Done. The approved change was saved to GitHub.</span>
                  <button type="button" className="tcb-btn tcb-btn-primary" onClick={onClose}>Done</button>
                </>
              ) : (
                <>
                  <button type="button"
                    className="tcb-btn tcb-btn-primary"
                    disabled={phase === "saving" || (!fieldRows.length && !proposal.notes)}
                    onClick={() => void approve()}
                  >
                    {phase === "saving" ? "Saving…" : "Approve"}
                  </button>
                  <button type="button" className="tcb-btn" disabled={phase === "saving"} onClick={(event) => { dismissedFrom.current = event.currentTarget.closest(".tcb-footer"); setDismissed(true); }}>Dismiss</button>
                </>
              )}
            </div>
          ) : null}
          {phase !== "done" ? <button type="button" className="tcb-btn" disabled={phase === "saving"} onClick={onClose}>Close</button> : null}
        </div>
      </div>
    </DialogComponent>,
    document.body,
  );
}
