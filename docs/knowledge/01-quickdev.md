# QuickDev

## What QuickDev is
Page: home
QuickDev is one product for SAPUI5 and SAP CAP apps, from design to go-live. Every app is a project. A project has areas in the order of its life: Design (recordings, guided tours, in-app help), Review (code review of pull requests and commits), Testing (requirements, test cases, runs, automation), Go-live (readiness checklist and cutover plans). Files and Settings belong to every project. The usual flow is: create the project from its Git repository → record flows in the app → generate tours and help → review the code → write and run the tests → scan for go-live readiness → plan and run the cutover → live.

## Home: all projects
Page: home
Home lists every project as a card with the state of each area (design, testing pass rate, reviews, readiness) and what needs attention. The numbers at the top count projects, failing tests, reviews and upcoming go-lives. Search and the "Needs attention" filter narrow the list. "New project" starts the project wizard.

## The project dashboard
Page: overview
Opening a project shows its dashboard. "Where are we" at the top shows the steps Files → Design → Review → Testing → Go-live: done steps have a tick, the current step is highlighted. Not every project needs every step: "Skip" next to the current step (or the skip button that shows when you point at a later step) leaves a step out for this project, and the dashboard and Home move on to the next step; "Use again" (on the step or on its card) takes it back in. Files cannot be skipped, because every other step needs them. A skipped area stays usable; its card is greyed out and pushes no next step. Below are one card per area with its numbers, what needs attention (failing tests, blocking findings, broken readiness items), the next step, and recent activity. The cards open the area.

## Finding your way: menu, search and keys
Page: home
The side menu shows Home and the areas of the open project; the area that is open unfolds its sections. The project switch in the header changes the project and stays on the same page. Ctrl+K opens search and commands: pages, projects and actions; the last line asks the QuickDev Agent. Ctrl+J opens the QuickDev Agent. The Help button shows the help of the page you are on, with a ? next to each control. The theme button switches light and dark. On a phone the menu folds away and the agent opens over the page.

## The AI QuickDev uses
Page: home
QuickDev uses one AI provider for every AI feature and for the QuickDev Agent: Google Gemini or SAP AI Core (Generative AI Hub). The administrator sets it once on the server (TOURD_LLM_PROVIDER in the .env file, with its key). The header shows which one is on. Without AI everything still works: tours, help and rules are drafted with rules, reviews check the rules that have a pattern, and the agent understands the common requests.
