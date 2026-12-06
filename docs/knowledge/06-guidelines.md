# Guidelines and rules of a project

## Guidelines belong to the project
Page: settings.guidelines
Every project has its own guidelines and rules: different clients have different coding standards. They are in the project's Settings › Guidelines. Reviews of the project check only its own rules.

## Rule packs
Page: settings.guidelines
Ready-made packs to start from: Security (secrets, injection, unsafe calls), CAP (SAP CAP service and model practice), UI5 (SAPUI5 practice) and JavaScript. "Add rule pack" adds the rules the project does not have yet. Ask the agent "add the security rule pack".

## Upload a guideline document
Page: settings.guidelines
Upload the client's coding guideline (PDF, Word, Markdown or text) or paste it. QuickDev proposes rules from it (with AI precise rules with severity, file patterns and examples; without AI one rule per requirement it finds), you choose which to keep. Every rule remembers the document and section it comes from, so a finding can quote it.

## Copy from another project
Page: settings.guidelines
Projects of the same client share their standards: "Copy from project" brings the guidelines and rules of another project into this one. Rules with a code this project already has are left out.

## Edit rules
Page: settings.guidelines
A rule has a code (SEC-004), a title, a description, a severity, a category, the files it applies to (patterns like **/*.js) and optionally a pattern (a regular expression) that finds it in added lines without AI. Rules can be switched off without deleting them.
