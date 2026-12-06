// Ready-made rules to start from, before (or next to) the company's own guidelines. A rule with `check` is also found
// without AI: the pattern runs on the added lines of the files it applies to.

const r = (code, severity, category, title, description, extra = {}) => ({ code, severity, category, title, description, ...extra })

export const PACKS = [
  {
    id: 'security',
    label: 'Security basics',
    icon: 'sap-icon://locked',
    description: 'Secrets in code, injection, unsafe HTML, weak crypto.',
    rules: [
      r('SEC-001', 'blocker', 'security', 'No credentials in code', 'Passwords, API keys, tokens and client secrets must never be committed. Read them from the environment, a service binding or the destination service.', {
        check: `(password|passwd|secret|api[_-]?key|client[_-]?secret|token)["']?\\s*[:=]\\s*["'][^"'\\s]{8,}["']`,
        checkFlags: 'i',
        examples: { bad: "const apiKey = 'AIzaSyD...'", good: 'const apiKey = process.env.API_KEY' },
      }),
      r('SEC-002', 'blocker', 'security', 'No private keys in the repository', 'Private keys and certificates with keys must not be committed.', {
        check: '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----',
      }),
      r('SEC-003', 'blocker', 'security', 'No SQL built from strings', 'Queries must use parameters (CQL, cds.ql, prepared statements). Never concatenate user input into SQL.', {
        appliesTo: '**/*.js,**/*.ts,**/*.mjs,**/*.cjs',
        check: '(SELECT|INSERT|UPDATE|DELETE)\\b[^;]*["\'`]\\s*\\+\\s*\\w|\\$\\{[^}]+\\}[^`]*\\b(WHERE|VALUES)\\b|\\b(WHERE|VALUES)\\b[^`]*\\$\\{',
        checkFlags: 'i',
        examples: { bad: 'db.run(`SELECT * FROM Books WHERE ID = ${req.data.id}`)', good: 'SELECT.from(Books).where({ ID: req.data.id })' },
      }),
      r('SEC-004', 'major', 'security', 'No hard-coded system URLs', 'Backend and system addresses come from destinations or configuration, never from code, so the same code runs in every landscape.', {
        appliesTo: '**/*.js,**/*.ts,**/*.mjs,**/*.xml,**/*.json',
        check: 'https?://[a-z0-9.-]*(s4hana|ondemand\\.com|hana\\.ondemand|\\.sap\\b|sapsystem|:44[0-9]{2}|:80[0-9]{2})',
        checkFlags: 'i',
      }),
      r('SEC-005', 'major', 'security', 'No unsafe HTML', 'Do not insert unescaped text as HTML (innerHTML, html(), core:HTML with user data). Escape it or use controls that escape.', {
        appliesTo: '**/*.js,**/*.ts,**/*.xml',
        check: '\\.innerHTML\\s*=(?!\\s*["\'`]\\s*["\'`])|document\\.write\\(',
      }),
      r('SEC-006', 'major', 'security', 'No eval or dynamic code', 'eval, new Function and string timers run text as code and must not be used.', {
        appliesTo: '**/*.js,**/*.ts,**/*.mjs',
        check: '\\beval\\s*\\(|new\\s+Function\\s*\\(|set(Timeout|Interval)\\s*\\(\\s*["\'`]',
      }),
      r('SEC-007', 'major', 'security', 'Check authorisation on every service', 'Every CAP service and entity that is not public has @requires or @restrict.', { appliesTo: '**/*.cds' }),
    ],
  },
  {
    id: 'cap',
    label: 'SAP CAP (Node.js)',
    icon: 'sap-icon://database',
    description: 'Services, CDS models, handlers, error handling in CAP.',
    rules: [
      r('CAP-001', 'major', 'correctness', 'Reject with a status and a message', 'Handlers report problems with req.reject / req.error (status + user text), not by throwing plain strings or returning nothing.', {
        appliesTo: 'srv/**/*.js,srv/**/*.ts',
        check: 'throw\\s+["\'`]',
      }),
      r('CAP-002', 'major', 'performance', 'No queries in loops', 'Read what is needed in one query (where … in, expands), not one query per row in a loop.', { appliesTo: 'srv/**/*.js,srv/**/*.ts' }),
      r('CAP-003', 'minor', 'maintainability', 'Use cds.log, not console', 'Log with cds.log(<module>) so levels and formats are controlled centrally.', {
        appliesTo: 'srv/**/*.js,srv/**/*.ts',
        check: '\\bconsole\\.(log|debug|info)\\s*\\(',
      }),
      r('CAP-004', 'minor', 'naming', 'Entity and type names', 'Entities are capitalised plurals (Books, SalesOrders); elements are camelCase; use the aspects cuid and managed.', { appliesTo: '**/*.cds' }),
      r('CAP-005', 'major', 'correctness', 'Validate input', 'Check required fields and ranges with @mandatory / @assert or in a before handler; do not trust the client.', { appliesTo: '**/*.cds,srv/**/*.js,srv/**/*.ts' }),
      r('CAP-006', 'minor', 'docs', 'Texts of messages in i18n', 'User-facing messages of the service come from i18n bundles (messages.properties), not literal strings.', { appliesTo: 'srv/**/*.js,srv/**/*.ts' }),
    ],
  },
  {
    id: 'ui5',
    label: 'SAPUI5 / Fiori',
    icon: 'sap-icon://sap-ui5',
    description: 'Views, controllers, i18n, bindings and Fiori guidelines.',
    rules: [
      r('UI5-001', 'major', 'i18n', 'Texts in i18n', 'Every text a user sees comes from the i18n model ({i18n>key}), not a literal in the view or controller.', {
        appliesTo: '**/*.view.xml,**/*.fragment.xml',
        check: '\\b(text|title|placeholder|tooltip|label)="(?!\\{)[A-Za-z][^"]{2,}"',
      }),
      r('UI5-002', 'major', 'correctness', 'No synchronous loading', 'Use sap.ui.define / sap.ui.require and async loading; no jQuery.sap.require, sap.ui.requireSync or synchronous XHR.', {
        appliesTo: '**/*.js,**/*.ts',
        check: 'jQuery\\.sap\\.require|sap\\.ui\\.requireSync|async:\\s*false',
      }),
      r('UI5-003', 'major', 'maintainability', 'No access to private or DOM internals', 'Do not use private members (_methods) of UI5 controls or query their DOM; use the public API.', {
        appliesTo: '**/*.js,**/*.ts',
        check: '\\.\\$\\(\\)\\.|getDomRef\\(\\)\\.querySelector|\\.(_[a-z]\\w+)\\(',
      }),
      r('UI5-004', 'minor', 'maintainability', 'Stable IDs for controls', 'Controls a test, a tour or a personalisation refers to have a stable id in the view.', { appliesTo: '**/*.view.xml,**/*.fragment.xml' }),
      r('UI5-005', 'minor', 'ux', 'Accessible labels', 'Inputs have a Label (labelFor) and icon-only buttons have a tooltip.', { appliesTo: '**/*.view.xml,**/*.fragment.xml' }),
      r('UI5-006', 'minor', 'naming', 'Controller code style', 'Event handlers start with "on" (onSave); private helpers start with "_"; no global variables.', { appliesTo: '**/controller/**/*.js,**/controller/**/*.ts' }),
    ],
  },
  {
    id: 'js',
    label: 'JavaScript / TypeScript',
    icon: 'sap-icon://syntax',
    description: 'Clean code: errors, async, naming, dead code.',
    rules: [
      r('JS-001', 'major', 'correctness', 'Handle promise errors', 'Every promise is awaited inside try / catch or has a .catch; no fire-and-forget calls that can fail silently.', { appliesTo: '**/*.js,**/*.ts,**/*.mjs' }),
      r('JS-002', 'minor', 'maintainability', 'No commented-out code', 'Remove dead code instead of commenting it out; Git keeps the history.', {
        appliesTo: '**/*.js,**/*.ts,**/*.mjs',
        check: '^\\s*//\\s*(const|let|var|if|for|return|function|await)\\b',
      }),
      r('JS-003', 'minor', 'maintainability', 'No debugger statements', 'Remove debugger statements before committing.', {
        appliesTo: '**/*.js,**/*.ts,**/*.mjs',
        check: '^\\s*debugger\\s*;?\\s*$',
      }),
      r('JS-004', 'minor', 'naming', 'Clear names', 'Names say what a thing is or does; no single letters except loop counters, no abbreviations only the author knows.', { appliesTo: '**/*.js,**/*.ts,**/*.mjs' }),
      r('JS-005', 'minor', 'correctness', 'Strict equality', 'Use === and !== instead of == and !=.', {
        appliesTo: '**/*.js,**/*.ts,**/*.mjs',
        check: '[^=!<>]==[^=]|!=[^=]',
      }),
      r('JS-006', 'info', 'testing', 'Tests for new logic', 'New logic comes with a unit test, or the pull request says why not.', {}),
    ],
  },
]

export const packById = (id) => PACKS.find((p) => p.id === id) ?? null
