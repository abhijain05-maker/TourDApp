// Drafting a runbook from the readiness checklist: what a person usually has to DO for each thing the project depends on.
// The rules are data, so a new kind of task is one entry. A rule makes tasks for every readiness item that matches
// (`per`), or tasks that are needed once when something matches (`once`). Every task has a stable `sourceKey`, so a
// second draft recognises it and does not make it twice.
//
// The phases follow a CAP application that talks to an S/4HANA backend: before the deployment the backend and the
// connection are made ready (user, authorizations, services, destinations, Cloud Connector), the deployment builds and
// deploys the MTA, after it the roles, Work Zone and process automation are set, then the result is verified. The
// S/4HANA tasks name both variants (S/4HANA Cloud and on-premise / private cloud) in one task, because a project does not
// say which one it talks to.

/** @typedef {{category: string, kind: string, title: string, itemKey: string, severity?: string, attrs?: object, verify?: string[]}} Item */

const steps = (item) => (item.verify ?? []).map((s, i) => `${i + 1}. ${s}`).join('\n')
const isApi = (i) => i.category === 'apis' && /^(odata|service|direct-call)/.test(i.kind)
/** A destination that points to another module of the project (a ~{...} placeholder of the MTA) is not a backend. */
const isInternal = (i) => String(i.attrs?.url ?? '').startsWith('~{')
/** The project talks to a backend: it calls a service, or has a destination that leaves the project. */
const hasBackend = (items) =>
  items.some((i) => isApi(i) || (i.category === 'destinations' && !isInternal(i)))

/** What every cutover of a CAP application has, whatever the project contains. */
const STANDARD = [
  {
    id: 'std:confirm',
    phase: 'prepare',
    title: 'Confirm the plan, the owners and the time window with everyone involved',
    minutes: 30,
  },
  {
    id: 'std:mtaext',
    phase: 'prepare',
    title: 'Fill the MTA extension descriptor for the target landscape',
    detail:
      'Values that differ per landscape (destination URLs, service plans, instance names, memory) are in the .mtaext for this target, without secrets. cf target points to the right org and space; the user can deploy there.',
    minutes: 20,
  },
  {
    id: 'std:freeze',
    phase: 'freeze',
    title: 'Freeze changes and transports in the source system',
    minutes: 15,
  },
  {
    id: 'std:backup',
    phase: 'freeze',
    title: 'Write down the current versions and settings so you can go back',
    detail:
      'App version (the mtar), destination URLs, role collection assignments, service instance names, the values of environment variables.',
    minutes: 20,
  },
  {
    id: 'std:build',
    phase: 'execute',
    title: 'Build the application',
    detail:
      'cds build --production, then mbt build -t gen --mtar app.mtar (or the pipeline). The build finishes without errors and the mtar is the version that was tested.',
    minutes: 10,
  },
  {
    id: 'std:deploy',
    phase: 'execute',
    title: 'Deploy the application to the target subaccount',
    detail:
      'cf deploy gen/app.mtar -e <target>.mtaext (or the pipeline). Wait until every module is started and the deployment says it finished.',
    rollback: 'Redeploy the previous version of the application (the mtar that was written down).',
    minutes: 30,
  },
  {
    id: 'std:health',
    phase: 'post',
    title: 'Check that the application started',
    detail:
      'cf apps: every module is started. cf logs <app> --recent: no error in the start-up log (a missing destination, a missing service binding or a failed database deployment shows here). The approuter answers.',
    minutes: 10,
  },
  {
    id: 'std:data',
    phase: 'post',
    title: 'Load the initial or reference data if the app needs it',
    detail:
      'The reference data (CSV files under db/data, or a data load) is in the target database. Skip this task when the app has none.',
    minutes: 15,
  },
  {
    id: 'std:smoke',
    phase: 'verify',
    title: 'Smoke test with a test user: log on, open every app, read and change one record',
    minutes: 30,
  },
  {
    id: 'std:decision',
    phase: 'decide',
    title: 'Go / no-go decision',
    detail:
      'Look at the readiness gate above and at the results of the smoke test. Write the decision on the plan.',
    minutes: 15,
  },
  {
    id: 'std:announce',
    phase: 'decide',
    title: 'Tell the users that the system is available',
    minutes: 10,
  },
  {
    id: 'std:watch',
    phase: 'hypercare',
    title: 'Watch the logs and alerts for errors',
    detail:
      'cf logs, application logging or SAP Cloud ALM. 401 and 403 mean a role or a login is missing, 404 and 503 a service or a destination, a timeout the connection to the backend.',
    minutes: 60,
  },
  {
    id: 'std:feedback',
    phase: 'hypercare',
    title: 'Collect the feedback of the first users and fix quick problems',
    minutes: 60,
  },
  {
    id: 'std:close',
    phase: 'hypercare',
    title: 'Close the cutover: lift the freeze and write down what changed',
    detail:
      'The freeze in the source system is lifted. The plan, the decision and the log are kept.',
    minutes: 30,
  },
  {
    id: 'std:back',
    phase: 'rollback',
    title: 'Go back: redeploy the previous version and restore the old settings',
    detail: 'Use what was written down in "Write down the current versions and settings".',
    minutes: 45,
  },
]

export const RULES = [
  // ---- before the deployment: the backend and the connection to it ----
  {
    id: 's4-access',
    once: hasBackend,
    make: () => [
      {
        phase: 'prepare',
        title:
          'Set up the technical access to the S/4HANA backend (user, authorizations, arrangement)',
        detail: [
          'S/4HANA Cloud: Communication Systems app: a communication system for this BTP subaccount. Communication Users app: the communication user. Communication Arrangements app: one arrangement for each communication scenario the app uses (see the service tasks below).',
          'On-premise / private cloud: SU01: a technical (system) user, or the users of principal propagation. PFCG: a role with the authorization S_SERVICE for the services and the business authorizations the app needs (for example for business partners); assign it to the user.',
          'Write down the user and the arrangement: the destination uses them.',
        ].join('\n'),
        rollback:
          'Lock the technical user again, or remove the arrangement, if it was made only for this cutover.',
        minutes: 30,
      },
    ],
  },
  {
    id: 'cloud-connector',
    once: hasBackend,
    make: () => [
      {
        phase: 'prepare',
        title: 'Allow the S/4HANA system in the Cloud Connector (on-premise / private cloud)',
        detail: [
          'Skip this task for S/4HANA Cloud: it is reached over the internet.',
          'Cloud Connector administration: the subaccount is connected. Cloud To On-Premise: a system mapping with the virtual host and port that the destination uses, and the resources (the /sap/opu/odata paths) that are allowed.',
          'Check availability of the internal host shows a green state.',
        ].join('\n'),
        minutes: 20,
      },
    ],
  },
  {
    id: 'trust',
    once: hasBackend,
    make: () => [
      {
        phase: 'prepare',
        title: 'Check the trust and the login method between BTP and S/4HANA',
        detail: [
          'The authentication of the destination is one the backend accepts: BasicAuthentication (technical user), OAuth2ClientCredentials or OAuth2SAMLBearerAssertion (S/4HANA Cloud: the OAuth client and the SAML trust in the communication system), PrincipalPropagation (on-premise: the Cloud Connector system certificate is trusted in STRUST and mapped in CERTRULE).',
          'The certificates in use are valid beyond the cutover date.',
        ].join('\n'),
        minutes: 20,
      },
    ],
  },
  {
    id: 'api',
    per: isApi,
    make: (i) => [
      {
        phase: 'prepare',
        title: `Activate service ${i.title}`,
        detail: steps(i),
        rollback: `Deactivate service ${i.title} again if it was not active before.`,
        minutes: 20,
      },
      {
        phase: 'verify',
        title: `Check that ${i.title} answers`,
        minutes: 5,
        suffix: 'check',
      },
    ],
  },
  {
    id: 'destination',
    per: (i) => i.category === 'destinations',
    make: (i) => [
      {
        phase: 'prepare',
        title: `Create or update destination ${i.title}`,
        detail: steps(i),
        rollback: `Restore the previous URL and authentication of destination ${i.title}.`,
        minutes: 15,
      },
      {
        phase: 'verify',
        title: `Check the connection of destination ${i.title}`,
        minutes: 5,
        suffix: 'check',
      },
    ],
  },
  {
    id: 'instance',
    per: (i) => i.kind === 'service-instance',
    make: (i) => [
      {
        phase: 'prepare',
        title: `Create or check service instance ${i.title}`,
        detail: steps(i),
        minutes: 10,
      },
    ],
  },
  {
    id: 'env',
    per: (i) => i.category === 'config' && i.kind === 'env',
    make: (i) => [
      {
        phase: 'prepare',
        title: `Set the environment variable ${i.title}`,
        detail: steps(i),
        minutes: 5,
      },
    ],
  },
  // ---- the deployment ----
  {
    id: 'xsuaa',
    once: (items) =>
      items.some(
        (i) => i.category === 'auth' && /^(application|scope|role-template)$/.test(i.kind),
      ),
    make: () => [
      {
        phase: 'execute',
        title: 'Check that the XSUAA instance was updated from xs-security.json',
        detail:
          'The deployment creates or updates the instance. Scopes, role templates and role collections exist in the target subaccount afterwards.',
        minutes: 15,
      },
    ],
  },
  {
    id: 'hana',
    once: (items) =>
      items.some(
        (i) => i.category === 'config' && i.kind === 'database' && i.attrs?.kind === 'hana',
      ),
    make: () => [
      {
        phase: 'execute',
        title: 'Check the database deployment (HDI container)',
        detail:
          'The database module finished without errors and the tables and views exist in the container.',
        minutes: 20,
      },
    ],
  },
  // ---- after the deployment ----
  {
    id: 'rolecoll',
    per: (i) => i.category === 'auth' && i.kind === 'role-collection',
    make: (i) => [
      {
        phase: 'post',
        title: `Create role collection ${i.title} and assign it to the users`,
        detail: steps(i),
        rollback: `Remove role collection ${i.title} from the users.`,
        minutes: 10,
      },
    ],
  },
  {
    id: 'rolecoll-general',
    once: (items) =>
      items.some((i) => i.category === 'auth' && i.kind === 'role-template') &&
      !items.some((i) => i.category === 'auth' && i.kind === 'role-collection'),
    make: () => [
      {
        phase: 'post',
        title: 'Create role collections for the roles and assign them to the users',
        detail:
          'xs-security.json defines no role collection. BTP cockpit > Security > Role Collections: create them, add the roles, assign them to the users who test.',
        minutes: 20,
      },
    ],
  },
  {
    id: 'workzone',
    once: (items) => items.some((i) => i.category === 'workzone'),
    make: () => [
      { phase: 'post', title: 'Update the content provider in SAP Build Work Zone', minutes: 20 },
      {
        phase: 'post',
        title: 'Add the apps to the site, create the groups and assign the roles',
        minutes: 30,
        suffix: 'site',
      },
      {
        phase: 'verify',
        title: 'Open every app from the Work Zone site with a test user',
        minutes: 20,
      },
    ],
  },
  {
    id: 'bpa',
    once: (items) => items.some((i) => i.category === 'bpa'),
    make: () => [
      {
        phase: 'post',
        title: 'Deploy the process definitions to SAP Build Process Automation',
        minutes: 30,
      },
      { phase: 'verify', title: 'Start a test process and follow it to the end', minutes: 20 },
    ],
  },
  {
    id: 'served',
    per: (i) => i.category === 'apis' && (i.kind === 'served' || i.kind === 'datasource'),
    make: (i) => [
      {
        phase: 'verify',
        title: `Check that ${i.title} answers in the app`,
        detail: steps(i),
        minutes: 5,
      },
    ],
  },
]

/**
 * @param {Item[]} items the readiness items that are still found and not marked "not needed"
 * @returns {Array<{sourceKey: string, phase: string, title: string, detail: string, rollback: string, minutes: number}>}
 */
export function draftTasks(items) {
  const out = []
  const seen = new Set()
  const push = (sourceKey, t) => {
    if (seen.has(sourceKey)) return
    seen.add(sourceKey)
    out.push({
      sourceKey,
      phase: t.phase,
      title: String(t.title).slice(0, 300),
      detail: String(t.detail ?? '').slice(0, 4000),
      rollback: String(t.rollback ?? '').slice(0, 2000),
      minutes: t.minutes ?? 10,
    })
  }
  for (const t of STANDARD) push(t.id, t)
  for (const rule of RULES) {
    if (rule.per) {
      for (const item of items.filter(rule.per))
        rule.make(item).forEach((t, n) => push(`${rule.id}:${item.itemKey}:${t.suffix ?? n}`, t))
    } else if (rule.once(items)) {
      rule.make(items).forEach((t, n) => push(`${rule.id}:${t.suffix ?? n}`, t))
    }
  }
  return out
}

/**
 * Compares the tasks of a plan with a new draft.
 * A task a person changed (`edited`) keeps its text and its phase; a task the draft no longer makes is kept and marked
 * `stale`. A task that was not changed follows the draft, also when the draft moved it to another phase.
 * @returns {{insert: object[], update: Array<{ID: string, set: object}>, stale: string[], fresh: string[]}}
 */
export function reconcileDraft(existing, drafted) {
  const bySource = new Map(existing.filter((t) => t.sourceKey).map((t) => [t.sourceKey, t]))
  const insert = []
  const update = []
  const fresh = []
  const wanted = new Set()
  for (const d of drafted) {
    wanted.add(d.sourceKey)
    const row = bySource.get(d.sourceKey)
    if (!row) {
      insert.push(d)
      continue
    }
    const set = {}
    if (!row.edited) {
      // a task with its own waiting order stays where it is: moving it could make the order a circle
      if (row.phase !== d.phase && row.dependsOn == null) set.phase = d.phase
      if (row.title !== d.title) set.title = d.title
      if ((row.detail ?? '') !== d.detail) set.detail = d.detail
      if ((row.rollback ?? '') !== d.rollback) set.rollback = d.rollback
    }
    if (row.stale) {
      set.stale = false
      fresh.push(row.ID)
    }
    if (Object.keys(set).length) update.push({ ID: row.ID, set })
  }
  const stale = existing
    .filter((t) => t.origin === 'generated' && t.sourceKey && !wanted.has(t.sourceKey) && !t.stale)
    .map((t) => t.ID)
  return { insert, update, stale, fresh }
}
