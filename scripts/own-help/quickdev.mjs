// The help of the QuickDev shell (app/quickdev): the header, the side menu, Home and the project dashboard. The areas
// (Design, Review, Testing, Go-live, Settings) have help of their own, which the Help button shows while one is open.
// `npm run help:own` turns this into app/quickdev/tourd/help.json. Each topic: [view, control id, title, summary, text, note?].

export default {
  app: 'quickdev',
  helpId: 'quickdev-shell',
  title: 'QuickDev help',
  viewPrefix: 'quickdev.view.',
  options: { panelTitle: 'QuickDev help', buttonPosition: 'none' },
  topics: [
    // ---- the header and the menu ----
    ['App', 'navToggle', 'Menu', 'Show or hide the side menu.', 'The menu shows **Home** and the areas of the open project: Specification, Design, Review, Testing, Go-live, Files and Settings. The area that is open unfolds its sections. QuickDev remembers whether you keep it open.'],
    ['App', 'brand', 'QuickDev', 'Back to Home.', 'Opens Home, the list of all your projects.'],
    ['App', 'projectSwitch', 'Switch project', 'Open another project on the same page.', 'Lists your newest projects. Choosing one keeps you in the same area and section, for example the reviews of the other project.'],
    ['App', 'crumb', 'Where you are', 'The area and section that are open.', 'For example **Testing › Runs**. Use the side menu to go to another section.'],
    ['App', 'searchButton', 'Search or jump to', 'Pages, projects and commands (Ctrl+K).', 'Type a few letters of a page, a project or an action and press Enter. The last line sends what you typed to the QuickDev Agent.'],
    ['App', 'agentButton', 'QuickDev Agent', 'Ask it to do things for you (Ctrl+J).', 'The agent knows QuickDev and acts in it: "how are my projects?", "review my latest PR", "create a project from https://github.com/...", "scan readiness". Anything that changes data is shown as a card first and only happens when you press its button. It never asks for a token or password.'],
    ['App', 'refreshButton', 'Refresh', 'Read this page again.', 'Shows what changed on the server since you opened the page, for example by a colleague, the recorder or another tab. Works on every page. A page with changes that are not saved keeps them and tells you.'],
    ['App', 'aiButton', 'The AI in use', 'Which AI provider is on.', 'QuickDev uses one AI provider for every AI feature and for the agent: Google Gemini or SAP AI Core. The administrator sets it on the server. Press it to see the state. Without AI everything still works with rules.'],
    ['App', 'appsButton', 'Apps', 'Open one area as an app of its own.', 'Specification (TechGen), Design, Review, Testing and Go-live also work as separate apps, for people who need only one of them. They open in a new tab with the same project and the same data. The address can be kept as a bookmark.'],
    ['App', 'recorderButton', 'Recorder', 'Record a flow of your app.', 'Pairs the QuickDev browser extension with this server. Then record what you do in your running app; the recording arrives under **Design › Recordings** and becomes a tour, help or a test.'],
    ['App', 'helpButton', 'Help', 'The help of the page you are on.', 'Shows a **?** next to the controls of the page and their topics in this panel. Each area has its own help; it follows you when you change pages. Press again to close it.'],
    ['App', 'themeButton', 'Appearance', 'Light or dark.', 'Switches between the light and the dark theme. QuickDev remembers your choice.'],
    ['App', 'sideNav', 'Areas of the project', 'In the order of the project\'s life.', '**Specification** (the technical specification, written from the functional one), **Design** (recordings, tours, help), **Review** (code reviews), **Testing** (requirements, test cases, runs, automation), **Go-live** (readiness, cutover), **Files** and **Settings** (repository, guidelines, review settings). An area whose step the project skips is greyed out and still works.'],

    // ---- Home ----
    ['Home', 'hero', 'Start here', 'Ask the agent, and the five steps of a project.', 'Type a question in the box (or press a suggestion) and the QuickDev Agent answers. The five steps show the order of a project\'s life: Specification, Design, Review, Testing, Go-live. The numbers count your projects, failing tests, reviews, blocked projects and coming go-lives.'],
    ['Home', 'projectSearch', 'Search projects', 'By name or description.', 'Shows only the projects whose name or description contains the text.'],
    ['Home', 'homeFilter', 'Needs attention', 'Only projects with something to do.', '**Needs attention** shows the projects with failing tests, a review that failed its gate, readiness checks that do not work, a review that is running, open readiness checks or a pass rate below 100%.'],
    ['Home', 'newProjectButton', 'New project', 'Start the project wizard.', 'Three steps: **1 Name** of the app, **2 Code**: the Git repository (public needs no token, private needs one) or an upload for a demo, **3 Guidelines**: rule packs, or the guidelines of another project of the same client. The files are then pulled in the background.'],
    ['Home', 'grid', 'Your projects', 'One card per project.', 'Each card shows the state of every area: specifications, design, the pass rate of the tests, the reviews and the readiness, with what needs attention. Press a card to open the project\'s dashboard.'],

    // ---- the project dashboard ----
    ['Dashboard', 'dashHtml', 'Where the project is', 'One card per area, and the next step.', 'The steps at the top (Specification, Files, Design, Review, Testing, Go-live) show where the project is. A project that does without a step skips it: **Skip** next to the specification and the current step, or the skip button that shows when you point at a later step; **Use again** takes it back in. The bar below the steps starts the technical specification, or opens the latest one. Each card shows the numbers of an area and opens it; a skipped area stays usable but is greyed out. Below are what needs attention (failing tests, blocking findings, broken readiness checks), the next useful step and the recent activity.'],
  ],
}
