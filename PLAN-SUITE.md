# QuickDev: one product (`app/quickdev/`)

The SAPUI5 apps (designer-ui5, QuickTest, QuickReview) become **one product, QuickDev**: one address, one header, one menu,
one search, one AI assistant. The React designer, the player and the browser extension stay as they are.

Rule as in PLAN.md: tick `[x]` only after the task is verified (tests and a look in Chrome).

## Decisions (with the user, 2026-12-06)

- **Structure:** Home (all projects) → **project dashboard** ("where are we") → **areas**. Every feature stays; nothing is dropped.
- **Areas of a project**, in the order of a project's life:

  | Area | Sections | Comes from |
  |---|---|---|
  | Overview | the project dashboard | new |
  | Design | Recordings, Tours, Help | designer-ui5 (guided experience) |
  | Testing | Overview, Requirements, Test cases, Coverage, Runs, Automation, Scripts (wdi5 plans), Setup | QuickTest + designer-ui5 Tests tab |
  | Review | Reviews | QuickReview |
  | Go-live | Readiness, Checklist, Cutover plans, Runbook | designer-ui5 (readiness, cutover) |
  | Files | the project's files | designer-ui5 Workspace tab |
  | Settings | Project (name, Git repository, review settings, danger zone), Guidelines (the project's rules) | QuickReview settings + rules |

  No company-wide standards (decision 2026-12-06 b): every project, often every client, has its own guidelines; copy them
  from another project.
- **Files come from Git** (decision 2026-12-06 b): a project is linked to its GitHub / Azure DevOps repository when it is
  created (wizard: app → its code → guidelines). Public repository: no token; private: a PAT, kept encrypted, never in the
  browser after the form, never through the AI or the chat. Branch and folder per project; the files are pulled in the
  background (archive zip, the rules of an upload). Zip / folder upload stays, for demos.
- **Agent chat is rich:** the model only names what to `show`; the server builds tables, status cards and guide results from
  the real data (`srv/lib/agent/views.js`), the panel draws them (`Agent.js` blockHtml).
- **Document grounding:** the QuickDev guide `docs/knowledge/*.md` + the apps' help topics, BM25 (`srv/lib/agent/knowledge.js`,
  tool `search_docs`). Every new page, feature or agent tool updates the guide (test/unit/knowledge.test.js enforces pages
  and tools).
- **Navigation:** `sap.tnt` ToolPage. The side navigation lists the areas with their sections as sub-items, so the in-page tab
  bars, banners and tiles go away: the work area gets the whole screen. Folded to icons on smaller screens.
- **Header (one for everything):** QuickDev brand, project switcher, where you are, search / commands (Ctrl+K), **QuickDev
  Agent**, the AI in use, recorder extension, help, theme.
- **AI provider:** what `.env` sets (`TOURD_LLM_PROVIDER` = `gemini` or `sap-ai-core`) is the default everywhere; the header
  shows it. Dialogs may still offer another configured provider.
- **One app, separate code:** the shell is its own UI5 component; each area stays its own component (`tourd.designer`,
  `quicktest`, `quickreview`), created when first opened and kept. Every component's router listens to the same hash with
  **distinct patterns** (`p/{id}/design…`, `p/{id}/test…`, `p/{id}/review…`), so there are clean links and no reload when
  switching. The old addresses (`/designer-ui5/`, `/quicktest/`, `/quickreview/`) forward to the matching new page.

### Links

```
#/                          Home                          shell
#/p/{id}                    Project dashboard             shell
#/p/{id}/design?tab=tours   Design                        tourd.designer (route design)
#/p/{id}/design/tour/{tid}  Tour editor                   tourd.designer
#/p/{id}/golive?tab=…       Go-live                       tourd.designer (route golive)
#/p/{id}/files              Files                         tourd.designer (route files)
#/p/{id}/test/scripts…      wdi5 scripts and their editor tourd.designer
#/p/{id}/test?tab=…         Testing                       quicktest
#/p/{id}/test/case/{cid}…   case / requirement / run      quicktest
#/p/{id}/review…            Reviews, a review, rules      quickreview
#/p/{id}/settings           Project settings              quickreview
#/standards                 Company standards             quickreview (company rules)
```

## QuickDev Agent

A docked panel (right side, every page) that **acts in the app**: "review my PR" → asks which project → lists the open pull
requests → asks which → starts the review after a confirm → opens it.

- **Works with the provider of `.env`** through the shared `complete()` of `srv/lib/llm/provider.js`. The providers have
  structured JSON output but no native tool calling, so each step is a JSON plan: `{ reply, options, calls: [{ tool, args }] }`
  (`args` a JSON string, so SAP AI Core's strict schemas accept it). At most 6 steps a turn; Gemini is asked to think `low`.
- **A turn with AI runs as a job** (`agent` → `{ job }`, the browser polls `agentStatus`, `agentStop` stops it): the model may
  take a minute, and a request would hold the one SQLite connection all that time. Each tool call has a short transaction
  of its own (`inTx` in `tools.js`). Without AI the turn is answered in the request.
- Layout: `srv/lib/agent/` `tools.js` (catalog, `compact`, `linkOf`), `loop.js` (prompt, schema, `runTurn`), `rules.js`
  (intents, `rulesTurn`, `expect` for follow-up questions), `service.js` (actions, jobs, confirm, follow-up options);
  client `app/quickdev/controller/Agent.js` (plain DOM in the VBox `agentPanel`, chat kept in sessionStorage).
- **Tools = the app's own service actions** (`srv/lib/agent/tools.js`), three kinds:
  - *read* (run on the server at once, results go back to the model): projects, project status, pull requests, branches,
    reviews, review summary, test overview, readiness, cutover plans
  - *write* (the user confirms a card first): create project, start review, add rule pack, scan readiness, create test run, …
  - *ui* (the browser does it): open a page, open a review, open the repository connection form, open the recorder
- **Safety:** results from tools (PR titles, code, documents) are data, never instructions; every write needs a confirm;
  tokens never go through the AI (the agent opens the form instead); the agent acts with the user's own rights.
- **Without AI** (`rules`): a small intent parser covers the main requests (open X, review PR #n, create project, status).
- Knows the app from a written app map in its prompt (areas, what each does, the next steps).

## Steps

- [x] 1 Shell `app/quickdev/`: ToolPage, header, side navigation with areas and sections, project switcher, theme, Ctrl+K,
      Home (all projects with the state of every area), project dashboard (one card per area + needs attention + activity),
      server `srv/quickdev-service.*` (`home()`, `dashboard(projectID)` from the existing summary functions)
- [x] 2 Review inside: quickreview routes on the new patterns, its own shell removed, Settings becomes project settings,
      company rules under Company standards
- [x] 3 Testing inside: quicktest routes, its shell and page header removed, sections from the side navigation
- [x] 4 Design, Go-live, Files inside: designer-ui5 routes, banner / feature switch / tiles / tab bar removed, tour and test plan
      editors on the new links, wdi5 scripts under Testing
- [x] 5 One header for help, recorder, AI provider; the help layers of the areas; old addresses forward
- [x] 6 QuickDev Agent: server loop + tools + rules fallback, panel UI with options, confirm cards, page context
- [x] 7 Restyle the area pages to the QuickDev look (cards, spacing, empty states), phone layout
      (done: no double titles, review titles, phone home/dashboard/header; the inner cards of the designer tabs keep their look)
- [ ] 8 Tests (unit for the agent and dashboard, e2e for the suite), own help, docs, README
      (done: agent unit + service tests, the 7 UI5 e2e specs on the suite, own help regenerated, unused screens removed;
      open: unit tests of `srv/lib/quickdev/summary.js`, README / docs; own help of every page incl. the shell and Review done 2026-12-06)
- [x] 9 Git as the source of the files (public / private, branch, folder, background pull), the new-project wizard,
      guidelines per project under Settings (copy from another project), agent blocks (cards, tables, buttons), the
      QuickDev guide as document grounding; the model is no longer shown in the UI

## Change log

- 2026-12-06 Plan written with the user's decisions.
- 2026-12-06 Steps 1-7 built. Agent verified with Gemini (status, review flow, confirm card, stop) and without AI; the
  database stays free while the model thinks (`home()` ~25 ms during a 90 s turn). Help follows the open area; the header
  follows its own width (container queries: the help panel narrows it); Help never overflows. vitest no longer reads the
  AI keys of `.env` (vitest.config.js env). e2e: the 7 UI5 specs pass on a throwaway server; React designer specs need
  `npm run build:designer` first (the build in app/designer is from before the QuickDev rename).
- 2026-12-06 Step 9: Git source (`srv/lib/service/repo-files.js`, `syncFiles` job, GitHub zipball / Azure items zip, anonymous
  GitHub with a friendly "choose Private" error), wizard, per-project guidelines (company standards removed), agent blocks
  and `search_docs` over `docs/knowledge`. Verified: 1030 unit tests; the 10 UI5 e2e specs + a new agent-blocks test on a
  throwaway server; a real public repository (SAP-samples/cap-sflight, 148 files) pulled without a token. Fixed on the way:
  "list my projects" in rules mode showed the open project instead of the list.
- 2026-12-07 Git both ways: branch switch / create, commit and push (current or new branch, pull request), conflicts, history
  (`srv/lib/service/git-sync.js`, `git-changes.js`; UI `app/designer-ui5/util/Git.js`), also offered after adding a tour, help
  or tests and through the agent. Agent: "Ask AI" on any item, marked text or picked item (`AskAi.js`), sees the values of the
  open page (`PageReader.js`, can be switched off), tools for Git, cutover tasks and readiness items (`work-tools.js`).
  Verified: unit tests with a GitHub in memory (`test/fixtures/fake-github.js`), all dialogs in a browser (desktop + phone),
  the 37 UI5 e2e tests, Gemini answers on a cutover task and a page question. Open: no push to a real GitHub / Azure DevOps yet.
- 2026-12-08 Specification is the first step and area: TechGen (`app/techgen`) runs inside the shell too (`view/Suite`, `view/Specs`),
  the separate app stays, same data. `STEPS` starts with `spec` (skippable; passed when the project has a document or files).
  Dashboard bar, Home tile and pill, dimmed menu item for skipped areas, agent pages, own help. Verified: 1099 unit tests, a
  browser run with Gemini (new project, skip, use again, generate, regenerate), dark and phone. Open: SAP AI Core, BTP.
- 2026-12-08 Refresh: one button in the header of QuickDev (`App.onRefresh` calls `refreshPage()` of the open page's controller; every
  new page needs one, "unsaved" = it keeps its changes) and one in the separate TechGen app. TechGen pages also follow changes
  of other tabs and users by themselves (`techgen/Component._keepFresh`). "Add existing" is always visible.
- 2026-12-08 Separate apps: `quickdev/index.html?app=design|review|testing|golive` (`Areas.APPS`; addresses /design/, /quickreview/,
  /quicktest/, /golive/; menu Apps in the header). Same shell, pages and data. Pages with `autoRefresh` read again after a change in
  another tab. TechGen (separate) has a project choice. Long specifications: `srv/lib/techgen/long.js`, same for both AI providers.
