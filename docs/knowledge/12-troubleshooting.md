# Troubleshooting

<!--
The problems users meet, with the messages QuickDev shows (quoted as they appear), the cause and the fix. The agent
searches this with the error text, next to its checks (diagnose_project, recent_errors, server_health).
When a new error message is added to the code, add it to the matching section here.
-->

## Troubleshooting with the QuickDev Agent
Page: home
Ask the QuickDev Agent when something goes wrong: "check Sales orders for problems", "the review failed", "the files are not loading", "show the recent errors", "server health". It checks the project: its files, the Git connection (tested live), the last file sync, the rules, failed or stuck reviews, failed tour generation, the AI, failing tests and broken readiness checks. It also reads the failed requests of the server of the last day and the errors of the page you are on (JavaScript errors, files or requests that failed in the browser), and answers with what is wrong, why and what to do, with a button to the page. It only reads, as you, through the normal checks of your role: no database queries, no log files, and never tokens or passwords. The server keeps its error list in memory, so a restart empties it; the page keeps its own errors for 30 minutes in the open tab.

## The repository address is not accepted
Page: settings
Messages: "This is not a repository address", "Use an https:// address", "A GitHub address looks like https://github.com/<owner>/<repository>", "An Azure DevOps address looks like https://dev.azure.com/<organisation>/<project>/_git/<repository>", "The organisation is missing from the address", "This SSH address of Azure DevOps is not complete". Cause: the address is not the web address of a repository. Fix: open the repository in the browser and copy the address from the address bar (for GitHub the page of the repository, not of a file or a pull request; for Azure DevOps the Repos › Files page). SSH addresses work too, complete: git@github.com:owner/repo.git or git@ssh.dev.azure.com:v3/organisation/project/repo.

## A branch, commit or pull request is not found
Page: review
Messages: "No commit or branch "…" in this repository", "Azure DevOps has no branch "…" in this repository", "Azure DevOps has not prepared this pull request yet. Try again in a moment.", "This is the first commit of the repository: review it as a range instead". Cause: a typo, a branch that was deleted or renamed, a branch that exists only on someone's computer (not pushed), or a pull request Azure DevOps is still merging. Fix: choose the branch from the list instead of typing it; push the branch; wait a minute and try the pull request again; review the very first commit as a range. When the branch of the project's files is gone, change Branch in Settings and pull again.

## Pushing to Git does not work
Page: files
Messages: "The token may read but not write", "Without an access token QuickDev can only read this repository", "The branch is protected: changes get into it with a pull request", "also changed in Git since the last pull", "The branch got new commits in the meantime. Try again.", "is not stored as UTF-8 in Git", "There is nothing to push: Git has these files already", "A branch with this name exists already", "There is already an open pull request for this branch", "The repository is too large to compare as a whole". Fixes: enter a token with write permission in Settings (GitHub: Contents and Pull requests, read and write; Azure DevOps: Code, Read & write; with single sign-on the token must also be authorized for the organisation). Protected branch: choose "A new branch" with a pull request. Changed in Git too: pull and choose "Keep mine" or "Take from Git", or push to a new branch. Not UTF-8: leave the file out and change it in your editor. Too large: set the folder of the app in Settings.

## The stored token cannot be read
Page: settings
Messages: "The stored token cannot be read (was REVIEW_SECRET_KEY changed?): enter it again", "REVIEW_SECRET_KEY is not set: QuickReview cannot store Git tokens". Cause: tokens are stored encrypted with the server's key REVIEW_SECRET_KEY. If the key was changed or is missing (a new installation, another .env), the stored tokens cannot be read any more. Fix: the administrator sets REVIEW_SECRET_KEY on the server (and keeps it the same from then on); then enter the token again in Settings › Repository › Change. Public repositories need no token and are not affected.

## The files cannot be imported from the repository
Page: files
Messages: "The repository is larger than 100 MB. Choose the folder of the app (Folder in the repository).", "The repository has … files to import; the limit is 5000", "… has no files QuickDev can use", "There is no folder … in …", "The download from … broke off". Cause: the repository holds several apps or much more than the app, the folder or branch is wrong, or the network to GitHub / Azure DevOps broke. Fix: in Settings set Folder in the repository to the folder of the app (for example app/sales) and the right branch, then pull again. A download that broke off: pull again; if it keeps failing, ask the agent for "server health" and the recent errors. Files that are too large, binary, node_modules, build output and secrets are left out on purpose.

## A review fails or finds nothing
Page: review
Messages: "Connect the repository of this project first", "Without AI only rules with a pattern can be checked. Add a rule pack, or choose an AI provider.", "The answer was cut off: ask for fewer items", "The AI could not …". Causes and fixes: no repository: connect it in Settings. No rules, or only rules without a pattern while the review runs without AI: add a rule pack (Settings › Guidelines) or review with Gemini / SAP AI Core. An AI error: the review stores the reason; run it again later, or with "Patterns only". A very large pull request: lower Max files in the review settings or review a range of fewer commits. A review that "finds nothing" can be right: check that the changed files match the rules' file patterns and are not in the skip patterns.

## A review or a file sync keeps running
Page: review
A review or a pull of the files runs in the background on the server. If the server was restarted meanwhile (a deployment, a crash, stopping npm run dev), the work stops but its state still says running. Fix: start the review again from the review page, or pull the files again. The agent's "check <project> for problems" marks a review that runs for more than 30 minutes. Long AI reviews of big pull requests can take several minutes; the progress bar shows the phase.

## The AI does not work or is slow
Page: home
Messages: "Gemini rejected the API key (check GEMINI_API_KEY and that the Gemini API is enabled for it)", "Gemini does not know this model …; check GEMINI_MODEL", "Gemini rate limit or quota reached; try again later", "No model chosen for SAP Generative AI Hub: set AICORE_MODEL …", "AICORE_SERVICE_KEY is not valid JSON …", "… is not set up on this server", "Unknown AI provider …". Fixes for the administrator: set TOURD_LLM_PROVIDER (gemini or sap-ai-core) and its key (GEMINI_API_KEY, or AICORE_SERVICE_KEY / AICORE_SERVICE_KEY_FILE with AICORE_MODEL) in .env, then restart the server. A pasted AICORE_SERVICE_KEY needs single quotes around the JSON (otherwise it is cut at the first "#"); AICORE_MAX_TOKENS raises the output limit if SAP AI Core answers come back cut off. Quota or "high demand" (503) errors pass: try again later; meanwhile every feature works with rules. A model can take a minute under load; the agent shows that it is thinking and can be stopped.

## The browser extension (recorder) is not connected
Page: design.recordings
Messages: "This browser extension is not paired with TourD, or its token was revoked. Create a token …", "Too many requests from this extension. Wait a moment.", "Give the extension a name, for example the name of your laptop.". Cause: the extension has no token, its token was revoked, or it points at another QuickDev address. Fix: press Recorder in the header, create a token, and paste the address and the token into the extension's settings. After an update of the extension reload it on chrome://extensions and reload the tab of your app. Too many requests: wait a minute; the extension is limited so that a loop cannot flood the server.

## A recording cannot be imported
Page: design.recordings
Messages: "Could not recognise the recording format", "The recording is empty", "The recording contains no usable click or input steps", "Not a valid TourD recording (…)", "The recording is too large", "Import the app sources first: the project has no inventory yet". Fix: export the recording again from the Chrome DevTools Recorder (JSON), the UI5 Test Recorder or the QuickDev recorder, or paste plain steps, one per line; leave Format on "Detect automatically". The project needs its files first (Files), because the steps are matched to the controls of its views. A recording of a page that is not part of the app (a login page) has no usable steps.

## A tour step does not find its control
Page: design.tours
In the tour editor a step with a warning, "Checks" lists a control that is not in your files, or the tour stops at a step in the app. Causes: the control has a generated id (__button12) that changes, the view or the id was renamed, the control is in a fragment or a dialog that is not open yet, or the step needs another page first. Fix: choose the control again (Choose a control, or click it in the Sandbox); give the control a stable id in the XML view; add a fallback (by text or type) under Ids and fallbacks; set "Open another page first" with the route hash. Pull the files again after the app changed, so QuickDev knows its new controls.

## The tour or the help does not show in the app
Page: design.help
After "Add to project" the files changed in QuickDev, but the running app shows nothing. Check in order: the changes were downloaded or accepted and copied into the app's own source, and the app was built and deployed again; manifest.json has "resourceRoots": { "tourd": "./tourd/" }; the Component's init starts the player or the help layer (Add to project writes these lines); the browser cache: reload with Ctrl+F5. In the Fiori launchpad the app runs in its own component: the start in Component.js covers that. Open the browser's developer console for errors such as "failed to load tourd/HelpLayer.js" (a wrong resourceRoots path). The Live tab of the tour editor plays a tour in the running app without changing it.

## Generating a tour, help or tests failed
Page: design.tours
Messages: "The AI could not …", "The tour is invalid (… problem(s)): …", "The recording of this plan was deleted: nothing to rebuild it from". The generation shows the stage where it stopped (context, generate, validate, repair, save). Fix: with an AI error try again later or choose the rule-based draft (it needs no AI); QuickDev tries to repair an invalid draft by itself; problems that remain are listed under Checks in the tour editor, where you fix the steps; a test plan whose recording was deleted cannot be rebuilt: record the flow again.

## wdi5 tests cannot be made or do not run
Page: testing.automation
Messages: "Upload the app first (Setup tab): automation needs the views of the app to find its controls", "The app has no controls the tests can find: upload its views, or record a flow in the running app first", "Write the steps of the test case first", "This test case has no automation yet". Fix: the project needs the app's files (pulled from Git) so controls can be found; give key controls stable ids. A generated test that fails when you run it: check the Address of the app (base URL), the login setting (no login, basic, SAP BTP, own form) and that the app runs; controls found by their text break when the text changes: prefer ids. Run the tests on your machine with the commands under "How to run the tests".

## Uploading a test book or requirements fails
Page: testing.requirements
Messages: "Use an .xlsx or a .csv file", "The file is not a valid .xlsx workbook", "The file has no rows", "The file has no sheet …", "No requirements or test cases found: the first row must hold the column names (for example Title, Priority, Expected result)", "The file is too large (8 MB at most)", "The text is too long (60,000 characters at most): split it". Fix: save the sheet as .xlsx (not .xls) or CSV; put the column names in the first row (usual names are recognised: Test Case ID, Summary, Steps, Expected Result, Priority); split very large files. Download the empty Excel template from Testing for the columns QuickTest knows. The preview shows what would be created before anything is saved.

## Uploading automated test results fails
Page: testing.runs
Messages: "The file is neither JUnit XML nor JSON", "This JSON is not a result file QuickTest knows (mocha json, mochawesome, wdio json) - or use JUnit XML", "None of the … tests has the code of a test case in its name …", "The run is closed: reopen it to change results". Fix: upload the JUnit XML or JSON report of wdi5 / wdio / mocha; put the code of the test case (for example TC-012) into the name of each test, so results are matched to cases; reopen a closed run before changing it.

## The readiness scan finds nothing
Page: golive.readiness
Messages: "Upload the project first: there are no files to read.", "Check not found". Cause: the project has no files, or only the UI5 app without the CAP project around it (package.json, mta.yaml, xs-security.json, srv, db), so there is little to depend on. Fix: pull the whole project, not only the webapp folder (Folder in the repository empty, or the folder of the CAP project). Checks the scan no longer finds are kept with your answers and marked "No longer found"; remove them when they are not needed. A new scan never overwrites your answers.

## Importing a cutover runbook fails
Page: golive.cutover
Messages: "There are no tasks to import", "The sheet has more than … tasks", "Task … has no text", "The planned time is a number of minutes", "A task can only wait for other tasks of the same plan". Fix: the first row holds the column names; in the preview, map the columns (task, phase, owner, minutes, predecessors) before importing; minutes are numbers (not 1h30); predecessors refer to task numbers of the same sheet. Very long runbooks: split them into plans (for example one per system).

## Changing files in QuickDev fails
Page: files
Messages: "The file was removed. Restore it before changing it.", "… exists already", "… is too large (… bytes); the limit is …", "Invalid file path …", "File path must not contain …", "… cannot be added: it is …", "The uploaded copy of this file is missing". Fix: put a removed file back (Put back what was uploaded) before editing it; choose another path; very large and binary files are not edited in QuickDev. Remember that files pulled from Git are replaced at the next pull: download or accept your changes and put them into the repository.

## Log-in and permission errors
Page: home
Messages: "Log in to use TourD.", a 401 or 403 answer, or buttons that report that you may not change something. Cause: on SAP BTP QuickDev uses the company login (XSUAA) and two roles: Viewer (read) and Editor (change, generate, review, import). Fix: ask the administrator to assign the role collection with the role you need in the BTP cockpit, then log out and in again (roles are read at login). A Viewer can talk to the agent, but changes it proposes fail without Editor. On a developer's computer no login is asked.

## The page does not load or stays empty
Page: home
QuickDev loads SAPUI5 from ui5.sap.com. If the page stays on the QuickDev logo or is empty: the network or a proxy blocks ui5.sap.com (open https://ui5.sap.com in the browser to check), the server is not running (the address does not answer), or a JavaScript error stopped the page. Fix: reload with Ctrl+F5; try another UI5 version with ?ui5=1.120 in the address; check that the server runs (npm run dev locally); if the agent opens, ask it "show the recent errors": it reads the page's own errors (files that did not load, failed requests). On the server, "server health" says whether the database answers.

## The agent says "This conversation step is gone"
Page: home
A turn with AI runs in the background on the server and is kept for 10 minutes; after a restart of the server, or when the answer was not fetched in time, it is gone. Fix: ask again. The conversation itself is kept in this browser tab. If the agent answers "did not answer … Without AI", the AI provider failed and the rules answered instead; try again later for the full answer.
