// The help of TechGen (app/techgen) as the Specification area of QuickDev. `npm run help:own` turns this into
// app/techgen/tourd/help.json. Each topic: [view, control id, title, summary, text, note?].

export default {
  app: 'techgen',
  helpId: 'techgen',
  title: 'QuickDev specification help',
  viewPrefix: 'techgen.view.',
  options: { panelTitle: 'QuickDev help', buttonPosition: 'none' },
  topics: [
    // ---- the specifications of the project ----
    ['Specs', 'skipStepButton', 'Skip this step', 'For a project without a technical specification.', 'The dashboard and Home move on to the next step. The area stays in the menu, greyed out; **Use this step again** takes it back in.'],
    ['Specs', 'startCard', 'From FS to TS', 'What you need, and what you get.', 'You need at least one guideline and one Word template (uploaded once, for all projects) and the functional specification. You get the technical specification in your Word template.'],
    ['Specs', 'addExistingButton', 'Add existing', 'A specification made in the separate TechGen app.', 'Lists the specifications that belong to no project yet; the list is empty when there are none. The one you choose moves into this project with all its versions; it stays visible in TechGen too.'],
    ['Specs', 'newSpecButton', 'New specification', 'Write another one for this project.', 'Opens the steps: guidelines, Word template, functional specification, details. A project can have several specifications, for example one per app or interface.'],
    ['Specs', 'docList', 'Specifications', 'One card per document.', 'Press the title to read the latest version and to ask for changes. **Word** downloads it, **Versions** lists all its versions.'],

    // ---- write one ----
    ['Main', 'guidelineMultiCombo', 'Guidelines', 'The rules the specification follows.', 'Choose one or more. Only the parts that fit the functional specification are sent to the AI.'],
    ['Main', 'wordTemplateSelect', 'Word template', 'The look and the sections of the document.', 'Every section of the template is in the result. What the functional specification does not say is written as "To be confirmed".'],
    ['Main', 'fsUploader', 'Specification files', 'The functional specification, the integration files, or both.', 'Word (.docx), PDF with text or text. For an integration: the iFlow export of SAP Integration Suite (.zip) or its files (.iflw, .mmap, .groovy, .prop, .propdef, .wsdl, .xsd, .edmx, MANIFEST.MF). Screenshots (.png, .jpg): the AI writes down what they show when they are uploaded. A scanned PDF has no text: upload the Word file instead. **Remove** next to a file takes it out again, **Remove All** empties the list.'],
    ['Main', 'integrationStrip', 'Integration files found', 'An iFlow makes it an integration specification.', 'Sender, receiver, adapters, steps, mappings, scripts and parameters are then taken from the files and fill the tables of your template. Change the type under **Specification type** in the next step.'],
    ['Main', 'aiSelect', 'AI', 'The AI that writes the specification.', 'Google Gemini or SAP AI Core, as far as they are set up on the server.'],
    ['Main', 'specTypeSelect', 'Specification type', 'Integration or general.', '**Detect from the files** chooses Integration when an iFlow is among them (also inside a .zip). **Integration** writes an interface design document of SAP Integration Suite; **General** any other technical specification.'],
    ['Main', 'projectSelect', 'QuickDev project', 'Only in the separate TechGen app.', 'The specification then appears in this project in QuickDev. Inside QuickDev it always belongs to the open project.'],
    ['Main', 'titleInput', 'Title', 'The title of the document.', 'It is also the name of the Word file and of the card in the list.'],
    ['Main', 'instructionsArea', 'Special instructions', 'What else the AI should know.', 'For example "Use managed approuter" or "Describe the error handling in detail".'],

    // ---- the result ----
    ['Result', 'finalizeButton', 'Finalize', 'Mark this version as final.', 'Read the document first: open points say "To be confirmed". You can still make a new version later.'],
    ['Result', 'docxButton', 'Download DOCX', 'The document in your Word template.', 'Word may ask to update the table of contents when you open it.'],
    ['Result', 'refinementInstructionArea', 'What should be different?', 'Say it in your words and name the section.', 'For example "Add the error codes to Error Handling". Only the sections your instruction is about change; the others stay exactly as they are.'],
    ['Result', 'changeUploader', 'Attach files', 'New sources for this change.', 'An updated functional specification, integration files, an error list or screenshots (.png, .jpg). Paste a screenshot into the box with **Ctrl+V**. **Regenerate** works them into the specification, also without an instruction; the AI writes down what a screenshot shows when it is uploaded. Attached files stay with the specification for later versions.'],
    ['Result', 'resultAiSelect', 'AI for the change', 'Another AI can make the next version.', 'Use it to compare two AI services on the same document. Every result is a version of its own.'],
    ['HistoryDetail', 'versionList', 'Versions', 'Every version, the newest first.', 'Each one says what was changed, added or removed. Open an older version to read it or to continue from there.'],

    // ---- guidelines and templates ----
    ['Settings', 'gName', 'Guideline', 'Development guidelines for specifications.', 'Enter a name, choose the file and upload it. These guidelines are for writing specifications and shared by all projects; the rules of the code review are in **Settings › Guidelines** of the project.'],
    ['Settings', 'guidelineUploader', 'Guideline file', 'Word, PDF with text, or text.', 'The text is split into parts; each specification uses the parts that fit.'],
    ['Settings', 'wordTemplateUploader', 'Word template', 'The empty specification of the client, as .docx.', 'Cover, logo, header, footer and styles are kept. The headings become the sections of the specification: use the heading styles of Word. Tables inside the sections stay and are filled in place (labels, header rows, captions such as "Mapping").'],
  ],
}
