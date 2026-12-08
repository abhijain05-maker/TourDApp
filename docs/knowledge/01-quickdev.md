# QuickDev

## What QuickDev is
Page: home
QuickDev is one product for SAPUI5 and SAP CAP apps, from design to go-live. Every app is a project. A project has areas in the order of its life: Specification (the technical specification, written from the functional one), Design (recordings, guided tours, in-app help), Review (code review of pull requests and commits), Testing (requirements, test cases, runs, automation), Go-live (readiness checklist and cutover plans). Files and Settings belong to every project. The usual flow is: create the project → write the technical specification (or skip it) → connect its Git repository → record flows in the app → generate tours and help → review the code → write and run the tests → scan for go-live readiness → plan and run the cutover → live.

## Home: all projects
Page: home
Home lists every project as a card with the state of each area (specifications, design, testing pass rate, reviews, readiness) and what needs attention. The numbers at the top count projects, failing tests, reviews and upcoming go-lives. Search and the "Needs attention" filter narrow the list. "New project" starts the project wizard.

## The project dashboard
Page: overview
Opening a project shows its dashboard. "Where are we" at the top shows the steps Specification → Files → Design → Review → Testing → Go-live: done steps have a tick, the current step is highlighted. Not every project needs every step: "Skip" next to the current step (or the skip button that shows when you point at a later step) leaves a step out for this project, and the dashboard and Home move on to the next step; "Use again" (on the step or on its card) takes it back in. The specification is the first step and always shows its Skip button while there is no document; a project that already has files does not wait for it. Files cannot be skipped, because every other step needs them. A skipped area stays usable, greyed out in the side menu; its card is greyed out and pushes no next step. Below the steps a bar starts the technical specification or opens the latest one. Then follow one card per area with its numbers, what needs attention (failing tests, blocking findings, broken readiness items), the next step, and recent activity. The cards open the area.

## Finding your way: menu, search and keys
Page: home
The side menu shows Home and the areas of the open project; the area that is open unfolds its sections. The project switch in the header changes the project and stays on the same page. Refresh in the header (the round arrow) reads the open page again and works on every page; a page with changes that are not saved keeps them and says so. Ctrl+K opens search and commands: pages, projects and actions; the last line asks the QuickDev Agent. Ctrl+J opens the QuickDev Agent. The Help button shows the help of the page you are on, with a ? next to each control. The theme button switches light and dark. On a phone the menu folds away and the agent opens over the page.

## Open one area as a separate app
Design, Review, Testing and Go-live can be opened as apps of their own, for people who need only one area: the button Apps in the header (on a small screen in the menu with three dots), or the addresses /design/index.html, /quickreview/index.html, /quicktest/index.html and /golive/index.html. Specification has TechGen (/techgen/index.html). A separate app lists the same projects and shows its area, with Files and Settings where they are needed. The data is the same as in QuickDev: there is one database, nothing is copied. A list that is open in another tab reads again when you come back to it. A link to another area opens the whole QuickDev. The roles are the same as in QuickDev.

## The AI QuickDev uses
Page: home
QuickDev uses one AI provider for every AI feature and for the QuickDev Agent: Google Gemini or SAP AI Core (Generative AI Hub). The administrator sets it once on the server (TOURD_LLM_PROVIDER in the .env file, with its key). The header shows which one is on. Without AI everything still works: tours, help and rules are drafted with rules, reviews check the rules that have a pattern, and the agent understands the common requests.
