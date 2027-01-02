# Contributing — feature framework and repository rules

Every new feature follows the same path, whether a person or an AI agent builds it.

## How to add a feature

1. **File the idea.** Create a Feature Request / Epic ticket with the issue template, in GitHub or through CodeBuddy. Say what problem it solves and who it’s for.
2. **Triage it.** Leadership accepts the idea, parks it in the backlog, or declines it with a reason. An accepted ticket gets a label, an owner, a priority, and a due date.
3. **Break it into stories.** Write smaller stories under the epic, each with acceptance criteria. Add tasks if a story needs further splitting.
4. **Write a design note if structural.** For a new major dependency, service, or folder layout change, add an ADR in `docs/adr/`. Ordinary features can skip this.
5. **Create a branch** named from the ticket: `feat/123-short-name`, `fix/124-board-filter`, or `chore/125-update-lint` (kebab-case after the number).
6. **Build inside the feature folder.** Put code in `features/<feature-name>/` and wire the entry point into `apps/portal` when the feature should appear in the UI.
7. **Open a pull request.** Include `Closes #N` and complete the PR checklist (tests, docs, structure).
8. **Get a human review.** CodeBuddy or another AI agent may implement tickets labeled `agent-ready`, but **an AI agent never merges**.
9. **Merge.** A human merges after CI passes and a reviewer approves. Merging closes the ticket; the board moves to Done.
10. **Document the feature.** Update `features/<feature-name>/README.md`, `docs/features/<feature-name>.md`, and `feature.json` status. Close the epic when all stories are done.

## Definition of Ready / Definition of Done

| Check | Definition of Ready (before work starts) | Definition of Done (before the ticket closes) |
| --- | --- | --- |
| Clarity | Problem and acceptance criteria written | Every acceptance criterion met |
| Ownership | Assignee, due date, and priority set | Human reviewer approved |
| Connections | Labeled and linked to epic if applicable | PR says `Closes #N`; issue closed |
| Design and code | ADR if structure changes | Code in the right feature folder; tests, lint, structure checks pass |
| Documentation | Target feature folder known | Feature README and `docs/features/<name>.md` updated |

## File structure rules

```
aico-transformation/
  docs/ … vision, glossary, ADRs, per-feature docs
  apps/portal/ … React shell and Kanban board
  packages/codebuddy/ … CodeBuddy integration (separate harness repo)
  features/<feature-name>/ … README, feature.json, src/, tests/
  shared/ … code used by 2+ features
  infra/ … infrastructure as code
  .github/ … templates, workflows, labels
```

| Rule | Meaning |
| --- | --- |
| One feature, one folder | Code and tests live in `features/<feature-name>/`. |
| Consistent names | Kebab-case folders; branch names include ticket number. |
| Connect through the portal | Each feature exposes one entry in `src/`; register it in the portal. |
| Share only when needed | Move code to `shared/` only when a second feature needs it. |
| README, manifest, tests | Every feature folder has `README.md`, `feature.json`, and `tests/`. |
| Structural changes need an ADR | Before new top-level folders, services, or major dependencies. |
| Automated enforcement | CI checks required files and forbids direct imports between feature folders. |

## UI components

New UI uses Syncfusion EJ2 React components, following the official getting-started, licensing, and theming docs. Register the license once in `apps/portal/src/main.tsx`. Import the documented Tailwind 3 theme CSS for each control. Do not replace a Syncfusion control with a custom one unless an ADR says why. See [ADR 0008](docs/adr/0008-syncfusion-components.md).

## Pull request rules

- Use the PR template checklist and link issues with `Closes #N`.
- **Humans merge.** Reviewers listed in `.github/CODEOWNERS` are requested automatically.
- Agents working `agent-ready` tickets open PRs only; they do not approve or merge.

## Running checks locally

```bash
npm install
npm run check:structure
npm run lint
npm run test --workspace=apps/portal
npm run build --workspace=apps/portal
```