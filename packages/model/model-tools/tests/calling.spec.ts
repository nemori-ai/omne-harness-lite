import { fail, succeed } from '@omne-harness/operation-result'
import {
  callFailureText,
  type CallFailure,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import { callExecutor, generateExecutor } from '../src/calling.ts'
import { attachModels, modelCallOf, type ModelsCallSource } from '../src/index.ts'
import { createWorld, TENANT } from './world.ts'

const CHAT = { command: 'chat', params: { model: 'm-1', prompt: 'say hi' } } as const
const { reference } = modelCallOf(TENANT, 'tcall_fixture')
const FREE = 'nothing was sent and nothing is charged'

type Calls = NonNullable<ReturnType<ModelsCallSource['runtime']>>['calls']
type Admits = () => Promise<unknown>

function context(source: ModelsCallSource | undefined): ToolSegmentContext {
  const held = { signal: new AbortController().signal } as ToolSegmentContext
  const scope = { context: held, limits: {}, finish: async () => ({ ok: undefined }) }
  if (source !== undefined) attachModels(scope as never, source)
  return held
}

const profile = { definition: { kind: 'llm', input: ['text'], representation: 'rep' } }
function sourceOf(
  calls: Partial<Record<keyof Calls, Admits>>,
  over: Partial<ModelsCallSource> = {},
) {
  const resolve = async () =>
    succeed({ kind: 'resolved', profile, selectable: true, reasons: [], credential: 'available' })
  return {
    ...createWorld().source(),
    profiles: () => ({ resolve }) as never,
    requests: () => ({ prepare: async () => succeed({ kind: 'llm' }) }) as never,
    runtime: () => ({ calls }) as never,
    ...over,
  }
}
const textOf = (command: string, segment: { failure: CallFailure } | object): string =>
  'failure' in segment ? callFailureText(`Models ${command}`, segment.failure) : 'no failure'
const begun = async (source: ModelsCallSource | undefined) =>
  callExecutor(1_000_000).initial(CHAT, null, context(source))

describe('a call that could not begin', () => {
  const failing = (failure: object) => async () => fail(failure)
  const unknown = failing({ kind: 'commit-unknown', operation: 'o' })
  const taken = async () => succeed({ kind: 'found', state: {} })
  it.each([
    [
      'Models is not connected to the call',
      undefined,
      'Models chat did not run: the models of this tenant are not connected to this call. Sending it again will not help. Instead: go on without them, or tell the person.',
    ],
    [
      'Model is away',
      sourceOf({}, { runtime: () => undefined }),
      `Models chat did not run: Model cannot be reached at this moment; ${FREE}. Nothing was done; send the same call again in a minute.`,
    ],
    [
      'the session cannot be read',
      sourceOf({}, { session: async () => Promise.reject(new Error('down')) }),
      `Models chat did not run: the session of this call cannot be reached at this moment; ${FREE}. Nothing was done; send the same call again in a minute.`,
    ],
    [
      'the tenant has all its calls open',
      sourceOf({
        admit: failing({ kind: 'unavailable', dependency: 'model-capacity', diagnostic: 'full' }),
      }),
      `Models chat did not run: this tenant has as many model calls open as it may have; ${FREE}. Nothing was done; send the same call again in a minute.`,
    ],
    [
      'Model takes no call now',
      sourceOf({
        admit: failing({ kind: 'unavailable', dependency: 'model-runtime', diagnostic: 'q' }),
        inspect: async () => succeed({ kind: 'not-accepted' }),
      }),
      `Models chat did not run: Model could not take the call; ${FREE}. Nothing was done; send the same call again in a minute.`,
    ],
    [
      'the caller may not make it',
      sourceOf({ admit: failing({ kind: 'denied', action: 'tenant' }) }),
      `Models chat did not run: you may not make this call; ${FREE}. Nothing in this call changes that: take another way, or tell the person.`,
    ],
    [
      'Model refuses what omne wrote',
      sourceOf({ admit: failing({ kind: 'invalid', field: '/request', reason: 'shape' }) }),
      'Models chat broke inside: Model did not take what omne wrote (/request: shape). This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'the answer of Model was lost, and Model did not take it',
      sourceOf({ admit: unknown, inspect: async () => succeed({ kind: 'not-accepted' }) }),
      `Models chat did not run: Model could not take the call; ${FREE}. Nothing was done; send the same call again in a minute.`,
    ],
    [
      'the answer of Model was lost, and Model cannot be asked',
      sourceOf({ admit: unknown, inspect: failing({ kind: 'unavailable' }) }),
      'Models chat has no result yet: whether omne took this call is not known. Anything it gives comes into this session by itself as a reminder: wait for that. Sending the same again is a second call, charged separately.',
    ],
  ])('%s', async (_name, source, told) => {
    expect(textOf('chat', await begun(source))).toBe(told)
  })

  it('goes on with a call Model took though its answer was lost, by the reference it was sent under', async () => {
    for (const admit of [unknown, async () => Promise.reject(new Error('gone'))])
      expect(await begun(sourceOf({ admit, inspect: taken }))).toMatchObject({
        ok: { kind: 'suspended', wait: { key: 'call' } },
      })
  })
})

const encoder = new TextEncoder()
const stateOf = (purpose: string, call: string = reference) =>
  encoder.encode(JSON.stringify({ call, model: 'm-1', purpose }))
const answerOf = (over: object = {}) => ({
  kind: 'answer' as const,
  value: {
    call: reference,
    result: 'mrver_1',
    outcome: 'completed',
    content: 'seven',
    limit: false,
    truncated: false,
    fault: null,
    ...over,
  },
})

describe('a call that ended', () => {
  const dispatches =
    (...records: readonly object[]) =>
    async () =>
      succeed(records)
  const resume = async (
    purpose: 'chat' | 'decide' | 'generate',
    answer: object,
    source: ModelsCallSource | undefined = sourceOf({ dispatches: dispatches() }),
    { checkpoint = stateOf(purpose), maximum = 1_000_000 } = {},
  ) => {
    const input = { checkpoint, response: answer } as never
    const executor = purpose === 'generate' ? generateExecutor : callExecutor(maximum)
    return executor.resume(input, null, context(source))
  }
  const fault = { cause: 'upstream-unavailable', diagnostic: 'connect-failed' }
  const record = (over: object) => ({ account: null, terminal: null, ...over })

  it('tells a failure from the dispatches Model keeps, and claims nothing free where they cannot be read', async () => {
    const kept = record({
      terminal: { kind: 'failed', fault: { ...fault, upstreamStatus: null, unsent: true } },
    })
    const failed = answerOf({ outcome: 'failed', content: null, fault })
    for (const purpose of ['chat', 'generate'] as const) {
      const source = sourceOf({ dispatches: dispatches(kept) })
      expect(textOf(purpose, await resume(purpose, failed, source))).toContain(FREE)
      const away = sourceOf({ dispatches: async () => fail({ kind: 'unavailable' }) })
      expect(textOf(purpose, await resume(purpose, failed, away))).not.toContain(FREE)
    }
  })

  it('a stop is told as one', async () => {
    const stopped = answerOf({ outcome: 'interrupted', content: null })
    expect(textOf('chat', await resume('chat', stopped))).toMatch(
      /^Models chat was stopped before it finished\./u,
    )
  })

  it.each([
    ['chat', 'its own state cannot be read', answerOf(), { checkpoint: encoder.encode('{') }],
    ['chat', 'its state is of another command', answerOf(), { checkpoint: stateOf('generate') }],
    ['generate', 'its state is of another command', answerOf(), { checkpoint: stateOf('chat') }],
    ['chat', 'the answer is of another call', answerOf({ call: 'x' }), {}],
    ['decide', 'the answers are no JSON', answerOf({ content: 'nonsense' }), {}],
    ['generate', 'the products cannot be read', answerOf({ content: '{}' }), {}],
  ] as const)(
    '%s: when %s, it was paid and is not to be sent again',
    async (purpose, _why, answer, over) => {
      const text = textOf(purpose, await resume(purpose, answer, undefined, over))
      expect(text).toContain(`Models ${purpose} ran to its end`)
      expect(text).toContain('The model finished and it is charged. Do not send it again')
    },
  )

  it('cuts a reply to what one result holds instead of losing it, and tells the media the model did not see', async () => {
    const omitted = [{}, {}]
    const source = sourceOf({
      dispatches: dispatches(record({ materialization: { receipt: { omitted } } })),
    })
    const answer = answerOf({ content: '日'.repeat(5000) })
    const read = await resume('chat', answer, source, { maximum: 2000 })
    if (!('ok' in read) || read.ok.kind !== 'completed') throw new Error('completed')
    const { text } = read.ok.value as { text: string }
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(2000)
    const value = JSON.parse(text.slice(text.indexOf('\n') + 1)) as Record<string, string>
    expect(value['reply']).toMatch(/^日{300,}$/u)
    expect(value['truncated']).toContain('was cut')
    expect(value['notSeen']).toContain('2 of the media did not fit and were left out')
  })

  it('says of the answers of a decide that do not fit one result that they were paid', async () => {
    const answer = answerOf({ content: JSON.stringify({ go: 'x'.repeat(500) }) })
    expect(textOf('decide', await resume('decide', answer, undefined, { maximum: 200 }))).toMatch(
      /its answers take \d+ bytes and one result holds 200\. The model finished/u,
    )
  })
})
