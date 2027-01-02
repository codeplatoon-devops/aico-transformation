# Create the GitHub Project (owner setup)

The agent seeding this repository cannot create a Project in your account. Complete these steps once on **codeplatoon-devops/aico-transformation** (or your fork) so the board matches the portal and issue templates.

## 1. Create the Project

1. Open the repository on GitHub → **Projects** → **New project**.
2. Choose **Board** layout.
3. Name it something like **AICO Transformation — Tickets**.

## 2. Add custom fields

In **Project settings → Fields**, create:

| Field name | Type | Values / notes |
| --- | --- | --- |
| **Status** | Single select | `Triage`, `To Do`, `In Progress`, `Review`, `Done` — must match portal columns exactly |
| **Due** | Date | Due date for the ticket |
| **Priority** | Single select | `High`, `Medium`, `Low` |
| **Source** | Text (optional) | Where the report came from; mirrors sketch “Source repo / link” |

Use the Project **Priority** field rather than priority labels.

## 3. Configure the board view

1. Group columns by **Status** in this order: Triage → To Do → In Progress → Review → Done.
2. Optional: add a **Backlog** view filtered to parked issues or a `parked` label.
3. Set visual policies if GitHub supports WIP hints: **In Progress** limit 4, **Review** limit 3 (team discipline; GitHub may not hard-enforce).

## 4. Link issues

- New issues from templates start in **Triage** (set default Status when creating from the board, or triage manually).
- Copy **proposed assignee** and **due date** from story templates into GitHub assignees and the **Due** field during triage.
- Use **sub-issues** (or parent links) for epic → story → task hierarchy.

## 5. Labels

Run the **Sync labels** workflow once (Actions → Sync labels → Run workflow), or merge a PR that triggers it, so repository labels match `.github/labels.yml`:

- **Type:** `type:epic`, `type:story`, `type:task`, `type:bug`, `type:chore`
- **Workflow:** `parked`, `agent-ready`, `blocked`, `duplicate`, `needs-info`

## 6. Portal wiring (Project 12)

The portal backend reads and writes org Project **12** (`AICO Transformation`) over GraphQL with the stored fine-grained token (`Organization permissions → Projects: Read and write`, plus Issues read/write).

- **Priority.** The Project **Priority** field is the source of truth when it is set to `High`, `Medium`, or `Low`. If the field is empty, the portal falls back to a `priority:*` label, then to `Medium`. Cards and the priority filter use this value.
- **Status.** Issue **status labels** (`status:triage`, `status:to-do`, `status:in-progress`, `status:review`, `status:done`) remain the source of truth for Kanban columns. Moving a card updates the label and, when the issue is on the Project, also sets the Project **Status** field to the same column. A status-only move does not change assignee or due date. A Project Status that differs from the label does not move the card.
- **Due.** The Project **Due** date field is the source of truth. The ticket editor sets or clears it. Cards show the date and mark overdue dates. Dragging a card does not clear Due.
- **Assignee.** GitHub issue assignees are the source of truth. The editor sets one username or clears assignees. Cards show initials. Dragging a card does not change assignees.
- **New tickets.** Creating a ticket in the portal adds the issue to Project 12 and sets Project Status to the starting column and Priority to `Medium`.

Sub-issue / parent linking is not in the portal yet. Use GitHub’s sub-issue controls for hierarchy.
