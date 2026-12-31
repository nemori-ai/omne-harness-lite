import {
  decisionAnswersBlock,
  embeddingsBlock,
  packVector,
  rankingBlock,
  type ModelDelivery,
} from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { expect, it } from 'vitest'
import {
  MODELS_ASKER_CONSUMER,
  createModelsAsking,
  modelCallOf,
  verifyAskerHandoff,
  type ModelsCallSource,
} from '../src/index.ts'
import { delivery, VERSION, type Result } from './deliveries.ts'
import { createWorld, TENANT } from './world.ts'

const CHAT = { model: 'm-1', prompt: 'say hi' }
const PAINT = { model: 'm-1', parameters: { prompt: 'a cat' } }
const KEPT_MS = 60_000

function clock() {
  const due: { ms: number; fire: () => void; live: boolean }[] = []
  const after = (ms: number) => {
    const entry = { ms, fire: () => {}, live: true }
    const promise = new Promise<void>(resolve => {
      entry.fire = resolve
    })
    due.push(entry)
    return { promise, cancel: () => void (entry.live = false) }
  }
  const pass = async (ms: number) => {
    for (const entry of due.filter(each => each.live && each.ms <= ms)) entry.fire()
    await settle()
  }
  return { after, pass, running: () => due.filter(each => each.live).length }
}
const settle = () => new Promise(resolve => setImmediate(resolve))

/** Model as an asker meets it: it takes calls, and gives what one ended with to the receiver. */
function world(over: { admit?: () => Promise<unknown>; runtime?: () => undefined } = {}) {
  const time = clock()
  const asking = createModelsAsking({ after: time.after, keptMs: KEPT_MS })
  const taken: { call: string; consumer: Result['consumer'] }[] = []
  const cancelled: object[] = []
  const profile = { definition: { kind: 'llm', input: ['text'], representation: 'rep' } }
  const resolve = async ({ required }: { required: { kind: string } }) =>
    succeed({
      kind: 'resolved',
      profile: { ...profile, definition: { ...profile.definition, kind: required.kind } },
      selectable: true,
      reasons: [],
      credential: 'available',
    })
  const calls = {
    admit: async (input: { call: string; consumer: Result['consumer'] }) => {
      taken.push(input)
      return over.admit === undefined ? succeed({}) : over.admit()
    },
    cancel: async (input: { call: string }) => {
      cancelled.push(input)
      return succeed({})
    },
  }
  const source = {
    ...createWorld().source(),
    profiles: () => ({ resolve }),
    requests: () => ({ prepare: async () => succeed({ kind: 'llm' }) }),
    generations: () => ({ prepare: async () => succeed({ kind: 'generation' }) }),
    decisions: () => ({ prepare: async () => succeed({ kind: 'decisions' }) }),
    embeddings: () => ({ prepare: async () => succeed({ kind: 'embedding' }) }),
    reranks: () => ({ prepare: async () => succeed({ kind: 'rerank' }) }),
    runtime: over.runtime ?? (() => ({ calls })),
  } as unknown as ModelsCallSource
  const push = (given: ModelDelivery) =>
    asking.receiver.push({
      access: { principal: null, tenant: TENANT },
      delivery: given,
      signal: new AbortController().signal,
    })
  const ends = (
    index = 0,
    termination?: Parameters<typeof delivery>[0],
    more: Partial<Result> = {},
  ) => {
    const { consumer } = taken[index]!
    const { reference } = modelCallOf(TENANT, consumer.position)
    const base = { ...delivery(termination), ...more }
    return push({ ...base, consumer, key: { ...base.key, reference } })
  }
  const as = (asker: string) => asking.asker(source, { work: 'ses_one', asker })
  return { asking, time, taken, cancelled, push, ends, as }
}

it('gives the asker what its call ended with, and Model the receipt it verifies', async () => {
  const { as, ends, taken, time } = world()
  const asked = as('plugin:notes').ask('chat', CHAT, 1_000)
  await settle()
  expect(taken[0]?.consumer).toMatchObject({
    owner: MODELS_ASKER_CONSUMER,
    work: 'ses_one',
    purpose: 'chat',
  })
  const receipt = await ends()
  expect(await asked).toMatchObject({ kind: 'done', value: { reply: 'seven' } })
  expect(time.running()).toBe(0)
  if ('failure' in receipt) throw new Error('refused')
  const { call } = modelCallOf(TENANT, taken[0]!.consumer.position)
  const handoff = { call, result: VERSION, consumer: taken[0]!.consumer }
  const custody = receipt.ok.evidence
  expect(verifyAskerHandoff({ ...handoff, evidence: { kind: 'retained', custody } })).toEqual(
    custody,
  )
  const forged = { ...custody, digest: 'other' }
  expect(
    verifyAskerHandoff({ ...handoff, evidence: { kind: 'retained', custody: forged } }),
  ).toBeNull()
})

it('lets a call go at its limit: it is stopped, and what still comes of it is refused', async () => {
  const { as, ends, taken, time, cancelled } = world()
  const asked = as('plugin:notes').ask('chat', CHAT, 1_000)
  await settle()
  await time.pass(1_000)
  expect(await asked).toEqual({ kind: 'unavailable', why: 'it did not end within 1000 ms' })
  const { call, operation } = modelCallOf(TENANT, taken[0]!.consumer.position)
  expect(cancelled).toEqual([
    expect.objectContaining({ tenant: TENANT, call, operation: operation('cancel') }),
  ])
  expect(await ends()).toEqual(fail({ kind: 'denied' }))
})

it('gives a decision by its questions, with what it cost', async () => {
  const { as, ends } = world()
  const ask = { state: 'It rains.', questions: { wet: { type: 'noul', instructions: 'Wet?' } } }
  const asked = as('plugin:notes').ask('decide', { model: 'm-1', ask }, 1_000)
  await settle()
  const answers = { wet: { type: 'noul', noul: 0.9 } }
  const said = [{ kind: 'sealed', block: decisionAnswersBlock(answers as never), trims: [] }]
  const cost = { currency: 'USD', total: '0.0001' }
  const accounts = [{ account: { usage: { input: '7' }, cost } }, { account: null }]
  await ends(0, undefined, { parts: said, accounts } as never)
  expect(await asked).toEqual({
    kind: 'done',
    value: { answers, usage: { input: '7' }, cost },
  })
})

it.each([
  [{ kind: 'unavailable', dependency: 'd', diagnostic: 'later' }, 'unavailable'],
  [{ kind: 'denied' }, 'refused'],
] as const)('says why Model did not take a call: %j is %s', async (failure, kind) => {
  const { as, time } = world({ admit: async () => fail(failure) })
  const answer = await as('plugin:notes').ask('chat', CHAT, 1_000)
  expect(answer).toMatchObject({ kind, why: expect.stringContaining(failure.kind) })
  expect(time.running()).toBe(0)
})

it('gives the vectors themselves and the order, as code that asks needs them', async () => {
  const { as, ends } = world()
  const sealed = (block: unknown) => ({
    parts: [{ kind: 'sealed', block, trims: [] }] as unknown as Result['parts'],
  })
  const placing = as('p').ask('embed', { model: 'm-1', items: ['a', 'b'] }, 100)
  await settle()
  const vectors = [packVector([3, 4])!, packVector([1, 0])!]
  const space = { name: 'one', dimensions: '2' }
  await ends(0, undefined, sealed(embeddingsBlock({ space, form: 'single', vectors })))
  expect(await placing).toMatchObject({
    kind: 'done',
    value: {
      space: 'one',
      dimensions: 2,
      vectors: [
        [0.6, 0.8],
        [1, 0],
      ],
    },
  })
  const ranking = as('p').ask('rerank', { model: 'm-1', query: 'q', documents: ['a', 'b'] }, 100)
  await settle()
  const order = [
    { document: 1, score: 0.9 },
    { document: 0, score: 0.1 },
  ]
  await ends(1, undefined, sealed(rankingBlock(order)))
  expect(await ranking).toMatchObject({ kind: 'done', value: { ranking: order } })
})

it('is unavailable while Model is away, and lists models all the same', async () => {
  const { as, taken } = world({ runtime: () => undefined })
  const plugin = as('plugin:notes')
  expect(await plugin.ask('chat', CHAT, 1_000)).toEqual({
    kind: 'unavailable',
    why: 'Model is not there now',
  })
  expect(taken).toEqual([])
  const help = await plugin.ask('help' as never, {}, 1_000)
  expect(help.kind).toBe('refused')
})

it('gives Model the receipt of an account whether or not somebody waits, and takes no live call', async () => {
  const { push } = world()
  const { reference } = modelCallOf(TENANT, 'plugin:notes/1')
  const key = { kind: 'account', reference, dispatch: 'd1', revision: '2' }
  expect(await push({ kind: 'account', key } as never)).toMatchObject({
    ok: { key, evidence: { owner: MODELS_ASKER_CONSUMER, revision: '1' } },
  })
  const failed = async (given: object) => (await push(given as never)) as { failure?: object }
  expect((await failed({ kind: 'live' })).failure).toMatchObject({ kind: 'invalid', field: 'kind' })
  const nothing = { kind: 'result', key: { ...key, reference: 'no reference' } }
  expect((await failed(nothing)).failure).toMatchObject({ kind: 'invalid', field: 'key' })
  expect((await failed({ kind: 'products', key })).failure).toEqual({ kind: 'denied' })
})

it('says a call that failed is refused with why, not done', async () => {
  const { as, ends } = world()
  const asked = as('plugin:notes').ask('chat', CHAT, 1_000)
  await settle()
  await ends(0, { kind: 'interrupted', by: 'cancel' } as never)
  expect(await asked).toEqual({ kind: 'refused', why: 'the call was stopped' })
})

it('does not know what became of a call whose admission was lost, and refuses its result', async () => {
  const lost = async () => fail({ kind: 'commit-unknown', operation: 'o' })
  const { as, ends } = world({ admit: lost })
  expect(await as('plugin:notes').ask('chat', CHAT, 1_000)).toEqual({ kind: 'unknown' })
  expect(await ends()).toEqual(fail({ kind: 'denied' }))
})

it('does not know what became of a call Model broke off at, so that nobody pays for it twice', async () => {
  const { as, ends, time } = world({ admit: () => Promise.reject(new Error('gone')) })
  expect(await as('plugin:notes').ask('chat', CHAT, 1_000)).toEqual({ kind: 'unknown' })
  expect(await ends()).toEqual(fail({ kind: 'denied' }))
  expect(time.running()).toBe(0)
})

it('gives a generation once, to the asker that made it alone', async () => {
  const { as, ends, time } = world()
  const begun = await as('plugin:notes').ask('generate', PAINT, 0)
  if (begun.kind !== 'running') throw new Error(JSON.stringify(begun))
  const waiting = as('plugin:notes').take(begun.call, 10)
  await time.pass(10)
  expect(await waiting).toEqual(begun)
  await ends()
  expect((await as('plugin:thief').take(begun.call, 10)).kind).toBe('refused')
  const both = await Promise.all([0, 1].map(() => as('plugin:notes').take(begun.call, 10)))
  expect(both.map(each => each.kind).sort()).toEqual(['done', 'refused'])
  expect((await as('plugin:notes').take(begun.call, 10)).kind).toBe('refused')
  expect(time.running()).toBe(0)
})

it('keeps a generation nobody takes for its time, then lets it go', async () => {
  const { as, ends, time, cancelled } = world()
  const begun = await as('plugin:notes').ask('generate', PAINT, 0)
  if (begun.kind !== 'running') throw new Error(JSON.stringify(begun))
  await time.pass(KEPT_MS)
  expect(cancelled).toHaveLength(1)
  expect(await ends()).toEqual(fail({ kind: 'denied' }))
  expect((await as('plugin:notes').take(begun.call, 10)).kind).toBe('refused')
})

it('names what is wrong with the params, and sends nothing', async () => {
  const { as, taken } = world()
  const answer = await as('plugin:notes').ask('chat', { model: 'm-1', promt: 'hi' }, 1_000)
  expect(answer).toMatchObject({ kind: 'refused' })
  expect(answer.kind === 'refused' && answer.why).toMatch(/prompt/u)
  expect(taken).toHaveLength(0)
})

it('tells whoever still waits when it closes, and takes nothing new', async () => {
  const { as, asking, taken, time } = world()
  const begun = await as('plugin:notes').ask('generate', PAINT, 0)
  if (begun.kind !== 'running') throw new Error(JSON.stringify(begun))
  const waiting = [
    as('plugin:notes').take(begun.call, 10),
    as('plugin:notes').ask('chat', CHAT, 10),
  ]
  await settle()
  asking.close()
  expect((await Promise.all(waiting)).map(each => each.kind)).toEqual([
    'unavailable',
    'unavailable',
  ])
  expect((await as('plugin:notes').ask('chat', CHAT, 10)).kind).toBe('unavailable')
  expect([taken.length, time.running()]).toEqual([2, 0])
})

it('refuses each result once it is closed', async () => {
  const { as, asking, ends, time } = world()
  await as('plugin:notes').ask('generate', PAINT, 0)
  asking.close()
  expect(time.running()).toBe(0)
  expect(await ends()).toEqual(fail({ kind: 'denied' }))
})
