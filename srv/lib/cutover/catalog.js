// What a cutover plan is made of. The designer reads this list (cutoverMeta), so a new phase or status is one entry here;
// no designer change is needed. `order` is the order on the screen and in the runbook.
/**
 * The phases of a cutover, in the order of the runbook. A phase with `offPlan: true` is not part of the planned time or the
 * progress: it only happens after the decision (hypercare) or when the decision is no-go (rollback).
 */
export const PHASES = [
  {
    id: 'prepare',
    label: 'Pre-deployment',
    icon: 'sap-icon://task',
    description:
      'Before the window: the backend (S/4HANA user, authorizations, services), destinations, Cloud Connector, service instances and settings that must be in place.',
  },
  {
    id: 'freeze',
    label: 'Freeze',
    icon: 'sap-icon://locked',
    description: 'Stop changes in the source system and make sure you can go back.',
  },
  {
    id: 'execute',
    label: 'Deployment',
    icon: 'sap-icon://action',
    description:
      'Build and deploy the application: the MTA, the database (HDI) and the XSUAA instance.',
  },
  {
    id: 'post',
    label: 'Post-deployment',
    icon: 'sap-icon://wrench',
    description:
      'Right after the deployment: check the start, assign the roles, update Work Zone and process automation, load reference data.',
  },
  {
    id: 'verify',
    label: 'Verify',
    icon: 'sap-icon://sys-enter-2',
    description: 'Check that everything works in the target system, with a test user.',
  },
  {
    id: 'decide',
    label: 'Go / no-go',
    icon: 'sap-icon://flag',
    description: 'The decision to stay on the new system or go back, and telling the users.',
  },
  {
    id: 'hypercare',
    label: 'Hypercare',
    icon: 'sap-icon://hint',
    description:
      'After go-live: watch logs and alerts, collect feedback, close the cutover. These steps are not part of the planned time.',
    offPlan: true,
  },
  {
    id: 'rollback',
    label: 'Rollback',
    icon: 'sap-icon://undo',
    description: 'Only when the decision is no-go. These steps are not part of the planned time.',
    offPlan: true,
  },
].map((p, order) => ({ offPlan: false, ...p, order }))

export const PHASE_IDS = new Set(PHASES.map((p) => p.id))
/** True for a phase that is outside the planned time and the progress (hypercare, rollback). */
export const isOffPlan = (id) => PHASES.find((p) => p.id === id)?.offPlan === true
export const phaseOrder = (id) => PHASES.find((p) => p.id === id)?.order ?? PHASES.length

/** What a task can be. `planned` is the start. */
export const STATUSES = [
  { id: 'planned', label: 'Planned', state: 'None', icon: 'sap-icon://pending' },
  { id: 'running', label: 'Running', state: 'Information', icon: 'sap-icon://play' },
  { id: 'done', label: 'Done', state: 'Success', icon: 'sap-icon://sys-enter-2' },
  { id: 'blocked', label: 'Blocked', state: 'Error', icon: 'sap-icon://error' },
  { id: 'skipped', label: 'Skipped', state: 'None', icon: 'sap-icon://sys-minus' },
]
export const STATUS_IDS = new Set(STATUSES.map((s) => s.id))

/** A plan is for a rehearsal, a test landscape or the production system. */
export const PLAN_TYPES = [
  { id: 'rehearsal', label: 'Rehearsal', icon: 'sap-icon://lab' },
  { id: 'landscape', label: 'Test landscape', icon: 'sap-icon://tree' },
  { id: 'production', label: 'Production', icon: 'sap-icon://shield' },
]
export const PLAN_TYPE_IDS = new Set(PLAN_TYPES.map((t) => t.id))

export const PLAN_STATUSES = [
  { id: 'draft', label: 'Draft', state: 'None', icon: 'sap-icon://edit' },
  { id: 'running', label: 'Running', state: 'Information', icon: 'sap-icon://play' },
  { id: 'done', label: 'Finished', state: 'Success', icon: 'sap-icon://sys-enter-2' },
  { id: 'cancelled', label: 'Cancelled', state: 'None', icon: 'sap-icon://cancel' },
]
export const PLAN_STATUS_IDS = new Set(PLAN_STATUSES.map((s) => s.id))

export const DECISIONS = [
  { id: 'go', label: 'Go', state: 'Success', icon: 'sap-icon://sys-enter-2' },
  { id: 'nogo', label: 'No-go', state: 'Error', icon: 'sap-icon://error' },
]
export const DECISION_IDS = new Set(DECISIONS.map((d) => d.id))

export const meta = () => ({
  phases: PHASES,
  statuses: STATUSES,
  planTypes: PLAN_TYPES,
  planStatuses: PLAN_STATUSES,
  decisions: DECISIONS,
})
