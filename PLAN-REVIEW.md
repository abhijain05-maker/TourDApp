# QuickReview: code review against company guidelines (`docs/QUICKREVIEW.md`)

A fifth app of QuickDev, next to the React designer, the SAPUI5 designer, the player and QuickTest. It reads the commits and
pull requests of a project's Git repository (GitHub or Azure DevOps), checks them against the company's guideline documents,
and gives each developer findings with a suggested fix.

Rule as in PLAN.md: tick `[x]` only after the task is verified (unit tests, and for the app a run in Chrome).
Nothing in the other apps changes except one added "Code review" button on a project page (phase 9).

## Decisions

### Where it lives: its own app, connected at project level

- **Its own app** `app/quickreview/` (real SAPUI5, no build step, `/quickreview/index.html`), own service
  `/odata/v4/review`, own tables `db/review.cds` (namespace `review`), own libs `srv/lib/review/`.
  Why not a fourth feature inside the SAPUI5 designer: the designer already switches between three features and keeps a
  sidebar open. A review workbench needs the whole screen, and its own shell can start simple.
- **The Git connection belongs to the project.** QuickReview reuses `tourd.Projects` (like QuickTest does). A project gets
  at most one Git connection. Rules can be **company-wide** (shared by every project) or **project-only** (extra rules).
- **How people get to it:** a "Code review" button on the project page of the SAPUI5 designer and of QuickTest opens
  `/quickreview/#/p/<projectId>`. QuickReview can also be opened directly; its home page lists the projects.

### The flow has three steps

Each project card shows only one main button, the next step:

1. **Connect repository**: provider, repository URL, token, then "Test connection".
2. **Add guidelines**: upload documents, review the proposed rules, tick the ones to keep, or start from a ready-made rule pack.
3. **Review**: pick a commit or pull request (or "Review latest changes") and read the findings.

After that, everything happens on the **Review** screen. Rules, Developers and Settings are needed less often.

### Layout: use all the space, menu hidden until needed

```
┌──┬──────────────────────────────────────────────────────────────────────────┐
│▣ │ QuickReview   [Project: Sales app ▾]   [⌘K Search]        AI ●  ?  ☾  │  48px top bar
├──┼───────────────┬───────────────────────────────────────┬──────────────────┤
│⌂ │ CHANGES   ⟳  │ srv/order-service.js     +42 −7        │ FINDING 2 of 6   │
│✓ │ ○ PR #48      │  40   const q = SELECT.from(Orders)   │ ● Major  SEC-004 │
│≡ │  Add discount │  41 + const url = "https://s4.prod..." │ No hard-coded    │
│☺ │  3 ●2 ●1      │      ▲ SEC-004 Hard-coded system URL   │ system URLs      │
│⚙ │ ● a1f9c2      │  42 + await fetch(url + id)           │                  │
│  │  Fix tax calc │                                        │ Why: guideline   │
│  │  ✓ clean      │ app/webapp/view/Main.view.xml  +5 −1   │ "Integration" §3 │
│  │ ○ 7be01d      │  12 + <Text text="Total"/>             │                  │
│  │  ...          │      ▲ UI-002 Text not in i18n         │ Suggested fix:   │
│  │               │                                        │ - "https://..."  │
│  │               │                                        │ + destination    │
│  │               │                                        │ [Copy] [Accept]  │
│  │               │                                        │ [Dismiss ▾]      │
└──┴───────────────┴───────────────────────────────────────┴──────────────────┘
 56px icon rail: opens over the content on hover / focus and pushes nothing; it can be pinned. Hidden on a phone (☰).
```

- **Top bar (48px):** brand, project picker, search / command palette (⌘K / Ctrl+K), AI provider status, help, theme.
  Nothing else.
- **Icon rail (56px):** Home, Review, Rules, Developers, Settings. It opens **over** the content on hover or keyboard focus
  and closes when the pointer leaves. "Pin" keeps it open. This is our own small control, not the `tnt:ToolPage`
  sidebar, because ToolPage pushes the content aside.
- **Review screen (three panes):** changes list | diff with findings in the lines | detail of a finding with the fix.
  The panes can be resized and collapsed. **Focus mode** (key `F`) hides both side panes. Keys: `J`/`K` next / previous
  finding, `A` accept, `D` dismiss.
- **Look:** quiet and professional, like GitHub / Azure DevOps / Linear. Horizon theme light and dark, one accent colour,
  severity colours used only on small dots and badges, plenty of white space, no tiles on the work screens, empty states
  that say what to do next. Phone: one pane at a time (list → diff → finding), reusing the `css/mobile.css` approach.

### Screens

| Screen | What it does |
|---|---|
| Home | Project cards: repository, last review, open findings, one "next step" button. |
| Setup (first time) | Three-step wizard: Connect → Guidelines → First review. It can be left and resumed later. |
| Review (main) | The three-pane workbench above. Filters: branch, author, severity, open / all. |
| Rules | Company and project rules in one list. Edit a rule, switch it on or off, see the document it came from, import more. |
| Developers | One card per developer: reviews, findings per 100 changed lines, top 3 rules broken, trend, "How to improve" (AI, on request). |
| Settings | Connection (test, replace token), files to skip, what blocks a merge, automation (polling / webhook), posting to pull requests. |

### Git access

- **Connectors:** `srv/lib/review/git/github.js` and `azure.js` behind one interface: `test()`, `branches()`,
  `commits(branch, since)`, `pulls()`, `diff(ref)`, and later `postReview()` and `setStatus()`. GitHub Enterprise and
  Azure DevOps Server use their own host.
- **Read-only first.** Recommended tokens: GitHub fine-grained token with Contents: read and Pull requests: read (write only
  when posting is switched on). Azure DevOps token with Code (Read) and, for posting, Pull Request Threads (Read & write).
- **The token never reaches the browser.** It is stored encrypted (AES-256-GCM, key `REVIEW_SECRET_KEY` from `.env`); the
  UI shows only `•••• last 4`. On BTP, a Destination can replace the stored token later.
- **Allowed hosts only** (`api.github.com`, a configured Enterprise host, `dev.azure.com`, `*.visualstudio.com`), so the
  server cannot be used to call other addresses.
- **Webhooks need a public URL.** On localhost the app checks for new commits on a button press or every N minutes. Webhooks
  (`/review/hooks/github` with an HMAC signature check, `/review/hooks/azure` with a shared secret) come after BTP
  deployment.

### Rules from the guideline documents

- Fields of a rule: `code` (SEC-004), title, description, severity (blocker / major / minor / info), category, `appliesTo`
  (file patterns or languages), good and bad examples, an optional `check` (a pattern the code finds without AI), source
  (document + section), enabled, scope (company / project).
- Import: PDF, Word, Markdown and text. The text is split by headings. **The AI proposes rules and a person ticks the ones to
  keep**, as in QuickTest. Without AI, headings and bullet points become draft rules.
- Ready-made packs to start from: CAP (Node.js), SAPUI5 / Fiori, JavaScript and TypeScript, security basics.
- All vocabulary (severities, categories, packs) is data in `srv/lib/review/meta.js`, and the UI draws itself from
  `reviewMeta()`, as Readiness and Cutover do.

### The review engine

1. Get the diff of a commit, a pull request or a range. Skip lock files, `gen/`, `dist/`, minified files, binaries and the
   patterns in Settings.
2. Split the diff into files and hunks, keeping a few lines around each change.
3. For each file, choose the rules whose `appliesTo` matches.
4. **Code pass:** rules with a `check` run without AI. This is free, instant and always the same.
5. **AI pass:** each file's hunks plus its rules go through the shared provider registry (`provider.complete`), so Gemini
   and SAP AI Core both work. The output is strict structured JSON: `ruleCode`, file, line, severity, title, explanation,
   suggested fix, confidence. `maskSecrets` runs on what is sent. Transient errors are retried with `withRetry`.
6. **Check the answer:** the rule must exist, the line must be in the diff, and low-confidence findings are dropped. A
   fingerprint (rule + file + changed code) stops duplicates, and a finding dismissed once stays dismissed on the next
   review.
7. Result: counts by severity and a pass / fail against the gate (for example "no blocker, at most 2 major").
8. Large changes: the app shows the file count and an estimate before it runs, with a limit per review.

### Developers

- A developer is identified by the commit author (name + email). Several emails can be merged into one person.
- Present the reviews as coaching, not as a score. A setting decides who sees them: each developer sees only their own,
  or leads see everyone (roles `ReviewLead` and `Developer` in `xs-security.json`). Per-person tracking may need
  approval from HR or the works council, so it is switched off until someone switches it on.

### Data (`db/review.cds`)

- `GitConnections`: project, provider, host, organisation / project, repository, default branch, `tokenEnc`, `tokenHint`,
  status, last checked, settings (JSON: files to skip, gate, polling, posting).
- `GuidelineDocs`: scope, project, name, type, extracted text, uploaded at.
- `Rules`: as in "Rules from the guideline documents", with a link to `GuidelineDocs`.
- `Reviews`: project, kind (commit / pr / range), ref, title, branch, author, files, lines changed, counts, gate result,
  status (queued / running / done / failed), AI provider, started / finished, posted at, error.
- `Findings`: review, rule code, file, line, end line, severity, title, explanation, suggestion, fingerprint, state
  (open / accepted / dismissed / fixed), dismiss reason, posted.
- `Developers`: name, emails (JSON), visible.

Functions and actions return JSON in a LargeString, as Readiness and QuickTest do. Deleting a project also deletes its
review data (an added `before DELETE` hook, as QuickTest does).

## Version 1

- [-] 0 (skipped: the user asked to start building; the built app is the mockup) Design sign-off: a clickable mockup of Home, the setup wizard and the Review screen (light and dark); the user answers the open questions below
- [x] 1 Base: `db/review.cds`, `srv/review-service.*`, `reviewMeta()`, app shell (top bar, icon rail that opens on hover and can be pinned, routing, theme, command palette), empty screens with their empty states; `test/unit/service-review.test.js`
- [x] 2 Git connectors: GitHub and Azure DevOps (test connection, branches, commits, pull requests, diff), token encryption, allowed hosts; unit tests against a fake HTTP server; the Connect step of the wizard
- [x] 3 Guidelines and rules: upload and text extraction (PDF / Word / Markdown), AI-proposed rules with ticking, a version without AI, rule packs, Rules screen
- [x] 4 Review engine: diff parser, file filter, rule selection, code pass, AI pass (both providers through fake SDK clients), answer checks, fingerprints, gate; `test/unit/review-engine.test.js`
- [~] 5 Review screen: changes list, diff with findings in the lines, detail with fix (copy / accept / dismiss with a reason), keys, focus mode, resizable panes; driven in Chrome on a real repository
- [ ] 6 Developers: identity merge, cards, trend, "How to improve" (AI, on request), visibility setting and roles
- [ ] 7 Post to a pull request (manual, with a preview of exactly what will be posted): GitHub review comments with `suggestion` blocks, Azure PR threads, a pass / fail status
- [ ] 8 Automation: "check for new commits" with polling on localhost; webhooks with signature checks and an option to block the merge (after BTP deployment)
- [ ] 9 Finish: "Code review" button on the project pages of the SAPUI5 designer and QuickTest, help topics (`npm run help:own`), phone layout, `test/e2e/quickreview.spec.js`, `docs/QUICKREVIEW.md`, README section

## Open questions for the user

Answered 2026-12-06: (1) both GitHub and Azure DevOps, cloud and self-hosted addresses are accepted; (2) Gemini for testing and SAP AI Core in the company, both equally important; (4) PDF, Word, Markdown or pasted text; (5) yes, QuickReview. Still open: (3) per-developer visibility (phase 6). The user also asked for a PDF report (built) and to redesign the SAPUI5 apps in the same modern style (the React designer stays as it is).


1. GitHub or Azure DevOps first (both are planned)? Cloud or self-hosted (GitHub Enterprise / Azure DevOps Server)?
2. Which AI provider is the company allowed to send code to (Gemini, SAP AI Core, another)?
3. Who may see the reviews per developer: only the developer, or leads as well?
4. In what format are the guideline documents (PDF, Word, Confluence / wiki pages)?
5. Is "QuickReview" the right name?

## Later (not v1)

Review the uploaded workspace changes of a project that has no Git connection, GitLab and Bitbucket, a VS Code extension
(review before committing), an overlay in the browser extension on GitHub / Azure pull request pages, links to Jira /
Azure Boards, team-wide trend charts.

## Change log

- 2026-12-06 Plan written (no code yet).
- 2026-12-06 Phases 0-4 built and phase 5 mostly: shared design system `app/qd/` (tokens, top bar, auto-hide icon rail `qd.control.Rail`), `app/quickreview/` (Home, project setup and reviews, three-pane review workbench, Rules with import and packs, Settings), GitHub + Azure DevOps connectors, encrypted tokens, rule packs, guideline import (docx/pdf/md), review engine (pattern checks + AI per chunk, dedupe, fingerprints, gate, summary), PDF and Markdown reports (`/quickreview/review/<id>/report.pdf`). Verified with fakes (fake GitHub, fake AI) in Chrome; not yet against a real repository, Gemini or SAP AI Core. Still to do in phase 5: resizable panes, a run on a real repository.
