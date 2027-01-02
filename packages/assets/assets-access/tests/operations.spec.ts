import type { AnswerOf } from '@omne-harness/access-cordis-contract'
import { assetsProtocol } from '@omne-harness/assets-protocol'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import type { WriteOutcome } from '../src/ports.ts'
import {
  ASSET,
  INDEPENDENT,
  READ_REFUSALS,
  VIEWS,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type FixtureLogin,
  type FixturePrincipal,
  type World,
} from './fixtures/world.ts'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}
function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}

type Operations = typeof assetsProtocol.operations
type Name = keyof Operations

function wire<K extends Name>(name: K, answer: AnswerOf<Operations[K]>) {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const codec = (assetsProtocol.operations[name].outcomes as Record<string, unknown>)[
    answer.outcome
  ] as { write(value: unknown, limits: JsonLimits): { ok: boolean; value?: never } }
  const written = codec.write(answer.body, limits)
  if (!written.ok || written.value === undefined) throw new Error(`${answer.outcome} did not write`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) as unknown }
}

const signal = new AbortController().signal
const as = (login: FixtureLogin) => ({
  principal: loginIdentity(login),
  messageId: 'm-1',
  signal,
})

const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')
const principalOf = (login: FixtureLogin): FixturePrincipal => ({
  account: login.account,
  tenantText: login.tenantText,
})

function body<K extends Name>(name: K, sample: Record<string, unknown>) {
  const read = assetsProtocol.operations[name].body.read(tree(sample), limits)
  if (!read.ok) throw new Error(`${name} sample did not read`)
  return read.value as never
}
const WRITE = { owner: ASSET, item: 'invoke', operation: 'op-1', expectedRevision: '12' }
const bodies = (login: FixtureLogin) => ({
  'list-settings': body('list-settings', {
    tenant: login.tenantText,
    scope: { kind: 'asset' },
    after: null,
    limit: 20,
  }),
  'describe-setting': body('describe-setting', {
    tenant: login.tenantText,
    owner: ASSET,
    item: 'invoke',
  }),
  'set-setting': body('set-setting', {
    tenant: login.tenantText,
    ...WRITE,
    value: { kind: 'permission', pick: 'auto' },
  }),
  'clear-setting': body('clear-setting', { tenant: login.tenantText, ...WRITE }),
})

function call<K extends (typeof NAMES)[number]>(
  world: World,
  name: K,
  login: FixtureLogin,
  target = login,
) {
  const handler = world.contribution.operations[name] as (
    context: ReturnType<typeof as>,
    value: unknown,
  ) => Promise<AnswerOf<Operations[K]>>
  return handler(as(login), bodies(target)[name])
}

const NAMES = ['list-settings', 'describe-setting', 'set-setting', 'clear-setting'] as const

describe('list-settings', () => {
  it('hands over the tenant, the principal, the half it asks for, after and limit', async () => {
    const world = createWorld()
    await call(world, 'list-settings', ALICE)
    expect(world.calls()).toEqual([
      {
        method: 'list',
        input: {
          principal: principalOf(ALICE),
          tenant: ALICE.tenant,
          scope: { kind: 'asset' },
          after: null,
          limit: 20,
        },
      },
    ])
  })

  it.each([[{ kind: 'asset', asset: { name: 'shell' } }], [{ kind: 'independent' }]])(
    'hands over the scope %o and the next text of the page before',
    async scope => {
      const world = createWorld()
      const handler = world.contribution.operations['list-settings']
      await handler(
        as(ALICE),
        body('list-settings', { tenant: ALICE.tenantText, scope, after: '20', limit: 5 }),
      )
      expect(world.calls()[0]?.input).toMatchObject({ scope, after: '20', limit: 5 })
    },
  )

  it('a listed page carries each item with its value, source, revision and editability', async () => {
    const world = createWorld()
    world.answer({
      list: { kind: 'listed', items: Object.values(VIEWS), next: '3', completeness: 'partial' },
    })
    const answer = await call(world, 'list-settings', ALICE)
    expect(wire('list-settings', answer)).toEqual({
      outcome: 'succeeded',
      body: { items: Object.values(VIEWS), next: '3', completeness: 'partial' },
    })
  })

  it('a permission item no governance declaration interprets now is said to be so, with nothing let through', async () => {
    const world = createWorld()
    const effective = { kind: 'undeclared' } as const
    const editable = { kind: 'no', reason: 'not-a-source' } as const
    const view = { ...VIEWS.permission, effective, bound: null, editable }
    world.answer({ list: { kind: 'listed', items: [view], next: null, completeness: 'complete' } })
    expect(wire('list-settings', await call(world, 'list-settings', ALICE))).toMatchObject({
      body: { items: [{ ...view, effective: { kind: 'empty-bound' }, undeclared: true }] },
    })
  })

  it('an item that is not settled is of its own kind with nothing in force, and says why and what there is to do', async () => {
    const world = createWorld()
    const editable = { kind: 'no', reason: 'not-a-source' } as const
    const said = { reason: '换过内容。', now: '清除这一项。' }
    const ordinary = {
      ...VIEWS.ordinary,
      effective: { value: { kind: 'unset' }, source: null },
      editable,
    } as const
    const permission = { ...VIEWS.permission, effective: { kind: 'undeclared' }, editable } as const
    const unsettled = [ordinary, permission].map(view => ({
      owner: view.owner,
      item: view.item,
      revision: view.revision,
      declaration: view.declaration,
      kind: 'unsettled' as const,
      ...said,
      shown: view,
    }))
    world.answer({
      list: { kind: 'listed', items: unsettled, next: null, completeness: 'complete' },
    })
    expect(wire('list-settings', await call(world, 'list-settings', ALICE))).toMatchObject({
      body: {
        items: [
          { ...ordinary, unsettled: said },
          {
            ...permission,
            effective: { kind: 'empty-bound' },
            undeclared: true,
            unsettled: said,
          },
        ],
      },
    })
  })
})

describe('describe-setting', () => {
  it('hands over the owner and the item', async () => {
    const world = createWorld()
    await call(world, 'describe-setting', ALICE)
    expect(world.calls()).toEqual([
      {
        method: 'describe',
        input: {
          principal: principalOf(ALICE),
          tenant: ALICE.tenant,
          owner: ASSET,
          item: 'invoke',
        },
      },
    ])
  })

  it('hands over an independent owner as it came, and its view goes back with its owner', async () => {
    const world = createWorld()
    world.answer({
      describe: { kind: 'described', item: { ...VIEWS.ordinary, owner: INDEPENDENT } },
    })
    const handler = world.contribution.operations['describe-setting']
    const answer = await handler(
      as(ALICE),
      body('describe-setting', { tenant: ALICE.tenantText, owner: INDEPENDENT, item: 'timezone' }),
    )
    expect(world.calls()[0]?.input).toMatchObject({ owner: INDEPENDENT, item: 'timezone' })
    expect(wire('describe-setting', answer)).toEqual({
      outcome: 'succeeded',
      body: { item: { ...VIEWS.ordinary, owner: INDEPENDENT } },
    })
  })

  it('an ordinary item goes out with the names of its enum values and its unit as the face gave them', async () => {
    const world = createWorld()
    const enumLabels = [{ value: 'read', title: '许读', description: '可以读，不能写。' }]
    const item = { ...VIEWS.ordinary, enumLabels, unit: '分钟' }
    world.answer({ describe: { kind: 'described', item } })
    const answer = await call(world, 'describe-setting', ALICE)
    expect(wire('describe-setting', answer)).toEqual({ outcome: 'succeeded', body: { item } })
  })

  it.each(Object.entries(VIEWS))('a described %s item carries its revision', async (_, view) => {
    const world = createWorld()
    world.answer({ describe: { kind: 'described', item: view } })
    const answer = await call(world, 'describe-setting', ALICE)
    expect(wire('describe-setting', answer)).toEqual({ outcome: 'succeeded', body: { item: view } })
  })
})

describe('reads map the refusals of the face', () => {
  const expected = {
    denied: { outcome: 'denied' },
    'not-visible': { outcome: 'not-visible', body: {} },
    conflict: { outcome: 'conflict', body: {} },
    unavailable: { outcome: 'basis-unavailable' },
  } as const
  for (const name of ['list-settings', 'describe-setting'] as const)
    it.each(READ_REFUSALS)(`${name} maps %s`, async kind => {
      const world = createWorld()
      world.answer({ list: { kind }, describe: { kind } })
      const answer = await call(world, name, ALICE)
      expect(wire(name, answer)).toEqual(expected[kind])
    })
})

describe('set-setting', () => {
  it('hands over the operation, the revision read and a pick', async () => {
    const world = createWorld()
    await call(world, 'set-setting', ALICE)
    expect(world.calls()).toEqual([
      {
        method: 'set',
        input: {
          principal: principalOf(ALICE),
          tenant: ALICE.tenant,
          ...WRITE,
          value: { kind: 'permission', pick: 'auto' },
        },
      },
    ])
  })

  it('hands over an ordinary value as plain JSON', async () => {
    const world = createWorld()
    const value = { depth: [1, 'two', null, true, { nested: 2.5 }] }
    await world.contribution.operations['set-setting'](
      as(ALICE),
      body('set-setting', {
        tenant: ALICE.tenantText,
        ...WRITE,
        value: { kind: 'ordinary', value },
      }),
    )
    expect(world.calls()[0]?.input).toMatchObject({ value: { kind: 'ordinary', value } })
  })

  it('keeps a key named __proto__ as an own key of the value', async () => {
    const world = createWorld()
    const value = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>
    await world.contribution.operations['set-setting'](
      as(ALICE),
      body('set-setting', {
        tenant: ALICE.tenantText,
        ...WRITE,
        value: { kind: 'ordinary', value },
      }),
    )
    const [handedCall] = world.calls()
    if (handedCall === undefined) throw new Error('the face was not called')
    const handed = (handedCall.input as { value: { value: object } }).value.value
    expect(Object.hasOwn(handed, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(handed)).toBe(Object.prototype)
  })

  it('hands over a secret as it came: the face answers for it', async () => {
    const world = createWorld()
    await world.contribution.operations['set-setting'](
      as(ALICE),
      body('set-setting', {
        tenant: ALICE.tenantText,
        ...WRITE,
        value: { kind: 'secret', secret: 's' },
      }),
    )
    expect(world.calls()[0]?.input).toMatchObject({ value: { kind: 'secret', secret: 's' } })
  })
})

describe('clear-setting', () => {
  it('hands over the operation and the revision read, and no value', async () => {
    const world = createWorld()
    await call(world, 'clear-setting', ALICE)
    expect(world.calls()).toEqual([
      { method: 'clear', input: { principal: principalOf(ALICE), tenant: ALICE.tenant, ...WRITE } },
    ])
  })
})

describe('a pick and a clear for one target of a permission item', () => {
  it('hand the target to the face', async () => {
    const world = createWorld()
    const site = 'https://example.com'
    const handlers = world.contribution.operations as unknown as Readonly<
      Record<string, (context: ReturnType<typeof as>, value: unknown) => Promise<unknown>>
    >
    const tenant = ALICE.tenantText
    await handlers['set-setting']!(
      as(ALICE),
      body('set-setting', {
        tenant,
        ...WRITE,
        value: { kind: 'permission', pick: 'auto', target: site },
      }),
    )
    await handlers['clear-setting']!(
      as(ALICE),
      body('clear-setting', { tenant, ...WRITE, target: site }),
    )
    expect(world.calls()).toEqual([
      {
        method: 'set',
        input: {
          principal: principalOf(ALICE),
          tenant: ALICE.tenant,
          ...WRITE,
          value: { kind: 'permission', pick: 'auto', target: site },
        },
      },
      {
        method: 'clear',
        input: { principal: principalOf(ALICE), tenant: ALICE.tenant, ...WRITE, target: site },
      },
    ])
  })
})

describe('writes map every outcome of the face', () => {
  const rows: readonly (readonly [WriteOutcome, unknown])[] = [
    [
      { kind: 'written', revision: '13' },
      { outcome: 'succeeded', body: { revision: '13' } },
    ],
    [{ kind: 'no-change' }, { outcome: 'no-change', body: {} }],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'not-visible' }, { outcome: 'not-visible', body: {} }],
    [{ kind: 'invalid' }, { outcome: 'invalid', body: {} }],
    [{ kind: 'conflict' }, { outcome: 'conflict', body: {} }],
    ...(['locked', 'out-of-bound', 'prohibited-above', 'not-a-source'] as const).map(
      reason =>
        [
          { kind: 'not-writable', reason },
          { outcome: 'not-writable', body: { reason } },
        ] as const,
    ),
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
  ]
  for (const name of ['set-setting', 'clear-setting'] as const)
    it.each(rows)(`${name} maps %o`, async (outcome, expected) => {
      const world = createWorld()
      world.answer({ write: outcome })
      expect(wire(name, await call(world, name, ALICE))).toEqual(expected)
    })
})

describe('the principal for the target tenant', () => {
  it.each(NAMES)(
    '%s: a login of another account is denied and the face is not called',
    async name => {
      const world = createWorld()
      const answer = await call(world, name, BOB, ALICE)
      expect(answer).toEqual({ outcome: 'denied' })
      expect(world.calls()).toEqual([])
    },
  )

  it.each(NAMES)('%s: identity refuses, the refusal is answered as it is', async name => {
    for (const refusal of ['denied', 'basis-unavailable'] as const) {
      const world = createWorld()
      world.refuseTargets(refusal)
      expect(await call(world, name, ALICE)).toEqual({ outcome: refusal })
      expect(world.calls()).toEqual([])
    }
  })

  it.each(NAMES)('%s: identity throws, the basis is unavailable', async name => {
    const world = createWorld()
    world.refuseTargets('throw')
    expect(await call(world, name, ALICE)).toEqual({ outcome: 'basis-unavailable' })
    expect(world.calls()).toEqual([])
  })
})

describe('the face is taken at the call', () => {
  it.each(NAMES)('%s: the face is not on the tree, the basis is unavailable', async name => {
    const world = createWorld()
    world.removeFace()
    expect(await call(world, name, ALICE)).toEqual({ outcome: 'basis-unavailable' })
  })
})

describe('a face that throws', () => {
  it.each(['list-settings', 'describe-setting'] as const)(
    '%s: nothing was committed, the basis is unavailable',
    async name => {
      const world = createWorld()
      world.answer({ list: 'throw', describe: 'throw' })
      expect(await call(world, name, ALICE)).toEqual({ outcome: 'basis-unavailable' })
    },
  )

  it.each(['set-setting', 'clear-setting'] as const)(
    '%s: the write may have been handed over, the result is unknown',
    async name => {
      const world = createWorld()
      world.answer({ write: 'throw' })
      expect(await call(world, name, ALICE)).toEqual({ outcome: 'unknown' })
    },
  )
})
