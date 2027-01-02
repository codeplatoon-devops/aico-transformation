# 8. Use Syncfusion components the way they are documented

Date: 2026-01-02

## Status

Accepted

## Context

The portal is meant to look like a professionally built staff tool on a first visit. Syncfusion already supplies the Kanban, buttons, inputs, and AI Assist view. Replacing those with one-off widgets makes the UI drift, fights the theme, and is hard for the next contributor to extend.

## Decision

New UI uses Syncfusion EJ2 React components, following the official getting-started, licensing, and theming docs.

- Register the license once, in `apps/portal/src/main.tsx`, from `VITE_SYNCFUSION_LICENSE_KEY`.
- Import the documented Tailwind 3 theme CSS for each control that the screen uses.
- Declare the component package on `apps/portal` (or the feature package) on the same 36.x line as the rest of the UI. Use the published patch when Syncfusion does not ship every package at the same patch (the dialog package is 36.1.28 beside Kanban 36.1.30).
- Do not replace a Syncfusion control with a custom one unless a new ADR says why.

See [ADR 0003](0003-syncfusion-community-license.md) for the Community License limit.

## Consequences

- Reviewers can reject a custom widget that duplicates a documented Syncfusion control.
- Adding a control means a package dependency and a theme CSS import, not only JSX.
- A trial banner in production means the Amplify license variable is missing, and that is a release defect.
