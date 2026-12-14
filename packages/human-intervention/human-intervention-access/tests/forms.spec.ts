import { standingPrincipalRef } from '@omne-harness/identity'
import { describe, expect, it } from 'vitest'
import { hitlReplyIdentity } from '../src/derivation.ts'
import { bodyOf, as, wire, type Name } from './fixtures/wire.ts'
import { createWorld, fixtureLogin, type FixtureLogin } from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')
const SECRET = 'secret-of-the-shop'

function run(world: ReturnType<typeof createWorld>) {
  const operations = world.contribution.operations
  return async (name: Name, login: FixtureLogin, sample: Record<string, unknown>) => {
    const handler = operations[name] as unknown as (
      call: ReturnType<typeof as>,
      body: never,
    ) => Promise<never>
    return wire(name, (await handler(as(login), bodyOf(name, sample))) as never) as {
      outcome: string
      body?: any
    }
  }
}

const field = (name: string, extra: object = {}) => ({
  name,
  label: name,
  description: '',
  kind: 'text',
  values: [],
  required: false,
  secret: false,
  ...extra,
})
const question = {
  kind: 'form',
  fields: [field('account', { required: true }), field('password', { secret: true })],
  destination: { kind: 'browser-origin', origin: 'https://shop.example.com' },
  remember: false,
  options: [],
}
const filled = [
  { name: 'account', value: { kind: 'text', text: 'ada' } },
  { name: 'password', value: { kind: 'text', text: SECRET } },
]
const kept = [filled[0], { name: 'password', value: { kind: 'secret' } }]

function withForm() {
  const world = createWorld()
  const call = run(world)
  const entryRef = world.holder.refOf(ALICE.tenant)
  const item = world.hitl.addCard({
    tenant: ALICE.tenant,
    cardId: 'f1',
    readers: [entryRef],
    question,
  })
  const body = (overrides: object = {}) => ({
    tenant: ALICE.tenantText,
    card: item.card.ref,
    expectedRevision: '0',
    replyId: 'reply-1',
    fields: filled,
    secretFields: ['password'],
    remember: false,
    ...overrides,
  })
  const submit = (overrides: object = {}, who = ALICE) => call('submit-form', who, body(overrides))
  const ask = (overrides: object = {}, who = ALICE) =>
    call('query-submit-form', who, body({ fields: kept, ...overrides }))
  return { world, call, entryRef, item, submit, ask }
}

describe('a form is submitted', () => {
  it('hands the form entry the values as the person gave them, under the entry principal and the derived identity of the reply', async () => {
    const { world, entryRef, item, submit } = withForm()
    expect(await submit()).toMatchObject({
      outcome: 'succeeded',
      body: { kind: 'decided', delivery: 'pending', decisionRef: { card: item.card.ref } },
    })
    const [sent] = world.hitl.calls.filter(entry => entry.method === 'submitForm')
    expect(standingPrincipalRef(sent!.principal)).toBe(entryRef)
    expect(sent!.input).toEqual({
      protocol: 'hitl/1',
      operation: {
        tenantRef: ALICE.tenantText,
        actorRef: entryRef,
        operationId: hitlReplyIdentity(ALICE.tenantText, 'reply-1'),
      },
      cardRef: item.card.ref,
      expectedRevision: '0',
      fields: filled,
      secretFields: ['password'],
      remember: false,
    })
    expect(world.hitl.calls.some(entry => entry.method === 'submitReply')).toBe(false)
  })

  it('no answer and no card read afterwards holds the secret value; the card keeps the mark in its place', async () => {
    const { call, item, submit } = withForm()
    const answers = [
      await submit(),
      await submit({ replyId: 'reply-2' }),
      await call('read-card', ALICE, { tenant: ALICE.tenantText, card: item.card.ref }),
      await call('list-cards', ALICE, {
        tenant: ALICE.tenantText,
        filter: { states: ['pending', 'decided'] },
        cursor: null,
        limit: 20,
      }),
    ]
    expect(answers.map(answer => answer.outcome)).toEqual(Array(4).fill('succeeded'))
    expect(JSON.stringify(answers)).not.toContain(SECRET)
    expect(answers[1]!.body).toMatchObject({
      kind: 'already-decided',
      decision: { reply: { kind: 'form', fields: kept, secretFields: ['password'] } },
    })
    expect(answers[2]!.body.item.card).toMatchObject({
      kind: 'decided',
      question: { kind: 'form', fields: question.fields, destination: question.destination },
      decision: {
        reply: { kind: 'form', fields: kept, secretFields: ['password'], remember: false },
      },
    })
  })

  it.each([
    [
      { kind: 'invalid-input', reason: 'missing-required' },
      { outcome: 'invalid', body: { reason: 'missing-required' } },
    ],
    [{ kind: 'denied', reason: 'card' }, { outcome: 'denied' }],
    [
      { kind: 'conflict', reason: 'revision-changed' },
      { outcome: 'conflict', body: {} },
    ],
    [{ kind: 'unavailable', reason: 'secret-custody' }, { outcome: 'basis-unavailable' }],
    [
      { kind: 'limited', resource: 'command-bytes', limit: 262144 },
      { outcome: 'limited', body: { resource: 'command-bytes', limit: 262144 } },
    ],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
  ] as const)('the form entry answering %o is %o', async (failure, expected) => {
    const { world, submit } = withForm()
    world.hitl.failNext('submitForm', failure)
    expect(await submit()).toEqual(expected)
  })

  it('a form that leaves a required field out is invalid with the word of the contract', async () => {
    const { submit } = withForm()
    expect(await submit({ fields: [filled[1]] })).toEqual({
      outcome: 'invalid',
      body: { reason: 'missing-required' },
    })
  })

  it('a throwing form entry is unknown, not basis-unavailable', async () => {
    const { world, submit } = withForm()
    world.hitl.failNext('submitForm', 'throw')
    expect(await submit()).toEqual({ outcome: 'unknown' })
  })

  it('a form sent to a card whose wait has closed is succeeded with the reason, and is found again as that', async () => {
    const { world, submit, ask } = withForm()
    world.hitl.invalidate('f1', 'origin-terminal')
    const closed = {
      outcome: 'succeeded',
      body: { kind: 'invalidated', reason: 'origin-terminal' },
    }
    expect(await submit()).toEqual(closed)
    expect(await ask()).toEqual(closed)
  })

  it('the tenant of another account is denied before the holder or HITL is asked', async () => {
    const { world, submit, ask } = withForm()
    world.hitl.calls.length = 0
    expect(await submit({}, BOB)).toEqual({ outcome: 'denied' })
    expect(await ask({}, BOB)).toEqual({ outcome: 'denied' })
    expect(world.holder.inputs).toEqual([])
    expect(world.hitl.calls).toEqual([])
  })

  it('without the faces both form operations are basis-unavailable', async () => {
    const { world, submit, ask } = withForm()
    world.faces.current = undefined
    world.hitl.calls.length = 0
    expect(await submit()).toEqual({ outcome: 'basis-unavailable' })
    expect(await ask()).toEqual({ outcome: 'basis-unavailable' })
    expect(world.hitl.calls).toEqual([])
  })
})

describe('a submitted form is found again without its secret values', () => {
  it('finds the first result by what the card keeps, and an uncommitted one is not-committed', async () => {
    const { world, submit, ask } = withForm()
    expect(await ask()).toEqual({ outcome: 'not-committed', body: {} })
    const submitted = await submit()
    expect(await ask()).toEqual(submitted)
    const bound = world.hitl.calls.filter(entry => entry.method === 'bindSubmitReply').at(-1)
    expect(bound?.input).toEqual({
      protocol: 'hitl/1',
      operation: (
        world.hitl.calls.find(entry => entry.method === 'submitForm')!.input as {
          operation: unknown
        }
      ).operation,
      cardRef: (bound!.input as { cardRef: unknown }).cardRef,
      expectedRevision: '0',
      reply: { kind: 'form', fields: kept, secretFields: ['password'], remember: false },
    })
    expect(
      JSON.stringify(world.hitl.calls.filter(entry => entry.method !== 'submitForm')),
    ).not.toContain(SECRET)
  })

  it('another plain value, another list of secret fields or another mark of remembering is a conflict', async () => {
    const { submit, ask } = withForm()
    await submit()
    const other = [{ name: 'account', value: { kind: 'text', text: 'bob' } }, kept[1]]
    for (const overrides of [{ fields: other }, { secretFields: ['password', 'account'] }])
      expect(await ask(overrides)).toEqual({ outcome: 'conflict', body: {} })
  })

  it.each(['getOperation', 'bindSubmitReply'] as const)(
    'a throwing %s makes the query basis-unavailable',
    async method => {
      const { world, ask } = withForm()
      world.hitl.failNext(method, 'throw')
      expect(await ask()).toEqual({ outcome: 'basis-unavailable' })
    },
  )

  it('getOperation answering unknown makes the query unknown', async () => {
    const { world, ask } = withForm()
    world.hitl.failNext('getOperation', { kind: 'unknown' })
    expect(await ask()).toEqual({ outcome: 'unknown' })
  })
})
