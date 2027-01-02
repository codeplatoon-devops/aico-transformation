# aico-transformation

**Code Platoon AI Cloud & DevOps Transformation** — one staff portal for tools that today live in Slack, Google Docs, Zoom, the AWS study helper, Instructor Tools, and CodeBuddy. Leadership files work as tickets. The team builds those tickets one at a time. GitHub Issues and a GitHub Project are the official record; the portal Kanban is the view. There is **no student data** in scope.

The first time a staff member signs in, the portal explains why the project exists, how it is built, and how features get added. They can save a GitHub username so they show up in the assignee list. Repository collaborators are listed for everyone.

## MVP

1. **CodeBuddy harness** (Julius Bautista’s; integrated from a separate private repo) — M2.
2. **Ticket tracker** — GitHub Issues + GitHub Project as source of truth; portal Kanban as the view. Create and update tickets, assign a GitHub user, set a Project due date, and move cards across columns.

See [docs/vision.md](docs/vision.md) and [docs/ideas-backlog.md](docs/ideas-backlog.md).

## Repository layout

- [`docs/`](docs/) — vision, glossary, ADRs, GitHub Project setup, per-feature docs
- [`apps/portal/`](apps/portal/) — Vite + React + TypeScript staff portal (Kanban shell)
- [`packages/codebuddy/`](packages/codebuddy/) — future harness integration
- [`features/`](features/) — one folder per accepted epic
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — feature framework, branches, PR rules

## Run the portal locally

```bash
npm install
cp apps/portal/.env.example apps/portal/.env
# Add your Syncfusion Community license key to apps/portal/.env
npm run dev:portal
```

Open the URL Vite prints (usually `http://localhost:5173`). After staff sign-in, the board loads open GitHub Issues. The editor can set one GitHub assignee and the Project **Due** date.

## Checks

```bash
npm run check:structure
npm run lint
npm run test --workspace=@aico/portal
npm run build --workspace=@aico/portal
npm run check:cdk
```

## Hosting (AWS Amplify + CDK)

| Piece | Doc |
| --- | --- |
| **Amplify Gen3 static portal** | [docs/hosting-aws-amplify.md](docs/hosting-aws-amplify.md) — `amplify.jsonc`, account `388691194728`, region `us-east-1` |
| **CDK backend (Cognito + API)** | `infra/cdk/` — same doc |

**Production:** https://aico-transformation-36y9s9.amplify.app

**Preview:** https://preview-5cg6--aico-transformation-36y9s9.amplify.app

Amplify Gen3 build vars: `SYNCFUSION_LICENSE_KEY` (or `VITE_SYNCFUSION_LICENSE_KEY`), `VITE_COGNITO_*`, `VITE_CODEBUDDY_API_URL`. CodeBuddy uses **Bedrock Grok** in Lambda (no xAI API key; see [ADR 0007](docs/adr/0007-codebuddy-bedrock-grok.md)).

## Owner setup (manual)

1. Create the GitHub Project and fields — [docs/getting-started-github-project.md](docs/getting-started-github-project.md)
2. Run the **Sync labels** workflow (or merge to `main` after `.github/labels.yml` lands)
3. Add `VITE_SYNCFUSION_LICENSE_KEY` locally (never commit)

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Branch names: `feat/123-short-name`. Humans merge; AI agents may implement `agent-ready` tickets but **never merge**.