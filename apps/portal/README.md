# Staff portal (`apps/portal`)

Vite + React + TypeScript shell with a Syncfusion Kanban board over GitHub Issues.

## Environment

Copy `.env.example` to `.env` and set `VITE_SYNCFUSION_LICENSE_KEY` (Community license while personal; never commit).

## Scripts

```bash
npm run dev          # from this package or npm run dev:portal from repo root
npm run test
npm run build
```

## Ticket data

`src/tickets/dataSource.ts` defines `TicketsDataSource`. When `VITE_CODEBUDDY_API_URL` is set, the portal uses `GitHubTicketsDataSource` (list, create, update title/body/status, assignee, and Project due date). Local runs without that URL stay on an empty in-memory board. See [docs/getting-started-github-project.md](../../docs/getting-started-github-project.md).

## CodeBuddy + staff auth

- **Ticket detail.** Clicking a card opens the ticket detail: status, priority, assignee, and due date can be changed inline; the GitHub description (rendered Markdown), labels, linked issues, and newest comments are shown read-only. **✦ Ask CodeBuddy about this ticket** opens a temporary CodeBuddy chat in a Syncfusion Dialog scoped to that ticket, marked with a **Discussing #N** chip; the ticket detail is hidden while it is open and returns when it closes. When CodeBuddy recommends changes, the chat shows a proposal with Approve and Dismiss. Approving saves field changes through PATCH /issues/{number} and the Project sync, and adds proposed notes as an issue comment (POST /issues/{number}/comments), so the description stays unchanged. The temporary conversation is discarded when the chat closes. **Edit title / notes** keeps the editor and its AI Assist. Details come from GET /issues/{number}.
- **Ask CodeBuddy** on the ticket detail panel calls the CDK HTTP API (`packages/codebuddy` client) with a Cognito JWT.
- Staff sign-in UI is `features/staff-auth/` (Syncfusion Essential UI Kit Tailwind blocks + Cognito). Configure `VITE_COGNITO_*` and `VITE_CODEBUDDY_API_URL` (see [docs/hosting-aws-amplify.md](../../docs/hosting-aws-amplify.md)). Production hosting is Amplify Gen3 only (`base: /` in Vite).