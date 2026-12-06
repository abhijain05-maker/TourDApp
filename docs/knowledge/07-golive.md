# Go-live: readiness and cutover

## Readiness scan
Page: golive.readiness
The readiness scan reads the CAP project's files (package.json, mta.yaml, xs-security.json, .cds, ui5.yaml, ...) and drafts the go-live checklist: destinations, services and APIs, authorization, Work Zone, process automation, BTP services, configuration and other checks. Scan again after the files changed; the page says when the checklist is out of date. Ask the agent "scan readiness".

## The readiness checklist
Page: golive.checklist
Every item is checked by a person in the target landscape: Not checked, Working, Not working or Not needed, with a note, an owner and the values it needs. Items that are not working block the cutover. With AI, an item that does not work can be explained (what to check, likely causes). Items can be added by hand.

## Cutover plans
Page: golive.cutover
A cutover plan is the runbook of the move to production (or a rehearsal, or a test landscape). Create one from the readiness checklist (tasks are drafted from it), from a template, as a copy of an earlier plan, or by importing a runbook from Excel or CSV. A plan has a planned start and a status. Ask the agent "create a cutover plan".

## The runbook
Page: golive.runbook
The runbook lists the tasks of a plan per phase: prepare, freeze, execute, post-processing, verify, decide (go / no-go), hypercare, and rollback (only if needed). Each task has an owner, planned minutes, dependencies, a rollback and a status (planned, running, done, blocked, skipped). During the cutover tasks are started and finished live; the decision is recorded with a note. Afterwards a retrospective compares plan and actuals (with AI it writes the lessons).
