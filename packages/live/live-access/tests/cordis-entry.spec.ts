import { Context } from '@deepseek-ai/cordis'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { AccessRegistryService } from '@omne-harness/access-cordis-contract/cordis'
import { readJsonText } from '@omne-harness/json-text'
import { IntakeRunner, LegRegistry } from '@omne-harness/live'
import { createLiveAccessPlugin } from '@omne-harness/live-access/cordis'
import type { LegView } from '@omne-harness/live-contract'
import { liveProtocol, type LiveProtocol } from '@omne-harness/live-protocol'
import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/live-access/cordis')
const rootEntry = await import('@omne-harness/live-access')

class RecordingRegistry extends AccessRegistryService {
  readonly mounted: AccessContribution<LiveProtocol>[] = []
  mount(contribution: never): void {
    this.ctx.effect(() => {
      this.mounted.push(contribution)
      return () => undefined
    }, 'test.mount')
  }
}

it('the entries give the plugin factory and the contribution factory and nothing else at run time', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createLiveAccessPlugin'])
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['DEVICE_ABSENCE_MS', 'createLiveContribution'])
})

it('mounts live/v1 with every operation and its observation; going away, it ends the legs it opened as lost', async () => {
  const intake = new IntakeRunner({
    read: () => ({ kind: 'read', items: new Map(), conflicts: [] }),
    session: { entry: async () => 'accepted', stopped: async () => 'accepted' },
    caller: async () => undefined,
  })
  const registry0 = new LegRegistry({
    front: async () => ({ kind: 'opened' }),
    watch: intake,
  })
  const legs = Object.assign(registry0, {
    sources: intake.sources.bind(intake),
    switch: intake.switch.bind(intake),
  })
  const root = new Context()
  await root.plugin(RecordingRegistry)
  const fork = await root.plugin(
    createLiveAccessPlugin({
      principals: () => ({
        actingFor: async () => ({ ok: {} as never }),
        loginOf: () => 'login-1',
      }),
      legs: () => legs,
      absenceMs: 10_000,
    }),
  )
  const registry = root.get('accessRegistry') as unknown as RecordingRegistry
  expect(registry.mounted).toHaveLength(1)
  const contribution = registry.mounted[0]!
  expect(contribution.protocol).toBe(liveProtocol)
  expect(Object.keys(contribution.operations).sort()).toEqual([
    'leave',
    'offer',
    'recognize',
    'sources',
    'switch',
  ])
  expect(Object.keys(contribution.observations)).toEqual(['leg'])
  const tenant = JSON.stringify({
    organization: 'org_00000000000000000000000000',
    account: 'acc_00000000000000000000000000',
  })
  const limits = {
    maxBytes: 10_000,
    maxDepth: 20,
    maxItems: 100,
    maxMembers: 20,
    maxStringLength: 1_000,
    maxNumberLength: 20,
  }
  const sample = { tenant, session: 'a'.repeat(64), request: 'r', offer: 'v=0' }
  const parsed = readJsonText(JSON.stringify(sample), limits)
  if (parsed.kind !== 'ok') throw new Error('not JSON')
  const body = liveProtocol.operations.offer.body.read(parsed.value, limits)
  if (!body.ok) throw new Error('the offer did not read')
  const call = { principal: {}, messageId: 'm', signal: new AbortController().signal } as never
  const given = await contribution.operations.offer(call, body.value)
  if (given.outcome !== 'succeeded') throw new Error(given.outcome)
  const leg = { tenant, session: sample.session, leg: given.body.leg }
  const seen: LegView[] = []
  legs.subscribe({ tenant, login: 'login-1', leg }, change => {
    if (change.kind === 'changed') seen.push(change.view)
  })
  await fork.dispose()
  expect(seen).toEqual([
    { leg, state: 'ready' },
    { leg, state: 'ended', reason: { kind: 'runtime-lost' } },
  ])
})
