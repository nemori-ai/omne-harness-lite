import { Context } from '@deepseek-ai/cordis'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { AccessRegistryService } from '@omne-harness/access-cordis-contract/cordis'
import { createDrbAccessPlugin } from '@omne-harness/drb-access/cordis'
import { drbProtocol, type DrbProtocol } from '@omne-harness/drb-protocol'
import { expect, it } from 'vitest'
import { TENANT, bodyOf, openOf, world } from './fixtures/world.ts'

const cordisEntry = await import('@omne-harness/drb-access/cordis')
const rootEntry = await import('@omne-harness/drb-access')

class RecordingRegistry extends AccessRegistryService {
  readonly mounted: AccessContribution<DrbProtocol>[] = []
  mount(contribution: never): void {
    this.ctx.effect(() => {
      this.mounted.push(contribution)
      return () => undefined
    }, 'test.mount')
  }
}

async function mount(present: boolean) {
  const w = world()
  const root = new Context()
  await root.plugin(RecordingRegistry)
  await root.plugin(
    createDrbAccessPlugin({
      principals: () => ({
        actingFor: async () => ({ ok: {} as never }),
        callerOf: (_principal, tenant) => ({
          asker: { tenant: tenant as never, principal: 'p' },
          person: 'p',
        }),
      }),
      sessions: { identityOf: (_tenant, call) => call },
      faces: () => (present ? w.services : undefined),
      changes: () => (present ? w.feed : undefined),
    }),
  )
  return root.get('accessRegistry') as unknown as RecordingRegistry
}

const call = { principal: {}, messageId: 'm-1', signal: new AbortController().signal } as never

it('the entries give the plugin factory and the contribution factory and nothing else at run time', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createDrbAccessPlugin'])
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createDrbContribution'])
})

it('mounts drbs/v2 with every operation and its observation', async () => {
  const registry = await mount(true)
  expect(registry.mounted).toHaveLength(1)
  const contribution = registry.mounted[0]!
  expect(contribution.protocol).toBe(drbProtocol)
  expect(Object.keys(contribution.operations).sort()).toEqual(
    Object.keys(drbProtocol.operations).sort(),
  )
  expect(Object.keys(contribution.observations)).toEqual(['changed'])
})

it('takes the services at each call: present, a list is read through them', async () => {
  const contribution = (await mount(true)).mounted[0]!
  const body = bodyOf('list', { tenant: TENANT, state: 'open', text: '', limit: 5 })
  expect(await contribution.operations.list(call, body)).toEqual({
    outcome: 'succeeded',
    body: { drbs: [], more: false, unnamed: 0 },
  })
})

it('answers an unavailable basis while the services are absent, with the protocol still mounted', async () => {
  const contribution = (await mount(false)).mounted[0]!
  const body = bodyOf('list', { tenant: TENANT, state: 'open', text: '', limit: 5 })
  expect(await contribution.operations.list(call, body)).toEqual({ outcome: 'basis-unavailable' })
  expect(await contribution.observations.changed(call, openOf(TENANT))).toEqual({
    outcome: 'basis-unavailable',
  })
})
