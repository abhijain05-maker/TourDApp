# Cutover: the runbook of a move

Moving an app to another system (a new S/4HANA, a new BTP subaccount, production) is done as a cutover: tasks in a fixed
order, with owners, planned times, a decision to go or not, and a way back. Readiness (`docs/READINESS.md`) lists what the
app depends on; the cutover plan says what to **do**, in what order, by whom.

It is the third feature of a project (guided experience, readiness, cutover). It is part of the SAPUI5 designer
(`/designer-ui5/`); the React designer does not show it. SAP has tools for parts of a cutover (SAP Cloud ALM tasks, Cloud
Transport Management, the Migration Cockpit), but the runbook itself is usually a spreadsheet. This feature keeps it next
to the project, and drafts it from the readiness checklist.

## What it does

1. **Plans.** A project has several plans: one for each rehearsal (mock cutover), test landscape or production move. A plan
   has a name, a type, the target system and a planned start. **Copy** makes the next plan from the last one: the tasks,
   owners and order are kept, the status is reset, and (if you choose) each planned time becomes the time the task really
   took in the rehearsal.
2. **Draft from Readiness.** One click adds the tasks the readiness checklist asks for, in the order of a CAP application
   that talks to an S/4HANA backend:
   - **Pre-deployment:** confirm the plan, fill the MTA extension descriptor for the target, set up the technical access to
     S/4HANA (user, authorizations, communication arrangement), allow the system in the Cloud Connector, check trust and the
     login method, activate each service, create each destination, service instances, environment variables.
   - **Freeze:** freeze changes, write down the current versions so you can go back.
   - **Deployment:** `cds build` and `mbt build`, `cf deploy`, check the XSUAA instance and the HDI deployment.
   - **Post-deployment:** check that the app started (`cf apps`, `cf logs`), load reference data, create role collections
     and assign them, update Work Zone and process automation.
   - **Verify:** smoke test, check each destination and service, open the apps from Work Zone.
   - **Go / no-go** and **Hypercare** (watch the logs, collect feedback, close the cutover) and **Rollback**.

   S/4HANA Cloud and on-premise / private cloud are in the same task: a project does not say which one it talks to, so a task
   such as "Set up the technical access" names both (communication system, user and arrangement; SU01, PFCG with
   S_SERVICE), and the Cloud Connector task says to skip it for S/4HANA Cloud. A destination that points to the project's
   own service (a `~{...}` placeholder of the MTA) is not a backend, so a project without S/4HANA gets no S/4HANA tasks.
   The steps of the readiness check become the steps of the task. A second draft adds only what is missing, moves a task
   that was not changed when the draft puts it in another phase, never overwrites a task a person edited, and marks a task
   the checklist no longer asks for as *No longer needed*.
3. **Runbook.** Tasks are grouped in phases (Pre-deployment, Freeze, Deployment, Post-deployment, Verify, Go / no-go,
   Hypercare, Rollback). Each task has an
   owner, planned minutes, steps, a rollback note and a note. Start, finish or block it from the row. Starting and
   finishing is timed, so the plan knows the real duration.
4. **Order and time.** A task starts when the task above it is done. A task can instead wait for chosen tasks, or start
   at the beginning (so it runs beside the others). The plan's planned time is the longest chain; the tasks on it are the
   *critical path* (shown only when some tasks run in parallel). Tasks that wait for each other in a circle are refused.
   Hypercare and rollback tasks are not part of the planned time or the progress.
5. **Go / no-go.** The readiness gate shows how many checks are not working or not confirmed yet (a check that is not
   working, or a high priority check nobody answered). The plan records the decision, who made it and the reason.
6. **Timeline and log.** A bar for each task, as planned, coloured by status. The log records every status change and
   decision with who and when; a removed task keeps its entries.
7. **Export.** Excel (CSV, UTF-8 with BOM, `;` separated) and a Markdown runbook to print or paste.

## AI helpers

Three helpers use an AI where words matter. They are suggestions, never answers: an AI does not mark a check or a task, and
its text is shown in a box marked **AI**. They work with the same providers as the rest of QuickDev (Google Gemini and SAP
Generative AI Hub, chosen where more than one is set up) and are hidden, or say so, when no provider is set up. Secrets in
what is sent are masked (`maskSecrets`, switched off by `TOURD_REDACT=0`); no file content is sent, only the facts of one
check, the numbers and notes of a run, or the task names of a sheet. A temporary error of the provider (overload, rate limit)
is retried twice.

- **Explain this check** (Readiness, in the detail of a check): says what usually goes wrong with it and how to find out,
  ranked by what the person sees (an error, a status code). It names both S/4HANA variants when the facts do not say which.
  The answer is kept on the check. Action `explainReadinessItem`.
- **Retrospective** (Runbook, view *Retrospective*): the numbers need no AI (planned against actual time, tasks that took
  longer, blocked tasks, tasks added during the run, notes). "Ask an AI to read it too" adds what went wrong, possible
  causes and what to change; the numbers stay the code's. Kept on the plan; **Plan the next rehearsal from this** opens the
  copy dialog. Action `runCutoverRetrospective`.
- **Import a runbook** (Plans, *Import runbook*): reads an Excel or CSV file you already have. Columns are recognised by
  their header names, durations by their shape ("90", "1h 30m", "1:30", "PT2H"), phases by their words, a heading row
  ("Pre-deployment") sets the phase of the rows below it, predecessors become dependencies. You see the columns and the tasks
  before anything is made and can correct a column. An AI is only asked when you tick it: it finds the columns when the
  headers are not recognised and sorts tasks that have no phase. Actions `previewCutoverImport`, `importCutoverRunbook`.

Code: `srv/lib/llm/explain.js`, `retro.js`, `runbook-import.js` (prompts, schemas, checks of the answer),
`srv/lib/cutover/retro.js`, `import.js` (the code part). The schemas follow the rules of strict structured output, which
both providers accept (a test checks it). SAP Generative AI Hub needs a model: set `AICORE_MODEL`.

## How the code is organised

```
srv/lib/cutover/                    pure functions, no database
  catalog.js                        phases, task statuses, plan types and statuses, decisions (the designer draws itself from this)
  templates.js                      STANDARD tasks and RULES: readiness item -> tasks; draftTasks(), reconcileDraft()
  schedule.js                       schedule(): start and end of every task, critical path; ScheduleError for a circle
  index.js
srv/lib/service/cutover.js          database glue: plans, tasks, log, readiness gate, the actions below
db/schema.cds                       CutoverPlans, CutoverTasks, CutoverLog
app/designer-ui5/util/Cutover.js    the store the tabs share (component model "cutover"), CSV and Markdown export
app/designer-ui5/util/PlanDialog.js the dialog that makes, copies and edits a plan (a mixin of both tabs)
app/designer-ui5/view/tab/CutoverPlans.view.xml   Plans tab;   Runbook.view.xml   Runbook tab
app/designer-ui5/css/cutover.css
```

Service (`srv/tour-service.cds`): functions `cutoverMeta`, `cutoverOverview(projectID)`, `cutoverPlan(planID)`; actions
`createCutoverPlan`, `updateCutoverPlan`, `setCutoverPlanStatus`, `decideCutover`, `deleteCutoverPlan`, `draftCutoverTasks`,
`addCutoverTask`, `updateCutoverTask`, `moveCutoverTask`, `deleteCutoverTask`. The entities are read-only; everything is
written by the actions.

A task's order is **phase, then `seq`**. `dependsOn` is `null` (after the previous task) or a JSON list of task ids.

## Adding a task to the draft

Add an entry to `RULES` in `srv/lib/cutover/templates.js`:

```js
{
  id: 'my-rule',
  per: (item) => item.category === 'apis' && item.kind === 'my-kind',   // one set of tasks for every matching item
  // or: once: (items) => items.some(...)                                // or the tasks are needed once
  make: (item) => [{ phase: 'execute', title: `Do X for ${item.title}`, detail: '...', rollback: '...', minutes: 15 }],
}
```

A task's `sourceKey` is made from the rule id and the readiness item key, so a second draft recognises it. A new **phase**
or **status** is one entry in `catalog.js`; the designer needs no change.

## Limits

- It does not run anything. A task is done when a person says so.
- No sync with SAP Cloud ALM, no notifications. The spreadsheet import makes a new plan; it does not merge into an existing one, and a day in a duration counts as 8 hours.
- The times are what people plan; there is no calendar, no working hours and no people's availability.
- The readiness gate reads the answers in the checklist; it is a guide, the decision stays with a person.
