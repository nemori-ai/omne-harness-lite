import { expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { decodeScopeRef, type ProducerHandle } from '@omne-harness/runtime-context-contract'
import { RuntimeContextService } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { SessionScopeLookupService } from '@omne-harness/session-cordis-contract/cordis'
import { createSessionBlockPlugin } from '../src/cordis/session-block-plugin.ts'
import { ok } from './fixtures/common-journal.ts'
import { cordisScene, sqlScene } from './fixtures/sql-scene.ts'

const KEY = 'other.fact'
type Fact = Readonly<{ holds: boolean }>

/** The plugin of a block of another domain, mounted beside a session, over a runtime that records what it is given. */
async function mounted(name: string) {
  const scene = await sqlScene(name)
  const context = await cordisScene(scene)
  const work = ok(await scene.port.readWork(scene.sessionAccess))
  const published: unknown[] = []
  const invalidated: unknown[] = []
  let supply: ((input: object) => Promise<unknown>) | undefined
  const handle = {
    key: KEY,
    tenant: work.tenant,
    producer: { producer: 'other' },
    generation: 1,
    publish: async (input: { scope: unknown; value: unknown }) => {
      published.push(input.value)
      return { kind: 'published', scope: input.scope, revision: published.length }
    },
    invalidate: async (input: unknown) => {
      invalidated.push(input)
      return { kind: 'invalidated', scopes: [] }
    },
    dispose: async () => undefined,
  } as unknown as ProducerHandle<typeof KEY>
  class Runtime extends RuntimeContextService<unknown> {
    readonly registerProducer = (async (_principal: unknown, registration: { supply: unknown }) => {
      supply = registration.supply as typeof supply
      return { kind: 'registered', handle }
    }) as never
    readonly prepareRegistration = undefined as never
    readonly issueEligibility = undefined as never
    readonly revokeEligibility = undefined as never
    readonly applyCommit = undefined as never
    readonly beginReplay = undefined as never
    readonly finishReplay = undefined as never
    readonly letGo = undefined as never
    readonly bind = undefined as never
  }
  class Scopes extends SessionScopeLookupService {
    readonly lookup = async () => ({
      kind: 'known' as const,
      tenant: work.tenant,
      session: work.session,
      generation: '1',
    })
  }
  const asked: unknown[] = []
  const coordinated: unknown[] = []
  let value: Fact | null | undefined | 'throw' = { holds: true }
  let coordinator: 'ok' | 'denied' = 'ok'
  const plugin = createSessionBlockPlugin<typeof KEY, Fact>({
    name: 'other-fact-block',
    block: { key: KEY, producer: { producer: 'other' }, declaration: {} as never },
    tenant: work.tenant,
    principal: 'producer',
    coordinator: async input => {
      coordinated.push(input)
      return coordinator === 'ok'
        ? succeed('coordinator-of-the-session')
        : fail({ kind: 'denied', action: 'coordinate' })
    },
    value: async (access, given) => {
      asked.push({ access, residents: given.residents })
      if (value === 'throw') throw new Error('the other domain is down')
      return value
    },
  })
  return {
    scene,
    context,
    work,
    plugin,
    published,
    invalidated,
    asked,
    coordinated,
    supplied: (scope: unknown) =>
      supply?.({ principal: scene.sessionAccess.principal, tenant: work.tenant, scope }),
    set: (next: typeof value) => {
      value = next
    },
    deny: () => {
      coordinator = 'denied'
    },
    start: async () => {
      await context.mount(Runtime)
      await context.mount(Scopes)
      return context.mount(plugin)
    },
  }
}

it('settles nothing before it is mounted, and again once it is taken down', async () => {
  const m = await mounted('block-plugin-unmounted')
  expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'unavailable' })
  const fiber = await m.start()
  expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'refreshed' })
  await fiber.dispose()
  expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'unavailable' })
  expect(m.published).toEqual([{ holds: true }])
})

it('reads the value as the coordinator of that session, for the tenant it was mounted for, with the work as it stands', async () => {
  const m = await mounted('block-plugin-identity')
  await m.start()
  await m.plugin.settle(m.work.session, m.work)
  expect(m.coordinated).toEqual([{ tenant: m.work.tenant, session: m.work.session }])
  expect(m.asked).toEqual([
    {
      access: {
        principal: 'coordinator-of-the-session',
        tenant: m.work.tenant,
        session: m.work.session,
      },
      residents: m.work.residents,
    },
  ])
})

it('publishes the value before a step only when it is not the one given last', async () => {
  const m = await mounted('block-plugin-distinct')
  await m.start()
  for (const holds of [true, true, false, false, true]) {
    m.set({ holds })
    expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'refreshed' })
  }
  expect(m.published).toEqual([{ holds: true }, { holds: false }, { holds: true }])
  expect(m.invalidated).toEqual([])
})

it('withdraws the value while the other domain cannot give it, throws, or the coordinator is refused', async () => {
  const m = await mounted('block-plugin-unreadable')
  await m.start()
  await m.plugin.settle(m.work.session, m.work)
  for (const next of [undefined, 'throw'] as const) {
    m.set(next)
    expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'unavailable' })
    m.set({ holds: true })
    await m.plugin.settle(m.work.session, m.work)
  }
  m.deny()
  expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'unavailable' })
  // Given at first and again after each of the two it could not be read; the refusal reads nothing.
  expect(m.published).toEqual([{ holds: true }, { holds: true }, { holds: true }])
  expect(m.invalidated).toHaveLength(3)
  expect(m.asked).toHaveLength(5)
})

it('answers that the block has no value when the other domain says there is none, withdrawn once, and supplies none on demand', async () => {
  const m = await mounted('block-plugin-none')
  await m.start()
  await m.plugin.settle(m.work.session, m.work)
  m.set(null)
  expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'refreshed' })
  expect(await m.plugin.settle(m.work.session, m.work)).toEqual({ kind: 'refreshed' })
  expect(m.invalidated).toHaveLength(1)
  const binding = m.work.contextScopes?.find(each => each.ended === null)
  if (binding === undefined) throw new Error('the session has no open context scope')
  expect(await m.supplied(ok(decodeScopeRef({ ref: binding.scope })))).toEqual({ kind: 'none' })
})

it('supplies a scope on demand with the value read from the session as it stands, and refuses a reader the session refuses', async () => {
  const m = await mounted('block-plugin-supply')
  await m.start()
  const binding = m.work.contextScopes?.find(each => each.ended === null)
  if (binding === undefined) throw new Error('the session has no open context scope')
  const scope = ok(decodeScopeRef({ ref: binding.scope }))
  expect(await m.supplied(scope)).toEqual({ kind: 'value', value: { holds: true } })
  m.set(undefined)
  expect(await m.supplied(scope)).toEqual({ kind: 'unavailable' })
})
