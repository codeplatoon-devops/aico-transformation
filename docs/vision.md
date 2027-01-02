# Vision and MVP

This project gives leadership — TAs and instructors — one place to decide what to build and to build it together. We start with only two things: Julius Bautista’s CodeBuddy harness (integrated from a separate private repository) and a ticket/issue tracker. Once those work, leadership uses the ticket system itself to propose, choose, and build the features it wants.

Stephen McKitrick’s project lives in the Code Platoon DevOps organization: [codeplatoon-devops/aico-transformation](https://github.com/codeplatoon-devops/aico-transformation) (redirects from the original `Bigessfour` fork). The staff portal is hosted on **AWS Amplify Gen3** with a **CDK** Cognito/API backend (see [hosting-aws-amplify.md](hosting-aws-amplify.md)). Julius’s CodeBuddy stays at the center, building on tools already made in AICO-Instructor-Tools.

**Code Platoon is not the official owner** of this repository unless it later adopts the project. This is Stephen’s personal transformation initiative, shared with collaborators.

There is **no student data** in the project now, and student data is not in scope. Work is tracked as GitHub Issues. The portal Kanban is the view of those issues.

An **MVP** (minimum viable product) is the smallest first version that’s useful enough to try. A **ticket** is a record of one piece of work or one problem. Two guides ship with the MVP: a framework for adding features ([CONTRIBUTING.md](../CONTRIBUTING.md)) and rules for organizing files (same document), so the repository stays organized as leadership adds to it.

## Scope

| Phase | Scope |
| --- | --- |
| **MVP** | Only two things: the CodeBuddy harness and the ticket/issue tracker, shown as a Kanban board over GitHub Issues and a GitHub Project. Create, update, and link tickets; assign people; set and show due dates; and move tickets through review to completion. |
| **Later — leadership decides via tickets** | Curriculum-repo webhooks, feedback intake, observability dashboards, and every other feature from the prototype. Leadership files a ticket for any feature it wants to build. |
| **Not now** | Student data. Time tracking of any kind: no time estimates and no time spent. Sprints and story points can wait. |

## Syncfusion licensing

While this stays Stephen’s personal project, the portal Kanban can be built under his Syncfusion Community License. If Code Platoon adopts the project, Code Platoon needs its own commercial license, because its 2025 revenue of about $2.6M is above the $1M Community limit. The alternative then is a free board built with dnd-kit, or embedding GitHub Projects’ own board. See [ADR 0003](adr/0003-syncfusion-community-license.md).

## Information flow (MVP)

In the MVP, leadership files and works on tickets in GitHub Issues, grouped in one GitHub Project. **GitHub is the official record.** The Kanban board in the portal is a view of the same tickets. CodeBuddy (when connected) and the board read from and write to GitHub.

## First visit

After staff sign-in, the portal shows a short introduction: why the tools are being brought together, how the board and CodeBuddy are built, and the rule that new features are tickets. The introduction can be opened again from **How this works**. A GitHub username saved there is offered in the assignee field, along with repository collaborators.

## Next step after M1

Connect the portal ticket data source to the GitHub Issues/Projects API (with appropriate auth). See [getting-started-github-project.md](getting-started-github-project.md) for creating the Project by hand, and the portal’s `apps/portal/src/tickets/` module for the data-source interface.