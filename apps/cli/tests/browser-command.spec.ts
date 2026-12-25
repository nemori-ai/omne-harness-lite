import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  defaultAnswer,
  otherTenantText,
  startFakeService,
  tenantText,
  type Answer,
  type FakeService,
  type Seen,
} from './support/fake-service.ts'
import { runInProcess } from './support/in-process.ts'

let root: string
const services: FakeService[] = []
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-browser-')))
})
afterEach(async () => {
  await Promise.all(services.splice(0).map(service => service.close()))
  rmSync(root, { recursive: true, force: true })
})

const SESSION = 'a'.repeat(64)
const hold = { holder: 'agent', locked: false }
const tabs = [
  { tab: 't1', url: 'http://site.test/', title: 'Site', session: SESSION, busy: false, hold },
]
const answers: Readonly<Record<string, Answer>> = {
  'list-tabs': { outcome: 'succeeded', body: { tabs, unplaced: 0 } },
  'take-tab': { outcome: 'succeeded', body: { agent: 'told' } },
  'lock-tab': { outcome: 'succeeded', body: { agent: 'not-told' } },
  'close-tab': { outcome: 'not-found', body: {} },
  'unlock-tab': { outcome: 'succeeded', body: {} },
  'return-tab': { outcome: 'conflict', body: { reason: 'card-waits' } },
  'list-remembered': {
    outcome: 'succeeded',
    body: { entries: [{ site: 'site.test', name: 'ada' }] },
  },
  'delete-remembered': { outcome: 'not-found', body: {} },
  'list-sites': { outcome: 'succeeded', body: { sites: [{ site: 'x.test', how: 'opened' }] } },
}

async function serve() {
  const service = await startFakeService(
    (seen: Seen) => answers[seen.operation] ?? defaultAnswer(seen),
  )
  services.push(service)
  const login = await runInProcess(
    ['login', '--login-identifier', 'alice', '--server', service.origin],
    { omneHome: join(root, 'state'), homeDirectory: join(root, 'home') },
  )
  expect(login.code).toBe(0)
  return service
}
const BROWSER = [
  'list-tabs',
  'take-tab',
  'lock-tab',
  'unlock-tab',
  'close-tab',
  'return-tab',
  'list-remembered',
  'delete-remembered',
  'list-sites',
]
const browsed = (service: FakeService) =>
  service.seen
    .filter(seen => BROWSER.includes(seen.operation))
    .map(seen => [seen.operation, seen.body])
const cli = (argv: readonly string[]) =>
  runInProcess(argv, { omneHome: join(root, 'state'), homeDirectory: join(root, 'home') })

describe('omne list-browser-tabs and what a person does to one of them', () => {
  it('lists the tabs of a session of the login tenant and prints the answer', async () => {
    const service = await serve()
    const result = await cli(['list-browser-tabs', '--session', SESSION])
    expect(result.code).toBe(0)
    expect(
      service.seen.filter(seen => seen.operation === 'list-tabs').map(seen => seen.body),
    ).toEqual([{ tenant: tenantText, session: SESSION }])
    expect(JSON.parse(result.stdout)).toMatchObject({ outcome: 'succeeded', body: { tabs } })
  })

  it('names one tab for each, as another tenant when told, and prints whether the agent was told', async () => {
    const service = await serve()
    const taken = await cli(['take-browser-tab', '--tab', 't1', '--tenant', otherTenantText])
    expect(taken.code).toBe(0)
    expect(taken.stdout).toContain('told')
    const locked = await cli(['lock-browser-tab', '--tab', 't1'])
    expect(locked.code).toBe(0)
    expect(locked.stdout).toContain('not-told')
    expect((await cli(['unlock-browser-tab', '--tab', 't1'])).code).toBe(0)
    expect((await cli(['close-browser-tab', '--tab', 't1'])).code).toBe(3)
    expect(browsed(service)).toEqual([
      ['take-tab', { tenant: otherTenantText, tab: 't1' }],
      ['lock-tab', { tenant: tenantText, tab: 't1' }],
      ['unlock-tab', { tenant: tenantText, tab: 't1' }],
      ['close-tab', { tenant: tenantText, tab: 't1' }],
    ])
  })

  it('gives a tab back as done, or as what the person cannot do, and says why it was refused', async () => {
    const service = await serve()
    const returned = await cli(['return-browser-tab', '--tab', 't1'])
    expect(returned.code).toBe(3)
    expect(returned.stdout).toContain('card-waits')
    await cli(['return-browser-tab', '--tab', 't1', '--did', 'cannot'])
    expect((await cli(['return-browser-tab', '--tab', 't1', '--did', 'maybe'])).code).toBe(2)
    expect(browsed(service)).toEqual([
      ['return-tab', { tenant: tenantText, tab: 't1', did: 'done' }],
      ['return-tab', { tenant: tenantText, tab: 't1', did: 'cannot' }],
    ])
  })

  it('sends nothing without the tab or the session it needs', async () => {
    const service = await serve()
    for (const argv of [['take-browser-tab'], ['list-browser-tabs', '--tab', 't1']])
      expect((await cli(argv)).code).toBe(2)
    expect(browsed(service)).toEqual([])
  })
})

describe('omne list-browser-sites', () => {
  it('lists the sites the shared login state of the tenant is kept for', async () => {
    const service = await serve()
    const listed = await cli(['list-browser-sites'])
    expect(listed.code).toBe(0)
    expect(JSON.parse(listed.stdout)).toMatchObject({
      outcome: 'succeeded',
      body: { sites: [{ site: 'x.test', how: 'opened' }] },
    })
    expect(browsed(service)).toEqual([['list-sites', { tenant: tenantText }]])
  })
})

describe('omne list-browser-accounts and delete-browser-account', () => {
  it('lists the accounts the browser remembers for the tenant and deletes one by its site and name', async () => {
    const service = await serve()
    const listed = await cli(['list-browser-accounts'])
    expect(listed.code).toBe(0)
    expect(JSON.parse(listed.stdout)).toMatchObject({
      outcome: 'succeeded',
      body: { entries: [{ site: 'site.test', name: 'ada' }] },
    })
    const deleted = await cli([
      'delete-browser-account',
      '--site',
      'site.test',
      '--name',
      'ada',
      '--tenant',
      otherTenantText,
    ])
    expect(deleted.code).toBe(3)
    expect(deleted.stdout).toContain('not-found')
    expect(browsed(service)).toEqual([
      ['list-remembered', { tenant: tenantText }],
      ['delete-remembered', { tenant: otherTenantText, site: 'site.test', name: 'ada' }],
    ])
  })

  it('sends no delete without both the site and the name', async () => {
    const service = await serve()
    for (const argv of [
      ['delete-browser-account', '--site', 'site.test'],
      ['delete-browser-account', '--name', 'ada'],
    ])
      expect((await cli(argv)).code).toBe(2)
    expect(browsed(service)).toEqual([])
  })
})
