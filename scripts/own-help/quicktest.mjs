// The help of QuickTest (app/quicktest), written the way help for any other UI5 app is: topics bound to controls.
// `npm run help:own` turns this into app/quicktest/tourd/help.json and adds the help layer, exactly as "Add the help to the
// project" does for an uploaded app. Each topic: [view, control id, title, summary, text, note?].

export default {
  app: 'quicktest',
  helpId: 'quicktest',
  title: 'QuickTest help',
  viewPrefix: 'quicktest.view.',
  options: { panelTitle: 'QuickTest help', buttonPosition: 'none' },
  topics: [
    // ---- the shell ----
    ['App', 'navToggle', 'Show or hide the menu', 'The list of projects on the left.', 'Opens and closes the **navigation** on the left: **Projects** and the projects you opened last. On a phone it covers the page until you pick something.'],
    ['App', 'helpButton', 'Help', 'Open the help for this screen.', 'Opens the help **at the side** of the app, so you can read it while you work. It lists the topics of the screen you are on; a **?** badge marks the control each topic is about. Press a topic to see its text next to the control, or search the topics. Press **Help** again, or **×**, to close it.'],
    ['App', 'paletteButton', 'Jump to anything', 'Find a project or an action by typing.', 'Opens a search box (also **Ctrl+K**). Type to find a project or an action and press Enter to go there.'],
    ['App', 'providerSelect', 'The AI that helps', 'Pick who drafts requirements and test cases.', '**No AI (rules)** always works: it drafts from the structure of your text. **Google Gemini** and **SAP Generative AI Hub** write better drafts when they are set up (the **Setup** tab shows their state). The AI only proposes: you review a list and tick what to keep before anything is saved.'],
    ['App', 'extensionButton', 'Recorder', 'Pair the QuickDev recorder with this server.', 'The recorder records a flow in your running app so QuickTest can make a test case and a wdi5 test from it. Here you copy the address of this server and create a **token** that pairs the recorder. A token is shown once.'],
    ['App', 'themeButton', 'Light or dark', 'Switch the appearance.', 'Cycles through **automatic** (follows your system), **light** and **dark**. The same setting is used by QuickDev.'],

    // ---- projects ----
    ['Projects', 'newProject', 'New project', 'A project is an app under test.', 'A project is the same project QuickDev uses for tours, so the app files and recordings are shared. Give it a name and a short description.'],
    ['Projects', 'projectList', 'Your projects', 'Open one to see its tests.', 'Each card shows how much is **covered** by test cases, how much is **automated** and how much **passed**, with the number of requirements, test cases and runs.'],

    // ---- a project ----
    ['Project', 'importButton', 'Upload', 'Bring in a test book.', 'Reads an Excel, CSV, TSV or JSON file. Your own sheets work: headers are recognised by their usual names (`Test Case ID`, `Summary`, `Expected Result`, `P1` ...). You see what would be created, changed or left alone before anything is saved.'],
    ['Project', 'exportButton', 'Download', 'Take the test book with you.', 'Downloads the test book as Excel, JSON, the test cases as CSV, the wdi5 tests as a zip, or an empty Excel template that explains the columns.'],
    ['Project', 'tabs', 'Tabs of the project', 'Dashboard, requirements, test cases and more.', '**Dashboard** shows where you are. **Requirements** and **Test cases** are the lists. **Traceability** links them. **Runs** are rounds of testing. **Automation** turns recordings into wdi5 tests. **Setup** uploads the app and shows the AI providers.'],

    // ---- Dashboard ----
    ['tab.Dashboard', 'nextAction', 'The next useful step', 'What to do now.', 'QuickTest looks at your project and suggests the next step: write requirements, link test cases, start a run, automate a case.'],
    ['tab.Dashboard', 'tileCoverage', 'Requirement coverage', 'How many requirements have a test case.', 'The share of requirements that at least one test case verifies.'],
    ['tab.Dashboard', 'tilePassing', 'Requirements passing', 'How many are verified by passing tests.', 'A requirement passes when every test case linked to it passed in its newest result.'],
    ['tab.Dashboard', 'tileAutomation', 'Automation', 'How many test cases run by wdi5.', 'The share of test cases that have a wdi5 test behind them.'],
    ['tab.Dashboard', 'tileRun', 'Last run', 'Results of the newest run.', 'The result of the last run, and how many cases passed, failed, were blocked or skipped.'],
    ['tab.Dashboard', 'trend', 'Trend', 'The pass rate of the last runs.', 'One bar per run, newest on the right, so you see whether quality goes up.'],
    ['tab.Dashboard', 'aiDraftRequirements', 'Requirements from a text', 'Paste a specification or user stories.', 'Reads the text and drafts requirements. Without an AI, each paragraph or list item becomes one requirement. You review the draft and save only the ticked ones.'],
    ['tab.Dashboard', 'aiDraftCases', 'Test cases for requirements', 'Draft test cases for the ones that have none.', 'Choose requirements and kinds (functional, negative, boundary, security ...). You review the draft before anything is saved.'],
    ['tab.Dashboard', 'gapUncovered', 'Requirements without a test case', 'The gaps in coverage.', 'These requirements are not verified by any test case yet. Press one to write a test case for it.'],
    ['tab.Dashboard', 'gapFailing', 'Failing', 'Requirements whose newest result failed.', 'A test case linked to the requirement failed in its newest result.'],

    // ---- Requirements and test cases ----
    ['tab.Requirements', 'reqSearch', 'Search requirements', 'By code, title or text.', 'Shows the requirements that contain the text. Combine it with the filters next to it.'],
    ['tab.Requirements', 'reqNew', 'New requirement', 'Write one by hand.', 'A requirement says what the application must do. Add **acceptance criteria**, one per line: they are what a test case checks.'],
    ['tab.Requirements', 'reqAi', 'Requirements from a text', 'Draft them from a specification.', 'Paste a specification or user stories; review the draft and save the ticked ones.'],
    ['tab.Requirements', 'reqTable', 'The requirements', 'Select rows to change many at once.', 'Tick rows to set their priority or status together, to draft test cases for them, or to delete them. Press a row to open it.'],
    ['tab.Cases', 'caseNew', 'New test case', 'A table of steps.', 'A test case has steps: an action, test data and the expected result of each step. Link it to the requirements it verifies.'],
    ['tab.Cases', 'caseAiMenu', 'AI', 'Draft test cases with an AI or by rules.', 'Drafts test cases for requirements. Without an AI you get skeletons from the acceptance criteria.'],
    ['tab.Cases', 'caseTable', 'The test cases', 'Add to a run, automate, download.', 'Tick rows to change many at once, **Add to a run**, **Automate** them or download their wdi5 tests. The last column shows the newest result.'],
    ['tab.Matrix', 'matrixGaps', 'Only requirements without a test case', 'Show the gaps.', 'Hides the requirements that already have a test case.'],
    ['tab.Matrix', 'matrixHtml', 'Traceability', 'Requirements against test cases.', 'A dot means the test case verifies the requirement; its colour is the newest result. Click a cell to link or unlink, click a name to open it. Rows without a test are marked.'],

    // ---- Runs ----
    ['tab.Runs', 'runNew', 'New run', 'A round of testing.', 'Name the run, say the build and the environment, and choose which test cases are in it.'],
    ['tab.Runs', 'runImport', 'Upload automated results', 'Bring in the results of wdi5.', 'Reads a JUnit XML, mocha, mochawesome or wdio result file. Tests are matched to cases by the code in their name (`TC-012 Create an order`) and land in a run next to the manual ones.'],
    ['tab.Runs', 'runTable', 'The runs', 'Open one to test.', 'Each row shows the build, the environment, the results so far and whether the run is open or closed.'],

    // ---- Automation and setup ----
    ['tab.Automation', 'autoRecorder', 'Pair the recorder', 'Connect the recorder to this server.', 'Creates the token that pairs the QuickDev recorder, so a recording of your running app arrives here.'],
    ['tab.Automation', 'autoSetup', 'Upload the app', 'Tests need your app files.', 'The files tell QuickTest which controls exist, so a wdi5 test can find them.'],
    ['tab.Automation', 'autoDownload', 'Download wdi5 tests', 'All automated cases as a zip.', 'Downloads the wdi5 tests of the automated test cases.'],
    ['tab.Automation', 'autoUploadRecording', 'Upload a recording', 'A DevTools or UI5 Test Recorder export.', 'Upload a recording instead of using the recorder, then make a test case from it.'],
    ['tab.Setup', 'setupFolder', 'The app under test', 'Upload the folder of the app.', 'Choose the folder that holds **webapp** (or the whole project). `node_modules` and binaries are left out. It is the same upload QuickDev uses.'],
    ['tab.Setup', 'setupPair', 'Pair the recorder', 'Connect it to this server.', 'Opens the dialog with the address and a token for the QuickDev recorder.'],

    // ---- a requirement ----
    ['Requirement', 'reqTitle', 'What must the application do?', 'The requirement in one sentence.', 'Short and testable, for example "A buyer can create an order".'],
    ['Requirement', 'reqAcceptance', 'Acceptance criteria', 'One criterion per line.', 'What must be true for the requirement to be met. The AI and the rules use them to write test cases.'],
    ['Requirement', 'reqImprove', 'Improve with AI', 'Let an AI rewrite it.', 'You see the text before and after and decide whether to use the proposal. It needs an AI provider.'],
    ['Requirement', 'reqGenerate', 'Test cases with AI', 'Draft test cases for this requirement.', 'You review the draft and save only the ticked ones.'],
    ['Requirement', 'reqLinks', 'Verified by', 'The test cases that check this.', 'Choose the test cases that verify the requirement. A requirement without one shows as a gap.'],
    ['Requirement', 'reqSave', 'Save', 'Save your changes.', 'Saves the requirement. The button is on when something changed.'],

    // ---- a test case ----
    ['Case', 'caseTitle', 'What is verified?', 'The test case in one sentence.', 'Short, so the list is readable, for example "Create an order".'],
    ['Case', 'caseSave', 'Save', 'Save the test case.', 'Saves your changes and keeps the earlier version in the history, where you can restore it.'],
    ['Case', 'caseImprove', 'Improve with AI', 'Let an AI rewrite the steps.', 'You see the case before and after. It needs an AI provider.'],
    ['Case', 'caseAutomate', 'Automate', 'Make a wdi5 test from the steps.', 'Builds a wdi5 test from the steps. With an AI it picks controls from your app; without, it finds controls by the names in quotes in the steps ("Click the "Create" button"). A step whose control is not found stays switched off, with the reason.'],
    ['Case', 'stepAdd', 'Add step', 'One action per step.', 'Add the action, the test data and the expected result. Use the arrows to move a step.'],
    ['Case', 'stepPaste', 'Paste steps', 'Many steps at once.', 'Paste a list, one step per line, and they become steps.'],
    ['Case', 'caseReqs', 'Requirements', 'What this case verifies.', 'Choose the requirements the case verifies. They show in the traceability matrix.'],
    ['Case', 'autoApply', 'Add to project files', 'Put the wdi5 test into the app.', 'Shows the files as a difference first, in the same review as in the QuickDev designer.'],

    // ---- a run ----
    ['Run', 'runItems', 'The test cases of the run', 'Choose one to test.', 'Each case shows its result so far. Use **J** for the next and **K** for the previous case.'],
    ['Run', 'verdictPass', 'Passed', 'The case works (key P).', 'Marks the case as passed. **F** failed, **B** blocked, **S** skipped.'],
    ['Run', 'verdictFail', 'Failed', 'The case does not work (key F).', 'Marks the case as failed. Write what happened and the defect reference.'],
    ['Run', 'runActual', 'What happened', 'The overall result in words.', 'Write what you saw, especially when a step failed.'],
    ['Run', 'runDefect', 'Defect', 'A ticket number.', 'The reference of the defect you raised, so the report can show it.'],
    ['Run', 'runClose', 'Close the run', 'Finish the round of testing.', 'A closed run is final; you can reopen it. Then download the report.'],
    ['Run', 'runExport', 'Download', 'The report of the run.', 'Downloads the report as HTML (to mail or print), Excel or JUnit XML.'],
  ],
}
