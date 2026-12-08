// Local SQLite only: adds the tables and columns that the data model has and the database file does not.
// "npm run dev" does this before it starts (scripts/db-deploy.mjs), but "cds watch" restarts only the server when a .cds
// file changes; without this, a new page then fails with "no such table". Nothing is dropped, see db-migrate.mjs.
import cds from '@sap/cds'
import { copyFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { inspect, migrate, planMigration, splitStatements } from './db-migrate.mjs'

const same = (a, b) => a.replace(/[\s;]+/g, '') === b.replace(/[\s;]+/g, '')

/** @returns {{createdTables: string[], addedColumns: string[], saved: string}|null} null when nothing was missing */
export function updateSqliteFile(file, ddl) {
  // loaded here: a server on HANA never needs it
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    const plan = planMigration(ddl, inspect(db))
    const stored = new Map(db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'view'").all().map((v) => [v.name, v.sql]))
    const viewsFit = splitStatements(ddl).every((s) => s.kind !== 'view' || (stored.has(s.name) && same(stored.get(s.name), s.sql)))
    if (!plan.createdTables.length && !plan.addedColumns.length && viewsFit) return null
    // what is still in the write-ahead log belongs into the copy
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const saved = `${file}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`
    copyFileSync(file, saved)
    const { createdTables, addedColumns } = migrate(db, ddl)
    return { createdTables, addedColumns, saved }
  } finally {
    db.close()
  }
}

export function registerDbUpdate() {
  cds.on('served', async () => {
    const url = cds.db?.kind === 'sqlite' ? cds.db.options?.credentials?.url : null
    if (!url || url === ':memory:' || process.env.NODE_ENV === 'production') return
    const file = resolve(cds.root, url)
    if (!existsSync(file)) return
    const log = cds.log('tourd')
    try {
      // cds.model was already prepared for the services, which SQL cannot be made from
      const model = await cds.load('*', { silent: true })
      const done = updateSqliteFile(file, [cds.compile.to.sql(model)].flat().join(';\n'))
      if (done) log.info(`the data model changed: updated ${url}, all data kept (new: ${[...done.createdTables, ...done.addedColumns].join(', ') || 'views'}); a copy of the old file is ${done.saved}`)
    } catch (e) {
      log.warn(`${url} could not be updated (${e.message}); stop the server and run "npm run dev" again`)
    }
  })
}
