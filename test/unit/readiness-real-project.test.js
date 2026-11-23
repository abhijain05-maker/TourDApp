// Findings from scanning a real project (cap-sflight, 2026-11-23). Each test is something the scan got wrong or missed
// on that project: profiles written inside "requires", test tooling read as configuration, services the project
// serves, a placeholder URL and roles that no role collection hands out.
import { describe, it, expect } from 'vitest'
import { scan } from '../../srv/lib/readiness/index.js'
import { isCode, isServerCode, isTooling } from '../../srv/lib/readiness/util.js'

const j = (o) => JSON.stringify(o, null, 2)

const sflight = () => [
  {
    path: 'package.json',
    content: j({
      cds: {
        requires: {
          db: { kind: 'sql' },
          '[production]': { db: { kind: 'hana' }, auth: { kind: 'xsuaa' } },
          '[development]': { auth: { kind: 'mocked-auth', users: { amy: { roles: ['processor'] } } } },
        },
      },
    }),
  },
  {
    path: 'srv/travel-service.cds',
    content: `service TravelService @(path:'/processor') {
  @(restrict: [{ grant: '*', to: 'processor' }])
  entity Travel as projection on my.Travel;
}
service AdminService { entity X as projection on my.X; }
`,
  },
  {
    path: 'xs-security.json',
    content: j({
      xsappname: 'sflight',
      scopes: [{ name: '$XSAPPNAME.processor' }],
      'role-templates': [{ name: 'processor', 'scope-references': ['$XSAPPNAME.processor'] }],
    }),
  },
  {
    path: 'app/travel/webapp/manifest.json',
    content: j({
      'sap.app': {
        id: 'sap.fe.cap.travel',
        dataSources: {
          mainService: { uri: 'processor/', type: 'OData', settings: { odataVersion: '4.0' } },
        },
      },
    }),
  },
  {
    path: 'app/travel/xs-app.json',
    content: j({
      routes: [{ source: '^/processor/(.*)$', target: '/processor/$1', destination: 'srv' }],
    }),
  },
  {
    path: 'mta.yaml',
    content: `_schema-version: '3.1'
ID: sflight
modules:
  - name: sflight-srv
    type: nodejs
    provides:
      - name: srv-api
        properties:
          srv-url: \${default-url}
  - name: router
    type: approuter.nodejs
    properties:
      destinations: '[{"name":"srv","url":"~{srv-api/srv-url}","forwardAuthToken":true}]'
resources:
  - name: uaa
    type: org.cloudfoundry.managed-service
    parameters: { service: xsuaa, service-plan: application, path: ./xs-security.json }
`,
  },
  {
    path: 'app/.karma/karma.conf.js',
    content: 'module.exports = () => ({ browsers: [process.env.CHROME_BIN] })',
  },
  {
    path: 'app/travel/wdio.conf.js',
    content: "export const config = { baseUrl: process.env.BASE_URL || 'http://localhost:8080' }",
  },
  {
    path: 'srv/server.js',
    content: 'const region = process.env.SFLIGHT_REGION',
  },
]

const find = (r, key) => r.items.find((i) => i.key === key)
const codes = (item) => item.signals.map((s) => s.code)

describe('readiness scan of a real project (cap-sflight shape)', () => {
  const r = scan(sflight())

  it('reads profiles that are written inside "requires"', () => {
    expect(find(r, 'config:database:production')?.attrs.kind).toBe('hana')
    expect(find(r, 'auth:login:production')?.attrs.strategy).toBe('xsuaa')
    expect(find(r, 'auth:login:development')?.attrs.strategy).toBe('mocked-auth')
  })

  it('says a mocked login in production is weak, also with the kind "mocked-auth"', () => {
    const weak = scan([
      {
        path: 'package.json',
        content: j({ cds: { requires: { '[production]': { auth: { kind: 'mocked-auth' } } } } }),
      },
    ])
    expect(codes(find(weak, 'auth:login:production'))).toContain('weak-auth')
  })

  it('does not list variables that only test tooling reads', () => {
    const names = r.items.filter((i) => i.kind === 'env').map((i) => i.name)
    expect(names).toEqual(['SFLIGHT_REGION'])
  })

  it('recognises test and build tooling', () => {
    expect(isTooling('app/.karma/karma.conf.js')).toBe(true)
    expect(isTooling('app/travel/wdio.conf.js')).toBe(true)
    expect(isTooling('eslint.config.mjs')).toBe(true)
    expect(isTooling('srv/lib/config.js')).toBe(false)
    expect(isServerCode('srv/server.js')).toBe(true)
    expect(isCode('app/travel/wdio.conf.js')).toBe(false)
  })

  it('lists the services the project serves, with their path', () => {
    const travel = find(r, 'apis:served:TravelService')
    expect(travel.attrs.servicePath).toBe('/processor')
    expect(travel.title).toBe('TravelService (/processor)')
    // no path in the model: CAP's default path
    expect(find(r, 'apis:served:AdminService').attrs.servicePath).toBe('/odata/v4/admin')
  })

  it('connects a UI data source to the service that answers it, and tells data sources apart', () => {
    const ds = find(r, 'apis:datasource:sap.fe.cap.travel/mainService')
    expect(ds.title).toBe('processor/ (sap.fe.cap.travel)')
    expect(ds.links).toContainEqual({ key: 'apis:served:TravelService', rel: 'uses' })
    expect(codes(ds)).not.toContain('no-route')
  })

  it('finds a missing route for a relative data source that a service answers', () => {
    const files = sflight().filter((f) => f.path !== 'app/travel/xs-app.json')
    files.push({
      path: 'app/travel/xs-app.json',
      content: j({ routes: [{ source: '^/other/(.*)$', destination: 'srv' }] }),
    })
    const ds = find(scan(files), 'apis:datasource:sap.fe.cap.travel/mainService')
    expect(codes(ds)).toContain('no-route')
  })

  it('explains a placeholder URL instead of showing it raw', () => {
    const d = find(r, 'destinations:destination:srv')
    expect(d.summary).toContain('module that provides "srv-api"')
    expect(d.summary).not.toContain('~{')
  })

  it('reminds that roles reach people only through a role collection', () => {
    expect(codes(find(r, 'auth:role-template:processor'))).toContain('no-role-collection')
    const withCollection = sflight().map((f) =>
      f.path === 'xs-security.json'
        ? {
            ...f,
            content: j({
              ...JSON.parse(f.content),
              'role-collections': [
                { name: 'Processors', 'role-template-references': ['$XSAPPNAME.processor'] },
              ],
            }),
          }
        : f,
    )
    expect(codes(find(scan(withCollection), 'auth:role-template:processor'))).not.toContain(
      'no-role-collection',
    )
  })
})
