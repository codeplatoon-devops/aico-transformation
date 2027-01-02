import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AIAssistViewComponent } from "@syncfusion/ej2-react-interactive-chat";
import type { PromptRequestEventArgs } from "@syncfusion/ej2-interactive-chat";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import {
  boardActionServerName,
  boardActionToolName,
  CodeBuddyApiError,
  codeBuddyErrorMessage,
  type BoardActionProposal,
} from "@aico/codebuddy";
import { formatBoardContext } from "./boardContext";
import { createPortalCodeBuddyClient } from "./client";
import type { Ticket } from "../tickets/types";
import type { TicketDetail } from "../tickets/dataSource";
import "./CodeBuddyAssistPanel.css";

export interface CodeBuddyAssistPanelProps {
  tickets?: Ticket[];
  selectedTicket: Ticket | null;
  /** Ticket chosen with "Ask CodeBuddy about this ticket". Shows the Discussing chip. */
  discussingTicket?: Ticket | null;
  ticketDetail?: TicketDetail | null;
  askSignal?: number;
  onClearDiscussion?: () => void;
  getAuthHeaders: () => Promise<Record<string, string>>;
  authEnabled: boolean;
  onApplyBoardAction: (action: BoardActionProposal) => void | Promise<void>;
  onCollapse?: () => void;
}

const SUGGESTIONS = [
  { label: "Propose next steps", prompt: "Propose next steps for the selected ticket without changing GitHub." },
  { label: "Summarize WIP and blockers", prompt: "Summarize WIP limits and what is blocked on the board." },
];

const FOLLOW_UPS = [
  "Turn that into a short checklist.",
  "What risks should I check before making changes?",
];

const BANNER =
  '<div class="cb-banner"><div class="cb-banner-mark" aria-hidden="true">✦</div>' +
  "<h4>How can CodeBuddy help?</h4>" +
  "<p>Ask for next steps, a board summary, or a draft ticket.</p></div>";

const TYPING =
  '<div class="cb-typing" role="status" aria-label="CodeBuddy is typing">' +
  '<span></span><span></span><span></span><em>CodeBuddy is thinking…</em></div>';

const RESPONSE_TOOLBAR = {
  items: [
    { iconCss: "e-icons e-assist-copy", tooltip: "Copy response" },
    { iconCss: "e-icons e-assist-like", tooltip: "Helpful" },
    { iconCss: "e-icons e-assist-dislike", tooltip: "Not helpful" },
    { iconCss: "e-icons e-assist-regenerate", tooltip: "Regenerate response" },
  ],
};

const PROMPT_TOOLBAR = {
  items: [
    { iconCss: "e-icons e-assist-edit", tooltip: "Edit prompt" },
    { iconCss: "e-icons e-assist-copy", tooltip: "Copy prompt" },
  ],
};

let approvalSequence = 0;

function formatReplyMeta(res: { model?: string; usage?: { inputTokens: number; outputTokens: number; totalTokens: number }; latencyMs?: number }): string {
  const parts: string[] = [];
  if (res.model) parts.push(res.model);
  if (res.usage && res.usage.totalTokens > 0) {
    parts.push(res.usage.totalTokens + " tok (" + res.usage.inputTokens + " in / " + res.usage.outputTokens + " out)");
  }
  if (typeof res.latencyMs === "number" && res.latencyMs > 0) {
    parts.push((res.latencyMs / 1000).toFixed(2) + "s");
  }
  return parts.length ? "\n\n---\n*" + parts.join(" · ") + "*" : "";
}


export default function CodeBuddyAssistPanel({
  tickets = [],
  selectedTicket,
  discussingTicket = null,
  ticketDetail = null,
  askSignal = 0,
  onClearDiscussion,
  getAuthHeaders,
  authEnabled,
  onApplyBoardAction,
  onCollapse,
}: CodeBuddyAssistPanelProps) {
  const assistRef = useRef<AIAssistViewComponent>(null);
  const activeRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<"idle" | "requesting" | "approving">("idle");
  const [failure, setFailure] = useState<{ message: string; prompt: string; retryable: boolean } | null>(null);
  const [hasConversation, setHasConversation] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!askSignal) return;
    const timer = window.setTimeout(() => {
      const input = document.querySelector<HTMLElement>(
        "#aico-codebuddy-assist .e-assist-composer textarea, #aico-codebuddy-assist .e-assist-composer [contenteditable='true']",
      );
      input?.focus();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [askSignal]);

  useEffect(() => {
    return () => {
      activeRef.current?.abort();
      activeRef.current = null;
    };
  }, []);

  // Disable the control's send button while a request is running or awaiting approval.
  useEffect(() => {
    const root = document.getElementById("aico-codebuddy-assist");
    if (!root) return;
    const sync = () => {
      root.querySelectorAll<HTMLButtonElement>('button.e-assist-composer-send[type="submit"]').forEach((button) => {
        if (button.dataset.state !== "send") return;
        if (busy !== "idle") {
          if (!button.disabled) button.disabled = true;
          button.setAttribute("aria-disabled", "true");
        } else if (button.getAttribute("aria-disabled") === "true") {
          button.removeAttribute("aria-disabled");
          const input = root.querySelector<HTMLElement>(".e-assist-composer textarea, .e-assist-composer [contenteditable='true']");
          const value = input ? (input instanceof HTMLTextAreaElement ? input.value : input.textContent ?? "") : "";
          button.disabled = !value.trim();
        }
      });
    };
    sync();
    if (busy === "idle") return;
    const observer = new MutationObserver(sync);
    observer.observe(root, { subtree: true, attributes: true, attributeFilter: ["disabled", "data-state"], childList: true });
    return () => observer.disconnect();
  }, [busy]);

  const contextPrefix = useMemo(() => {
    const boardSummary = formatBoardContext(tickets, 3200);
    if (!selectedTicket) {
      return "No ticket selected. Answer about the overall Kanban board.\n\n" + boardSummary;
    }
    const lines = [
      (discussingTicket ? "Discussing ticket " : "Selected ticket ") +
        selectedTicket.Id +
        ": " +
        selectedTicket.Title,
      "Status: " + selectedTicket.Status + " | Priority: " + selectedTicket.Priority + " | Type: " + selectedTicket.Type +
        " | Assignee: " + (selectedTicket.AssigneeName || "Unassigned") +
        " | Due: " + (selectedTicket.DueDate || "none"),
    ];
    const labels = ticketDetail?.labels ?? selectedTicket.Labels ?? [];
    if (labels.length) lines.push("Labels: " + labels.join(", "));
    const description = (ticketDetail?.body ?? selectedTicket.Body ?? "").trim();
    lines.push("Description:\n" + (description ? description.slice(0, 2500) : "(no description)"));
    const comments = ticketDetail?.comments ?? [];
    if (comments.length) {
      lines.push(
        "Recent comments (newest first):\n" +
          comments
            .slice(0, 5)
            .map((c) => "- " + c.author + ": " + c.body.replace(/\s+/g, " ").trim().slice(0, 500))
            .join("\n"),
      );
    }
    return lines.join("\n") + "\n\n" + boardSummary;
  }, [selectedTicket, tickets, discussingTicket, ticketDetail]);

  const onPromptRequest = useCallback(
    async (args: PromptRequestEventArgs) => {
      if (args.cancel) return;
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

      const controller = new AbortController();
      const api = createPortalCodeBuddyClient(getAuthHeaders, controller.signal);
      setFailure(null);
      if (!api) {
        const message = "CodeBuddy is not connected in this build. Contact the portal administrator.";
        writer?.failResponse(message);
        setFailure({ message, prompt: userPrompt, retryable: false });
        return;
      }

      activeRef.current = controller;
      setHasConversation(true);
      setBusy("requesting");
      let stage: "request" | "response" = "request";
      try {
        if (authEnabled) {
          try {
            await getAuthHeaders();
          } catch {
            throw new CodeBuddyApiError("unauthorized", "Sign in with staff credentials to use CodeBuddy.", 401);
          }
        }
        if (controller.signal.aborted) return;

        const quote = args.quote?.trim();
        const body = [contextPrefix, quote ? "Quoted text:\n" + quote : "", "Staff message:\n" + userPrompt]
          .filter(Boolean)
          .join("\n\n");

        // Syncfusion includes the current prompt in args.messages; the backend appends it separately.
        const history = (args.messages ?? []).map((m) => ({
          role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: m.content ?? "",
        }));
        const last = history[history.length - 1];
        if (last && last.role === "user" && (last.content.trim() === userPrompt || last.content.includes(userPrompt))) {
          history.pop();
        }

        const res = await api.advise({
          title: selectedTicket?.Title ?? "Portal Kanban",
          body,
          labels: selectedTicket
            ? [selectedTicket.Type, selectedTicket.Status, selectedTicket.Priority]
            : ["Kanban"],
          type: selectedTicket?.Type,
          status: selectedTicket?.Status,
          priority: selectedTicket?.Priority,
          intent: "chat",
          messages: history,
          stream: true,
        });
        if (controller.signal.aborted) return;

        const actions = Array.isArray(res.actions) ? res.actions : [];
        if (!res.plan.trim() && actions.length === 0) {
          throw new CodeBuddyApiError("server", "CodeBuddy returned an empty answer. Please try again.");
        }
        if (!writer) {
          throw new CodeBuddyApiError("server", "The chat could not display the answer. Please try again.");
        }
        stage = "response";
        // API Gateway returns the complete answer. Syncfusion reveals it once using its built-in streaming.
        const details = { suggestions: FOLLOW_UPS };

        const replyText = res.plan + formatReplyMeta(res);
        if (actions.length === 0) {
          writer.addPromptResponse(replyText, true, details);
        } else {
          // Tool calls are ignored after a response ends, so request approval before completing it.
          setBusy("approving");
          writer.addPromptResponse((res.plan || "CodeBuddy proposed the following board changes.") + formatReplyMeta(res), false);
          for (const action of actions) {
            if (controller.signal.aborted) return;
            const server = boardActionServerName(action.type);
            const tool = boardActionToolName(action.type);
            // requestToolApproval creates the tool card and asks for a single decision.
            approvalSequence += 1;
            const toolCallId = "cb-action-" + Date.now() + "-" + approvalSequence;
            const decision = await writer.requestToolApproval({
              toolCallId,
              server,
              tool,
              args: { ...action.payload, summary: action.summary },
            });
            if (controller.signal.aborted) return;
            const approved =
              decision.decision === "allow_once" || decision.decision === "always_allow";
            if (approved) {
              try {
                await onApplyBoardAction(action);
                writer.updateToolCall(toolCallId, { status: "completed", result: "Saved to GitHub Issues." });
              } catch (err) {
                const message = err instanceof Error ? err.message : "Could not save the approved board change.";
                writer.updateToolCall(toolCallId, { status: "error", error: message });
              }
            } else {
              writer.updateToolCall(toolCallId, { status: "error", error: decision.reason || "Rejected by staff." });
            }
          }
          if (!controller.signal.aborted) writer.completeResponse(details);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const message =
          stage === "response"
            ? "CodeBuddy answered, but the proposed board changes could not be completed. Review the board before trying again."
            : codeBuddyErrorMessage(err);
        writer?.failResponse(message);
        // Retrying a request that already began showing board actions could apply an action twice.
        setFailure({
          message,
          prompt: userPrompt,
          retryable: stage === "request" && !(err instanceof CodeBuddyApiError && err.kind === "validation"),
        });
      } finally {
        if (activeRef.current === controller) {
          activeRef.current = null;
          setBusy("idle");
        }
      }
    },
    [authEnabled, contextPrefix, getAuthHeaders, onApplyBoardAction, selectedTicket],
  );

  const stopActive = useCallback(() => {
    activeRef.current?.abort();
    activeRef.current = null;
    setBusy("idle");
  }, []);

  const stop = useCallback(() => {
    if (!activeRef.current) return;
    stopActive();
    assistRef.current?.stopResponse();
  }, [stopActive]);

  const clearConversation = useCallback(() => {
    stop();
    assistRef.current?.deleteAllConversations();
    setHasConversation(false);
    setFailure(null);
    assistRef.current?.focusPromptInput();
  }, [stop]);

  const retry = () => {
    if (!failure || activeRef.current) return;
    const prompt = failure.prompt;
    setFailure(null);
    assistRef.current?.executePrompt(prompt);
  };

  const exportChat = () => {
    setMenuOpen(false);
    const root = document.getElementById("aico-codebuddy-assist");
    const text = (root?.innerText || "").trim();
    const blob = new Blob([text || "No conversation yet."], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "codebuddy-conversation.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside
      className={"cb-assist-panel" + (expanded ? " cb-assist-expanded" : "")}
      aria-label="CodeBuddy assist"
      aria-busy={busy !== "idle"}
    >
      <header className="cb-assist-head">
        <div className="cb-assist-title">
          <div className="cb-assist-brand">
            <h3>
              <span className="cb-assist-mark" aria-hidden="true">✦</span> CodeBuddy
            </h3>
            {discussingTicket ? (
              <span
                className="cb-context-chip cb-context-chip-selected cb-discussing-chip"
                title={discussingTicket.Id + " · " + discussingTicket.Title}
                role="status"
              >
                Discussing {discussingTicket.GitHubIssue ? "#" + discussingTicket.GitHubIssue : discussingTicket.Id}
                {onClearDiscussion ? (
                  <button
                    type="button"
                    className="cb-discussing-clear"
                    aria-label={"Stop discussing " + discussingTicket.Id}
                    title="Stop discussing this ticket"
                    onClick={onClearDiscussion}
                  >
                    ×
                  </button>
                ) : null}
              </span>
            ) : (
              <span
                className={"cb-context-chip" + (selectedTicket ? " cb-context-chip-selected" : "")}
                title={selectedTicket ? selectedTicket.Id + " · " + selectedTicket.Title : "Whole board"}
              >
                {selectedTicket ? selectedTicket.Id + " · " + selectedTicket.Title : "Whole board"}
              </span>
            )}
          </div>
          <div className="cb-assist-actions">
            {hasConversation ? (
              <ButtonComponent
                cssClass="e-flat e-small cb-assist-clear"
                content="Clear"
                aria-label="Clear conversation"
                title="Clear conversation"
                onClick={clearConversation}
              />
            ) : null}
            <div className="cb-overflow-wrap">
              <button
                type="button"
                className="cb-icon-btn"
                aria-label="More CodeBuddy actions"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                title="More actions"
                onClick={() => setMenuOpen((o) => !o)}
              >
                ⋯
              </button>
              {menuOpen ? (
                <div className="cb-overflow-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExpanded((e) => !e);
                      setMenuOpen(false);
                    }}
                  >
                    {expanded ? "Compact height" : "Full height"}
                  </button>
                  <button type="button" role="menuitem" onClick={exportChat}>
                    Export conversation
                  </button>
                  {onCollapse ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onCollapse();
                      }}
                    >
                      Hide panel
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
            {onCollapse ? (
              <button
                type="button"
                className="cb-assist-collapse"
                aria-label="Collapse CodeBuddy panel"
                aria-controls="aico-codebuddy-panel"
                aria-expanded="true"
                title="Collapse CodeBuddy panel"
                onClick={onCollapse}
              >
                ›
              </button>
            ) : null}
          </div>
        </div>
        <p className="cb-assist-note">Plans only; board changes require your approval.</p>
      </header>
      <AIAssistViewComponent
        ref={assistRef}
        id="aico-codebuddy-assist"
        cssClass="cb-assist-view"
        width="100%"
        height="100%"
        assistantName="CodeBuddy"
        promptRequest={onPromptRequest}
        stopRespondingClick={stopActive}
        promptSuggestions={SUGGESTIONS}
        promptSuggestionsHeader="Try asking"
        bannerTemplate={BANNER}
        responseAnimationTemplate={TYPING}
        promptPlaceholder="Ask about triage, WIP limits, or a ticket…"
        promptMaxLength={4000}
        showClearButton
        enableAttachments={false}
        enableStreaming
        allowMessageQueue={false}
        showToolCalls
        allowToolArgumentEditing={false}
        enableFeedback
        showFollowUpSuggestions
        enableScrollToBottom
        autoHideMessageToolbar
        redactSensitiveData
        confirmExternalLinks
        notifyOnBackgroundCompletion={false}
        contextWindowSettings={{ enable: false }}
        showDisclaimer
        disclaimerContent="CodeBuddy can make mistakes. Review every answer before acting on it."
        showHeader={false}
        allowConversationExport
        responseToolbarSettings={RESPONSE_TOOLBAR}
        promptToolbarSettings={PROMPT_TOOLBAR}
      />
      {busy !== "idle" ? (
        <div className="cb-progress" role="status" aria-live="polite">
          <span>{busy === "approving" ? "Waiting for your approval…" : "CodeBuddy is working on your request…"}</span>
          <ButtonComponent cssClass="e-outline e-small" content="Stop" onClick={stop} />
        </div>
      ) : null}
      {failure ? (
        <div className="cb-error" role="alert">
          <span>{failure.message}</span>
          <div className="cb-error-actions">
            {failure.retryable ? (
              <ButtonComponent cssClass="e-primary e-small" content="Retry" onClick={retry} />
            ) : null}
            <ButtonComponent cssClass="e-flat e-small" content="Dismiss" onClick={() => setFailure(null)} />
          </div>
        </div>
      ) : null}
    </aside>
  );
}
