# Cutover plan (`docs/CUTOVER.md`)

A third feature of a project, next to the guided experience and Readiness, in the SAPUI5 designer only (`app/designer-ui5/`).
The React designer, the player and the browser extension are untouched. Server changes are additions: three tables, three
functions, ten actions, new files.

Rule as in PLAN.md: tick `[x]` only after the task is verified (unit tests, and for the designer a run in Chrome).

## What it is

SAP projects run a cutover as a time-ordered list of tasks (freeze, migrate, configure, verify, go / no-go, rollback). SAP has
tools for parts of it (Cloud ALM tasks and timeline, Cloud Transport Management, Migration Cockpit); the runbook itself is
usually an Excel sheet. Readiness (`docs/READINESS.md`) lists what the app depends on; the cutover plan says what to do, in
what order, by whom. The first drafts the second.

## Decisions

- **Several plans per project**: rehearsals (mock cutovers), one per target landscape (DEV, QA, PRD), waves. A plan has a type
  (rehearsal / test landscape / production), a target landscape and a planned date. "Copy plan" is the main action, with the
  option to take the times the tasks really took.
- Phases, task statuses and task templates are data (like `srv/lib/readiness/categories.js`), so the designer draws itself
  from the server and a new phase or template needs no designer change.
- Drafting tasks from Readiness never overwrites a task a person edited (same rule as readiness answers); a task the draft no
  longer makes is kept and marked "No longer needed".
- A task starts after the task above it (default), after chosen tasks, or at the start (parallel). Tasks of an off-plan phase
  (hypercare, rollback) are not part of the planned time or the progress.
- Phases follow a CAP application with an S/4HANA backend: pre-deployment, freeze, deployment, post-deployment, verify,
  go / no-go, hypercare, rollback. S/4HANA Cloud and on-premise variants are in the same task (a project does not say which). A circle of waits is refused (409).
- The readiness gate is a guide (not working, or high priority and unanswered); the decision stays with a person.
- No live system access, no Cloud ALM sync, no notifications in v1.

## Version 1

- [x] 0 Design: entities (`CutoverPlans`, `CutoverTasks`, `CutoverLog`), phases, statuses, task templates per readiness item kind, what "copy" keeps, go / no-go rule
- [x] 1 Data and service: tables, actions (create / copy / update / delete plan, status, decision, add / edit / move / delete task), functions (meta, overview, plan with schedule and gate); `test/unit/service-cutover.test.js` (13)
- [x] 2 Draft from Readiness: standard steps and rules for destinations, services, roles / role collections, XSUAA, HANA, Work Zone, BPA, service instances, environment variables; regenerate keeps edited tasks; `test/unit/cutover-lib.test.js` (13)
- [x] 3 Designer: third switch under the project banner with its own tiles and next-step hint, Plans tab (cards, copy, delete, new / edit dialog), Runbook tab (tasks by phase, filters, detail with owner, minutes, dependencies, steps, rollback, note, move up / down); light / dark checked in Chrome
- [x] 4 Run view: start / finish a plan, start / done / blocked on the row, timeline (bars, critical path), log of every change, planned time, end and actual time, planned against actual per task, readiness gate and go / no-go decision with reason
- [x] 5 Export: CSV (Excel) and a Markdown runbook
- [x] 6 Browser tests `test/e2e/cutover-ui5.spec.js` (4) against a throwaway server, `docs/CUTOVER.md`, README section

## AI helpers (added after v1)

- [x] Explain this check (readiness), retrospective of a run (numbers without AI, an AI reading on request), import of a spreadsheet runbook (code first, an AI only for unclear headers and missing phases). They use the shared provider registry, so Gemini and SAP Generative AI Hub both work; `test/unit/ai-helpers-providers.test.js` runs them through both real adapters with fake SDK clients and checks every schema against strict structured output. `test/live/assist.live.test.js` calls the real providers (opt-in).

## Later (not v1)

SAP Cloud ALM sync, running a step against a system, notifications, comparing rehearsals in a chart, merging an import into an
existing plan, working hours and people's availability, a narrow-phone layout check of the timeline.

## Change log

- 2026-11-23 Plan written.
- 2026-11-23 Version 1 built (phases 0-6) and driven in Chrome (Playwright against a throwaway server with a copy of the real
  database, on the real "Self" project). Unit suite 881 passed (80 files); cutover 4, readiness 5 and designer-ui5 7 browser
  specs green. Found while driving it: the copy dialog started with a new name instead of "Copy of ..." (fixed); "critical
  path" on every task of a plain sequence said nothing (shown only when some tasks run in parallel); tile hints were cut off.
  Not tried: deployment (HANA / Cloud Foundry), the React designer (untouched), a phone-width layout.
- 2026-11-23 Pre-deployment / post-deployment (asked by the user: CAP app, any S/4 backend). Phases are now Pre-deployment
  (`prepare`), Freeze, Deployment (`execute`), Post-deployment (`post`, new), Verify, Go / no-go, Hypercare (`hypercare`,
  new, off plan) and Rollback; ids of the old phases are unchanged, so existing plans stay valid, and a new draft moves tasks
  that were not changed into the new phases. New tasks: technical access to S/4HANA (Cloud and on-premise in one task),
  Cloud Connector, trust and login method, MTA extension descriptor, build, application start check, reference data,
  hypercare. Services and destinations are made before the deployment, role collections, Work Zone and process automation
  after it. A destination to the project's own service is not a backend. Unit suite and the cutover / designer-ui5 browser
  specs green.
- 2026-11-23 AI helpers built: Explain this check, Retrospective, Import runbook (see "AI helpers"). Unit suite and the
  cutover / readiness / designer-ui5 browser specs green (AI answers stubbed in the browser, real server logic). Found while
  testing: hyphenated headers ("Roll-back", "Post-Go-Live") were not matched (fixed); a transient provider error (Gemini 503
  "high demand") failed the helper at once (now retried like the generator does; `withRetry` is exported). Not verified live:
  Gemini answered 503 on every attempt at the time (the model overloaded on Google's side), SAP Generative AI Hub is not
  configured on this machine; both are covered by the adapter tests only until `npm run test:live -- assist` is run.
