// The vocabulary of QuickReview. The app draws its chips, filters and colours from reviewMeta(), so a new category or
// severity needs no change of the UI.

export const SEVERITIES = [
  { id: 'blocker', label: 'Blocker', state: 'Error', icon: 'sap-icon://status-negative', weight: 10, hint: 'Must be fixed before merging' },
  { id: 'major', label: 'Major', state: 'Warning', icon: 'sap-icon://status-critical', weight: 5, hint: 'Should be fixed in this change' },
  { id: 'minor', label: 'Minor', state: 'Information', icon: 'sap-icon://status-inactive', weight: 2, hint: 'Worth fixing, not urgent' },
  { id: 'info', label: 'Info', state: 'None', icon: 'sap-icon://hint', weight: 0, hint: 'A tip or a question' },
]

export const CATEGORIES = [
  { id: 'security', label: 'Security', icon: 'sap-icon://locked' },
  { id: 'correctness', label: 'Correctness', icon: 'sap-icon://error' },
  { id: 'performance', label: 'Performance', icon: 'sap-icon://performance' },
  { id: 'maintainability', label: 'Maintainability', icon: 'sap-icon://wrench' },
  { id: 'naming', label: 'Naming & style', icon: 'sap-icon://text-formatting' },
  { id: 'i18n', label: 'Texts & i18n', icon: 'sap-icon://globe' },
  { id: 'ux', label: 'UI & accessibility', icon: 'sap-icon://accessibility' },
  { id: 'testing', label: 'Testing', icon: 'sap-icon://lab' },
  { id: 'docs', label: 'Documentation', icon: 'sap-icon://document-text' },
  { id: 'general', label: 'General', icon: 'sap-icon://checklist-item' },
]

export const KINDS = [
  { id: 'pr', label: 'Pull request', icon: 'sap-icon://merge' },
  { id: 'range', label: 'Commit range', icon: 'sap-icon://process' },
  { id: 'commit', label: 'Single commit', icon: 'sap-icon://commit' },
]

export const PROVIDERS = [
  { id: 'github', label: 'GitHub', icon: 'sap-icon://source-code', example: 'https://github.com/my-org/my-repo', tokenHelp: 'A fine-grained personal access token with "Contents: read" and "Pull requests: read" on this repository; "read and write" to push from QuickDev.' },
  { id: 'azure', label: 'Azure DevOps', icon: 'sap-icon://cloud', example: 'https://dev.azure.com/my-org/my-project/_git/my-repo', tokenHelp: 'A personal access token with the scope "Code (Read)"; "Code (Read & write)" to push from QuickDev.' },
]

export const FINDING_STATES = [
  { id: 'open', label: 'Open' },
  { id: 'accepted', label: 'Will fix' },
  { id: 'dismissed', label: 'Dismissed' },
]

/** What a review skips unless the project says otherwise. */
export const DEFAULT_SKIP = [
  '**/package-lock.json',
  '**/yarn.lock',
  '**/pnpm-lock.yaml',
  '**/*.min.js',
  '**/*.map',
  'gen/**',
  'dist/**',
  '**/dist/**',
  '**/node_modules/**',
  'mta_archives/**',
  '**/*.svg',
  '**/*.png',
  '**/*.jpg',
  '**/*.gif',
  '**/*.ico',
  '**/*.pdf',
  '**/*.zip',
]

export const DEFAULT_SETTINGS = {
  skip: [], // extra patterns, added to DEFAULT_SKIP
  general: true, // also report problems no rule names (bugs, security), as category "general" and rule GEN
  gate: { blocker: 0, major: 3 }, // the review fails with more than this many open findings
  maxFiles: 80,
  minConfidence: 'medium',
}

export const SEVERITY_IDS = SEVERITIES.map((s) => s.id)
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id)
export const severityRank = (id) => {
  const i = SEVERITY_IDS.indexOf(id)
  return i < 0 ? SEVERITY_IDS.length : i
}

export function reviewMeta(packs = []) {
  return {
    severities: SEVERITIES,
    categories: CATEGORIES,
    kinds: KINDS,
    providers: PROVIDERS,
    states: FINDING_STATES,
    defaultSkip: DEFAULT_SKIP,
    defaultSettings: DEFAULT_SETTINGS,
    packs: packs.map((p) => ({ id: p.id, label: p.label, description: p.description, icon: p.icon, rules: p.rules.length })),
  }
}
