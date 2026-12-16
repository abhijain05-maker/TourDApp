// The content of the Journey page: the stations (slides) and the gap analysis (table). Checked on 8 December 2026 against
// public SAP sources and against QuickDev's own code. Change the texts here; journey.js draws whatever is in this file.
//
// status of a need:  sap = SAP covers it | covered = we close the gap | partial = we close part of it | open = nobody here does yet
// link of a station: "bridge" (we close the gap), "part" (partly), "none" (no gap in the line), "loop" (the open way back)

// The apps a station links to ("app" of a station): a small link in its "We add" panel. The last slide opens QuickDev.
export const APPS = {
  quickdev: ['QuickDev', '../quickdev/index.html'],
  techgen: ['TechGen', '../techgen/index.html'],
  review: ['QuickDev Review', '../quickreview/index.html'],
  testing: ['QuickDev Testing', '../quicktest/index.html'],
  golive: ['QuickDev Go-live', '../golive/index.html'],
  design: ['QuickDev Design', '../design/index.html'],
}

export const CHECKED = '8 December 2026'

export const SOURCES = {
  roadmap: ['SAP Cloud ALM roadmap, 20 Oct 2026', 'https://d1da7yrcucvk6m.cloudfront.net/sites/572/media/3423018_SAP_Cloud_ALM_Roadmap_Overview_Schneider_20102026.pdf'],
  toolchain: ['abat: the agent-led toolchain', 'https://www.abat.de/en/wissen/blog/2026/sap-agent-led-toolchain-explained-whats-changing'],
  prompt: ['SAP Community: CAP apps from user stories', 'https://community.sap.com/t5/technology-blog-posts-by-sap/prompt-driven-development-building-full-stack-sap-cap-apps-from-user/ba-p/14288653'],
  ux: ['SAP user experience update, Q1 2026', 'https://community.sap.com/t5/technology-blog-posts-by-sap/sap-user-experience-q1-2026-update-part-9-ui-design-and-technology-for-web/ba-p/14355574'],
  mcp: ['SAP Community: UI5, CAP and Fiori MCP servers', 'https://community.sap.com/t5/technology-blog-posts-by-members/evaluating-sap-s-new-mcp-servers-ui5-cap-and-fiori-tools-in-practice/ba-p/14205611'],
  funnel: ['SAP Architecture Center: agentic code quality', 'https://architecture.learning.sap.com/news/2026/04/27/agentic-engineering'],
  lint: ['CAP documentation: cds lint', 'https://cap.cloud.sap/docs/tools/cds-lint/'],
  joule: ['SAP Build Code', 'https://www.sap.com/mena/products/technology-platform/developer-tools.html'],
  recorder: ['UI5 documentation: Test Recorder', 'https://ui5.github.io/docs/04_Essentials/test-recorder-dac59fa.html'],
  wdi5: ['SAP tutorial: wdi5 tests in CI/CD for CAP', 'https://developers.sap.com/tutorials/cicd-wdi5-cap.html'],
  cicd: ['SAP tutorial: CI/CD for CAP', 'https://developers.sap.com/tutorials/cicd-start-cap.html'],
  tricentis: ['SAP Support: ALM usage rights', 'https://support.sap.com/en/alm/usage-rights.html'],
  deploy: ['SAP Support: release and deployment management', 'https://support.sap.com/en/alm/sap-cloud-alm/implementation/sap-cloud-alm-implementation-expert-portal/change-deployment-management.html'],
  cutover: ['SAP Community: Cloud ALM as a cutover tool', 'https://community.sap.com/t5/technology-blog-posts-by-sap/sap-cloud-alm-als-cut-over-tool-vom-excel-chaos-zur-zentralen-go-live/ba-p/14525239'],
  walkme: ['SAP design system: WalkMe', 'https://www.sap.com/design-system/btp/writing-guidelines/deliverables/sap-walkme/get-started'],
  walkmePlans: ['SAP: WalkMe plans', 'https://www.sap.com/taiwan/products/hcm/walkme.html'],
  telemetry: ['CAP documentation: telemetry', 'https://cap.cloud.sap/docs/guides/integration/platform/telemetry'],
  calmNode: ['SAP Support: Cloud ALM data collection', 'https://support.sap.com/en/alm/sap-cloud-alm/operations/expert-portal/data-collection-infrastructure.html'],
}

export const STATIONS = [
  {
    key: 'requirements', name: 'Requirements', app: 'testing', link: 'part',
    title: 'Requirements: SAP collects them well',
    sap: ['Cloud ALM holds requirements, user stories and tasks', 'Its AI drafts requirements from workshop transcripts'],
    gap: ['Split a specification into requirements you can test', 'Keep Cloud ALM and the app team in step'],
    us: ['Testing drafts requirements with acceptance criteria from a specification', 'Still open: a sync with Cloud ALM'],
  },
  {
    key: 'design', name: 'Design', app: 'techgen', link: 'bridge',
    title: 'Design: from functional to technical specification',
    sap: ['Joule turns a prompt or a user story into a first CAP app', 'Planned: Cloud ALM generates solution documentation'],
    gap: ['Write the technical specification by hand', 'Remember every guideline the client has'],
    us: ['TechGen, our FS to TS generator, writes the technical specification', 'It is grounded in your development guidelines'],
  },
  {
    key: 'build', name: 'Build', app: 'quickdev', link: 'none',
    title: 'Build: SAP is strong here, so we stay out',
    sap: ['SAP Build Code and Joule generate CAP models, logic and Fiori apps', 'MCP servers give any AI assistant real CAP, Fiori and UI5 knowledge'],
    gapTitle: 'No broken track',
    gap: ['The work we care about starts once code exists'],
    us: ['We do not generate your app', 'QuickDev connects to its Git repository and works from there'],
  },
  {
    key: 'review', name: 'Review', app: 'review', link: 'bridge',
    title: 'Review: the client’s own rules are the missing check',
    sap: ['cds lint and the UI5 linter check SAP best practice', 'The CI/CD service can stop a build on lint errors'],
    gap: ['Check each pull request against the client’s guideline document', 'Explain the same mistakes again and again'],
    us: ['The guideline document becomes rules', 'Each finding names the rule, the line and a suggested fix', 'A gate and a PDF report for the client'],
  },
  {
    key: 'test', name: 'Test', app: 'testing', link: 'bridge',
    title: 'Test: from one recording to a complete UI test',
    sap: ['Cloud ALM manages tests, Tricentis automates them', 'Joule writes unit tests', 'The UI5 Test Recorder gives the code for a control', 'Planned: AI test cases in Cloud ALM'],
    gap: ['Turn snippets into a whole wdi5 flow', 'Keep that test working as the app changes'],
    us: ['Record the flow once, get a ready-to-run wdi5 project', 'Manual cases can become automated ones', 'Coverage matrix, runs and reports'],
  },
  {
    key: 'golive', name: 'Go-live', app: 'golive', link: 'bridge',
    title: 'Go-live: find what is missing before the weekend',
    sap: ['CI/CD builds, Cloud Transport Management moves the app', 'Cloud ALM tracks cutover tasks and quality gates', 'Planned for 2027: a Rollout Assistant'],
    gap: ['Find every destination, role and service the app needs', 'Write the runbook for this one app'],
    us: ['The readiness scan reads the code and lists what it needs', 'The cutover runbook is drafted from that list', 'Critical path, live timing, go or no-go'],
  },
  {
    key: 'adopt', name: 'Adopt', app: 'design', link: 'bridge',
    title: 'Adopt: your custom app needs guidance too',
    sap: ['WalkMe and SAP Companion guide users in SAP’s own apps', 'WalkMe can reach further, depending on the plan'],
    gap: ['Write the user guide for the custom app', 'Update the screenshots after every change'],
    us: ['Guided tours and in-app help from a recording', 'They live in the app’s own code', 'You preview every change before it is added'],
  },
  {
    key: 'run', name: 'Run', link: 'loop',
    title: 'Run: SAP watches the app, learning is still manual',
    sap: ['Cloud ALM monitors health and real users', 'The CAP telemetry plugin sends traces and metrics'],
    gap: ['Turn an incident into a requirement and a test'],
    us: ['Not built yet', 'This closes the loop, so it is a good next step'],
  },
]

export const NEEDS = [
  { at: 'requirements', need: 'Collect and structure requirements', sap: 'Cloud ALM holds them. AI drafts them from workshop transcripts, once it is enabled for the tenant.', left: 'Review what the AI drafted.', us: 'Not needed.', status: 'sap', src: ['toolchain', 'roadmap'] },
  { at: 'requirements', need: 'Testable requirements from a specification', sap: 'The documented AI input is a workshop transcript.', left: 'Reading the document and writing acceptance criteria.', us: 'Testing drafts requirements with acceptance criteria from the text. People review them before saving.', status: 'covered', src: ['toolchain'] },
  { at: 'requirements', need: 'Cloud ALM and QuickDev in step', sap: 'Cloud ALM offers more than 25 open APIs.', left: 'Copying between the two.', us: 'No sync yet. Excel import and export only.', status: 'open', src: ['roadmap'] },
  { at: 'design', need: 'Technical specification that follows client guidelines', sap: 'Joule goes from a prompt to code. Solution documentation in Cloud ALM is listed as up next. We found no SAP feature that writes a TS from an FS for CAP.', left: 'Writing the TS by hand.', us: 'TechGen writes it from the FS, grounded in your development guidelines, in your Word template.', status: 'covered', src: ['prompt', 'roadmap'] },
  { at: 'design', need: 'Reuse the TS in review and testing', sap: 'We found no SAP feature for this.', left: 'Moving the content to the next tool.', us: 'The TS text can feed Testing, and the guideline document can feed Review. It is copied by hand: the apps are not linked yet.', status: 'partial', src: [] },
  { at: 'build', need: 'Generate CAP and Fiori code', sap: 'SAP Build Code with Joule, and MCP servers for CAP, Fiori and UI5.', left: 'Review the generated code.', us: 'Not needed.', status: 'sap', src: ['joule', 'ux', 'mcp'] },
  { at: 'review', need: 'Check SAP best practice', sap: 'cds lint for CAP, linting in the UI5 tools, lint stage in CI/CD.', left: 'Switching it on.', us: 'Rule packs for CAP, UI5, security and JavaScript add to it.', status: 'sap', src: ['lint', 'mcp', 'cicd'] },
  { at: 'review', need: 'Check each change against the client’s own guidelines', sap: 'We found no SAP product for this. SAP architects describe building their own setup. General review tools exist outside SAP.', left: 'A senior developer checks by memory.', us: 'The guideline document becomes rules. Each pull request gets findings, a gate and a report.', status: 'covered', src: ['funnel'] },
  { at: 'review', need: 'Findings inside the pull request', sap: 'This belongs to the Git tool.', left: 'Copying findings into comments.', us: 'Findings are in QuickDev and in a PDF or Markdown report. They are not posted as comments yet.', status: 'partial', src: [] },
  { at: 'test', need: 'Unit tests', sap: 'Joule writes them, CI/CD runs them.', left: 'Review and extend them.', us: 'Not needed.', status: 'sap', src: ['joule', 'cicd'] },
  { at: 'test', need: 'Complete wdi5 test of a user flow', sap: 'The UI5 Test Recorder gives snippets that locate controls. CI/CD runs wdi5. Tricentis is included with Enterprise Support, up to 500 runs a month.', left: 'Building the whole flow from snippets.', us: 'One recording becomes a ready-to-run wdi5 project, which can be pushed to Git.', status: 'covered', src: ['recorder', 'wdi5', 'tricentis'] },
  { at: 'test', need: 'Trace requirements to test results', sap: 'Cloud ALM does this. AI test case generation is listed as up next.', left: 'Keeping it up to date.', us: 'QuickDev has it too, for teams that do not use Cloud ALM. Choose one as the leading tool.', status: 'sap', src: ['roadmap'] },
  { at: 'golive', need: 'Move the app to production', sap: 'CI/CD and Cloud Transport Management, with approval in Cloud ALM.', left: 'Setting up the pipeline.', us: 'Not needed.', status: 'sap', src: ['cicd', 'deploy'] },
  { at: 'golive', need: 'Know everything the app needs in production', sap: 'We found no SAP tool that reads a CAP project and lists this.', left: 'Collecting destinations, roles and services from memory.', us: 'The readiness scan reads the project and drafts the checklist, each item with an owner.', status: 'covered', src: [] },
  { at: 'golive', need: 'Check the production settings in BTP automatically', sap: 'Settings can be looked up one by one in the BTP cockpit.', left: 'A person confirms each item.', us: 'No live check yet. The checklist records who confirmed what.', status: 'open', src: [] },
  { at: 'golive', need: 'Plan and run the cutover', sap: 'Cloud ALM tracks tasks and quality gates, with Excel upload for dry runs. A Rollout Assistant is to come in 2027.', left: 'Writing the tasks for this one app.', us: 'A runbook drafted from the scan, with critical path, live timing and go or no-go. It overlaps with Cloud ALM: use that for the programme, ours for the app.', status: 'partial', src: ['cutover', 'roadmap'] },
  { at: 'adopt', need: 'Guidance in SAP’s own apps', sap: 'WalkMe, which follows SAP Companion.', left: 'Adapting the content.', us: 'Not needed.', status: 'sap', src: ['walkme'] },
  { at: 'adopt', need: 'Tours and help inside a custom app', sap: 'WalkMe’s higher plan covers SAP and non-SAP apps. Ask SAP what your licence includes.', left: 'Writing user guides and screenshots.', us: 'Tours and help are drafted from a recording and added to the app’s own code.', status: 'covered', src: ['walkmePlans'] },
  { at: 'run', need: 'Monitor the app', sap: 'Cloud ALM health and real user monitoring, with the CAP telemetry plugin.', left: 'Setting it up.', us: 'Not needed.', status: 'sap', src: ['calmNode', 'telemetry'] },
  { at: 'run', need: 'Turn incidents into requirements and tests', sap: 'Cloud ALM detects problems. Its roadmap aims at guided and automated resolution.', left: 'Writing the requirement and the regression test.', us: 'Not built yet.', status: 'open', src: ['roadmap'] },
]
