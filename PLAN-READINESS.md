# Readiness (`docs/READINESS.md`)

A second feature next to the guided experience, in the SAPUI5 designer only (`app/designer-ui5/`). The React designer, the
player and the browser extension are untouched. The server changes are additions: two tables, seven handlers, new files.

Rule as in PLAN.md: tick `[x]` only after the task is verified.

- [x] 0 Design: two features share one project and one upload (the Workspace); the scan is pure code that never talks to a system; people answer, a scan never overwrites an answer; areas, answers and checks are data, so the designer needs no change for a new one
- [x] 1 Scan engine `srv/lib/readiness/`: context with merging, 8 extractors (BTP services, destinations, services and APIs, authorization, Work Zone, process automation, configuration, cross checks), knowledge tables; `test/unit/readiness-scan.test.js` (25)
- [x] 2 Data and service: `ReadinessItems`, `ReadinessScans`; actions `scanReadiness`, `checkReadiness`, `addReadinessItem`, `removeReadinessItem`; functions `readinessMeta`, `readinessSummary`, `readinessScanReport`; reconcile keeps answers, hides what is gone; `test/unit/service-readiness.test.js` (13)
- [x] 3 Designer: feature switch and readiness tiles on the project page, Overview tab (ring, areas, what changed), Checklist tab (areas, search, filters, quick answers, detail with steps, notes, links, source link into the Workspace, add / remove), `ProgressRing` control, store `util/Readiness.js`, light / dark, narrow window
- [x] 4 Browser tests `test/e2e/readiness-ui5.spec.js` (4) against a throwaway server; `designer-ui5.spec.js` (7) still green
- [x] 5 Docs: `docs/READINESS.md`
- [ ] 6 Live checks (reserved: `ReadinessItems.probe`): probe a destination and an OData `$metadata`, role collections of a user, compare two environments, AI explanation of a finding. Not started; needs a decision on credentials and where probes run (Cloud Connector)
- [ ] 7 Deployment: the new tables migrate on SQLite (`npm run dev`) and HANA (HDI); not tried on Cloud Foundry
- [~] 8 Real projects: first round done on the user's cap-sflight project ("Self"): profiles inside requires, tooling noise, served services, role collections, placeholder URL (see change log). More projects (an S/4HANA one with destinations, BPA, Work Zone roles) still to scan

## Change log

- 2026-11-02 Phases 0-5 built and driven in Chrome (Playwright against a throwaway server). The browser tests found two bugs that are fixed: the "no scan yet" answer (204 without a body) broke the first load of a new project, and a row kept an older copy of a check after an answer was saved (fields shown empty after a scan). Unit suite 793 passed (72 files); designer-ui5 spec 7 passed; React designer specs run against the same server pass (two of them need a server without AI keys: a throwaway server that reads `.env` makes them fail, as before).

- 2026-11-23 Phase 8, first round. Deployment (7) is set aside by the user. Scanned the real "Self" project (cap-sflight, 157 files) offline and in Chrome; found and fixed: (1) profiles written inside requires ("[production]" under cds.requires) were not read, so the production database and the login strategies were missing; (2) CHROME_BIN / BROWSER_VERSION / BASE_URL came from karma and wdio config (tooling is ignored now, `isTooling` in util.js); (3) both data sources were called "mainService" (title is now uri + app); (4) the CAP services the project serves (service X @(path)) were not listed, and a data source is linked to the service that answers it; (5) "~{srv-api/srv-url}" is explained instead of shown raw; (6) role templates without any role collection get a reminder; (7) "mocked-auth" in production is a weak login too. UI: tile hints fit on one line (full text as tooltip), the tab count sits beside the name ("Checklist (25)"), a "Remove all no longer found" button. Tests: `test/unit/readiness-real-project.test.js` (9), e2e test for the count and the bulk remove (5 readiness specs, 7 designer-ui5 specs green on a throwaway server), full unit suite 855 passed (78 files). Result for Self: 23 -> 25 items (3 noise items gone, login x2, production database and 2 served services added).
