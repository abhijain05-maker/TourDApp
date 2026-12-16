// Builds what runs on Cloud Foundry: gen/srv (the server) and gen/db (the HDI deployer). `cds build --production`
// produces the model and the server code; this adds what the server reads at run time (the player, the sandbox page,
// the shared modules, the built designer) and trims the package.json to what a deployment needs.
// Run: npm run build:cf   (the npm script builds the designer, the player and the extension first)
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const at = (p) => root + p

const build = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['cds', 'build', '--production'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
if (build.status !== 0) process.exit(build.status ?? 1)

for (const dir of ['player', 'recorder', 'sandbox', 'shared'])
  cpSync(at(dir), at(`gen/srv/${dir}`), { recursive: true })

// cds build skips every folder whose name ends in "gen" (its filter is /gen\b/ on the folder name, meant for its own
// gen/ output), so srv/lib/techgen never reaches gen/srv and the server fails on CF with "module not found
// srv/lib/techgen/files.js". Copy such folders of srv/ ourselves.
const skippedByCds = (dir) =>
  readdirSync(at(dir), { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'node_modules')
    .flatMap((e) => (/gen\b/.test(e.name) ? [`${dir}/${e.name}`] : skippedByCds(`${dir}/${e.name}`)))
for (const dir of skippedByCds('srv')) cpSync(at(dir), at(`gen/srv/${dir}`), { recursive: true })
if (!existsSync(at('app/designer/index.html'))) {
  console.error('app/designer is not built: run npm run build:designer first')
  process.exit(1)
}
mkdirSync(at('gen/srv/app'), { recursive: true })
cpSync(at('app'), at('gen/srv/app'), { recursive: true })
// the QuickDev guide: the agent's document grounding (srv/lib/agent/knowledge.js reads docs/knowledge)
cpSync(at('docs/knowledge'), at('gen/srv/docs/knowledge'), { recursive: true })

// files of the project root that cds build copies along and a deployment does not need
for (const f of ['playwright.config.js', 'vitest.config.js', 'vitest.live.config.js', 'vitest.wdi5.config.js'])
  rmSync(at(`gen/srv/${f}`), { force: true })

const pkg = JSON.parse(readFileSync(at('gen/srv/package.json'), 'utf8'))
pkg.scripts = { start: 'cds-serve' } // no local database deployment, no test runners
// the buildpack takes the newest Node.js a range allows: keep it on the LTS lines (as approuter and gen/db do)
pkg.engines = { node: '^22.12.0 || ^24.0.0' }
delete pkg.devDependencies
writeFileSync(at('gen/srv/package.json'), JSON.stringify(pkg, null, 2) + '\n')

// the copied lock file still describes the development packages that were just removed: make it match, because the
// buildpack installs from it (`npm ci` refuses a lock file that disagrees with package.json); without a lock file it installs fresh
const lock = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['install', '--package-lock-only', '--omit=dev', '--ignore-scripts'],
  { cwd: at('gen/srv'), stdio: 'inherit', shell: process.platform === 'win32' },
)
if (lock.status !== 0) rmSync(at('gen/srv/package-lock.json'), { force: true })
console.log('built gen/srv (server + player + sandbox + designer) and gen/db (HDI deployer)')
