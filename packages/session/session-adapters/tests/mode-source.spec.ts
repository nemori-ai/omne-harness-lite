import { afterEach, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import { adoption, evidence } from '@omne-harness/session-contract/testing'
import {
  createSessionModesSource,
  type SessionModesSourcePorts,
} from '../src/cordis/mode-source.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const scenes: SqlScene[] = []
afterEach(async () => {
  for (const scene of scenes.splice(0)) await scene.close()
})

async function fixture() {
  const scene = await sqlScene('mode-source')
  scenes.push(scene)
  const calls: string[] = []
  const ports: SessionModesSourcePorts<string> = {
    readWork: access => {
      calls.push('work')
      return scene.port.readWork(access)
    },
    storage: {
      read: (...args) => {
        calls.push('mode')
        return scene.storage.read(...args)
      },
    },
    domains: { lookup: async () => ({ kind: 'ready', domain: scene.domain }) },
    defaultModes: async input => {
      calls.push('defaults')
      expect(input.source).toEqual(adoption('tenant-defaults'))
      return succeed({
        modes: {
          permission: 'auto_permission',
          environment: adoption('environment'),
          collaboration: 'co-work',
        },
        basis: evidence('original-default'),
      })
    },
  }
  return { scene, calls, ports }
}

it('reads the authorized Session and original mode owner before resolving its adopted defaults', async () => {
  const { scene, calls, ports } = await fixture()
  const result = await createSessionModesSource(ports).read(scene.sessionAccess)
  expect(result).toMatchObject({
    kind: 'ready',
    value: {
      modes: { permission: 'auto_permission' },
      inquiry: { source: evidence('original-default') },
      basis: { session: scene.sessionAccess.session },
    },
  })
  expect(calls).toEqual(['work', 'mode', 'defaults'])
})

it('reads the mode from the domain of the session itself when the assembly keeps it apart', async () => {
  const { scene, calls, ports } = await fixture()
  const own = { scope: scene.domain.scope, transactionDomain: 'session-domain' }
  const read = vi.fn(async (input: { domain: { transactionDomain: string } }) =>
    scene.storage.read(input as never),
  )
  const source = createSessionModesSource({
    ...ports,
    storage: { read: read as never },
    sessionDomains: { lookup: async () => ({ kind: 'ready', domain: own }) },
  })
  const result = await source.read(scene.sessionAccess)
  expect(read.mock.calls[0]?.[0]?.domain.transactionDomain).toBe('session-domain')
  expect(result.kind).not.toBe('refused')
  expect(calls).toContain('work')
})

it('falls back to the tenant domain for a session no owner domain knows', async () => {
  const { scene, calls, ports } = await fixture()
  const read = vi.fn(async (input: { domain: { transactionDomain: string } }) =>
    scene.storage.read(input as never),
  )
  const source = createSessionModesSource({
    ...ports,
    storage: { read: read as never },
    sessionDomains: { lookup: async () => ({ kind: 'unregistered' }) },
  })
  await source.read(scene.sessionAccess)
  expect(read.mock.calls[0]?.[0]?.domain.transactionDomain).toBe(scene.domain.transactionDomain)
  expect(calls).toContain('work')
})

it('does not read trusted SQL mode material after Session access is denied', async () => {
  const { scene, calls, ports } = await fixture()
  const source = createSessionModesSource({
    ...ports,
    readWork: async () => fail({ kind: 'denied', action: 'readWork' }),
  })
  expect(await source.read(scene.sessionAccess)).toEqual({ kind: 'refused' })
  expect(calls).toEqual([])
})

it('does not invent mode state when the owner projection is not ready', async () => {
  const { scene, ports } = await fixture()
  const source = createSessionModesSource({
    ...ports,
    storage: {
      read: async input => ({
        kind: 'read',
        requestKey: input.requestKey,
        output: { kind: 'not-ready' },
      }),
    },
  })
  expect(await source.read(scene.sessionAccess)).toEqual({ kind: 'unavailable' })
})

it('keeps a failed default source unavailable', async () => {
  const { scene, ports } = await fixture()
  const source = createSessionModesSource({
    ...ports,
    defaultModes: async () =>
      fail({ kind: 'unavailable', diagnostic: 'original definition absent' }),
  })
  expect(await source.read(scene.sessionAccess)).toEqual({ kind: 'unavailable' })
})

const CLOSED = [
  { tool: 'Agents', command: 'report', reason: 'this session was not dispatched by another agent' },
]

it('publishes the commands the session cannot use now, as the port answers them for its residents and its standing', async () => {
  const { scene, ports } = await fixture()
  const asked: unknown[] = []
  const source = createSessionModesSource({
    ...ports,
    closed: async input => {
      asked.push({ residents: input.residents, interaction: input.interaction })
      return CLOSED
    },
  })
  const result = await source.read(scene.sessionAccess)
  if (result.kind !== 'ready') throw new Error(result.kind)
  expect(result.value.closed).toEqual(CLOSED)
  const work = await scene.port.readWork(scene.sessionAccess)
  if (!('ok' in work)) throw new Error('no work')
  expect(asked).toEqual([{ residents: work.ok.residents, interaction: result.value.interaction }])
})

it('asks with the residents of the session before until the one that follows it adopts its own', async () => {
  const { scene, ports } = await fixture()
  const kept = [
    {
      capability: 'Files',
      registration: { id: 'files', generation: '1' },
      shape: 'sha256:files',
      definition: evidence('files'),
    },
  ] as unknown as WorkSnapshot['residents']
  const inherited = { residents: kept, residentKeys: [], segments: [] }
  const asked: unknown[] = []
  const source = createSessionModesSource({
    ...ports,
    readWork: async access => {
      const work = await scene.port.readWork(access as typeof scene.sessionAccess)
      return 'ok' in work ? succeed({ ...work.ok, residents: [], inherited }) : work
    },
    closed: async ({ residents }) => (asked.push(residents), CLOSED),
  })
  await source.read(scene.sessionAccess)
  expect(asked).toEqual([kept])
})

it('publishes none where no port says which commands are closed', async () => {
  const { scene, ports } = await fixture()
  const result = await createSessionModesSource(ports).read(scene.sessionAccess)
  expect(result.kind === 'ready' && result.value.closed).toEqual([])
})

it('is unavailable, not empty, where the closed commands cannot be read', async () => {
  const { scene, ports } = await fixture()
  const unread = createSessionModesSource({ ...ports, closed: async () => undefined })
  expect(await unread.read(scene.sessionAccess)).toEqual({ kind: 'unavailable' })
  const thrown = createSessionModesSource({
    ...ports,
    closed: async () => {
      throw new Error('down')
    },
  })
  expect(await thrown.read(scene.sessionAccess)).toEqual({ kind: 'unavailable' })
})
