import { describe, expect, it } from 'vitest'
import { createIndependentToolScope } from '@omne-harness/tool'
import {
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolInvocationRef,
  type ProgramCallAnswer,
  type ProgramCallFailureKind,
  type ProgramTools,
} from '@omne-harness/tool-contract'
import { attachProgramTools } from '@omne-harness/tool-contract/provider'
import {
  callOutcomeOf,
  drbCallingOf,
  resultTextOf,
  settledOutcomeOf,
  type ChildReads,
} from '../../../src/rows/tool-bindings/drb-calling.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const ACCESS = { principal: 'the-caller', tenant: TENANT }
const ok = <T>(read: { ok: T } | { failure: unknown }): T => {
  if (!('ok' in read)) throw new Error(JSON.stringify(read.failure))
  return read.ok
}
const CALL = ok(decodeToolCallId('tcall_drb_test'))
const ADMISSION = ok(decodeToolOperationId('top_drb_test'))
const REF = ok(encodeToolInvocationRef({ tenant: TENANT, call: CALL, admission: ADMISSION }))
const SECOND = ok(decodeToolCallId('tcall_drb_second'))
const SECOND_REF = ok(
  encodeToolInvocationRef({ tenant: TENANT, call: SECOND, admission: ADMISSION }),
)
const failure = (
  kind: ProgramCallFailureKind,
  effect: 'none' | 'occurred' | 'unknown',
): ProgramCallAnswer => ({
  kind: 'failure',
  failure: { kind, effect, message: `${kind} ${effect}` },
})

describe('what one answer of a program call is to DRB', () => {
  it('a value is a call made, with its value as the result; without the child it is not known', () => {
    const value = { kind: 'value', value: { kind: 'string', value: 'x' }, external: false } as never
    expect(callOutcomeOf(value, REF)).toEqual({
      kind: 'called',
      call: REF,
      result: 'x',
      value: 'x',
    })
    expect(callOutcomeOf(value, null)).toEqual({ kind: 'unknown', call: null })
  })

  it.each([
    ['denied', 'none', { kind: 'refused', reason: 'denied none' }],
    ['unsupported', 'none', { kind: 'refused', reason: 'unsupported none' }],
    ['invalid', 'none', { kind: 'refused', reason: 'invalid none' }],
    ['unavailable', 'none', { kind: 'unavailable', reason: 'unavailable none' }],
    ['limit', 'none', { kind: 'unavailable', reason: 'limit none' }],
    ['failed', 'occurred', { kind: 'called', call: REF, result: { failed: 'failed occurred' } }],
    ['failed', 'none', { kind: 'called', call: REF, result: { failed: 'failed none' } }],
    ['failed', 'unknown', { kind: 'unknown', call: REF }],
    ['denied', 'occurred', { kind: 'unknown', call: REF }],
    ['unavailable', 'unknown', { kind: 'unknown', call: REF }],
    ['interrupted', 'none', { kind: 'unknown', call: REF }],
    ['no-response', 'unknown', { kind: 'unknown', call: REF }],
    ['unknown', 'unknown', { kind: 'unknown', call: REF }],
  ] as const)('%s with effect %s', (kind, effect, expected) => {
    expect(callOutcomeOf(failure(kind, effect), REF)).toEqual(expected)
  })

  it('a target that takes no program call is refused with how to reach it: by calling the tool itself', () => {
    const target = { tool: 'Canvas', command: 'look' }
    expect(callOutcomeOf(failure('unsupported', 'none'), null, target)).toEqual({
      kind: 'refused',
      reason: 'unsupported none',
      next: 'DRB reaches a member by a program call, which this target does not take: call Canvas look yourself with the same input',
    })
    expect(callOutcomeOf(failure('denied', 'none'), null, target)).toEqual({
      kind: 'refused',
      reason: 'denied none',
    })
  })
})

function scope() {
  const answer = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}

function withTools(given: ProgramCallAnswer = { kind: 'value', value: null, external: false }) {
  const asked: unknown[] = []
  let settled = 0
  const table = {
    phase: 'open',
    positions: [
      { ordinal: 0, child: CALL, admission: ADMISSION, state: 'registered' },
      { ordinal: 1, child: SECOND, admission: ADMISSION, state: 'registered' },
    ],
  }
  const tools = {
    async call(input: unknown) {
      asked.push(input)
      return given
    },
    table: async () => ({ ok: table }),
    async settle() {
      settled += 1
      return { ok: table }
    },
  } as unknown as ProgramTools
  const bound = attachProgramTools(scope(), { value: tools, close: async () => undefined })
  return { bound, asked, settled: () => settled }
}

describe('the calling of one DRB do', () => {
  it('calls <tool>.<command> at the first position and names the child call by its reference', async () => {
    const w = withTools()
    const { calling, settle } = drbCallingOf(w.bound, ACCESS, () => undefined)
    const answer = await calling!({ tool: 'Files', command: 'write' }, { path: '/d/a' })
    expect(answer).toEqual({ kind: 'called', call: REF, result: null })
    expect(w.asked).toEqual([
      {
        ordinal: 0,
        entry: 'Files.write',
        arguments: {
          kind: 'object',
          entries: [{ key: 'path', value: { kind: 'string', value: '/d/a' } }],
        },
      },
    ])
    await settle()
    expect(w.settled()).toBe(1)
  })

  it('settles nothing when no call was made, and has no calling without program calls', async () => {
    const w = withTools()
    await drbCallingOf(w.bound, ACCESS, () => undefined).settle()
    expect(w.settled()).toBe(0)
    expect(drbCallingOf(scope(), ACCESS, () => undefined).calling).toBeUndefined()
  })
})

const settled = (terminal: object, effect = 'unknown') =>
  ({
    ok: {
      kind: 'found',
      state: { phase: 'settled', result: 'v1', terminal, effect: { kind: effect } },
    },
  }) as never
const said = (text: string, next: string | null = null) =>
  ({ ok: { value: { content: [{ kind: 'text', text }], data: { kind: 'none' } }, next } }) as never
const NO_VALUE = failure('failed', 'unknown')

describe('a DRB do whose operation first needs another', () => {
  it('makes its second call at the next position, and names each child by its own reference', async () => {
    const w = withTools()
    const { calling } = drbCallingOf(w.bound, ACCESS, () => undefined)
    const first = await calling!({ tool: 'Files', command: 'read' }, {})
    const second = await calling!({ tool: 'Files', command: 'write' }, {})
    expect([first, second]).toEqual([
      { kind: 'called', call: REF, result: null },
      { kind: 'called', call: SECOND_REF, result: null },
    ])
    expect(w.asked.map(each => (each as { ordinal: number; entry: string }).ordinal)).toEqual([
      0, 1,
    ])
  })
})

describe('what the call itself ended with, when the program could not tell', () => {
  it('reads the child as the caller and answers called with what the target said', async () => {
    const w = withTools(NO_VALUE)
    const asked: unknown[] = []
    const reads = {
      async lookup(input: unknown) {
        asked.push(['lookup', input])
        return settled({ kind: 'completed' })
      },
      async readResult(input: unknown) {
        asked.push(['readResult', input])
        return said('rejected reason=conflict')
      },
    } as unknown as ChildReads
    const { calling } = drbCallingOf(w.bound, ACCESS, () => reads)
    expect(await calling!({ tool: 'Files', command: 'write' }, {})).toEqual({
      kind: 'called',
      call: REF,
      result: { text: 'rejected reason=conflict' },
    })
    const at = { principal: 'the-caller', tenant: TENANT, reference: REF }
    expect(asked).toEqual([
      ['lookup', at],
      ['readResult', { ...at, result: 'v1', after: null }],
    ])
  })

  it('says the call completed when its text cannot be read, and stays unknown while it is not known how it ended', async () => {
    expect(settledOutcomeOf(REF, settled({ kind: 'completed' }, 'not-occurred'), null)).toEqual({
      kind: 'called',
      call: REF,
      result: {
        completed: true,
        effect: 'not-occurred',
        text: 'the text of the result cannot be read',
      },
    })
    const unreadable = {
      failure: { kind: 'not-found', target: 'result', reason: 'released' },
    } as never
    expect(
      settledOutcomeOf(
        REF,
        settled({ kind: 'completed' }),
        await resultTextOf(async () => unreadable),
      ),
    ).toMatchObject({
      result: { completed: true, effect: 'unknown' },
    })
    const running = { ok: { kind: 'found', state: { phase: 'running' } } } as never
    expect(settledOutcomeOf(REF, running, null)).toBeNull()
    const interrupted = settled({ kind: 'interrupted', cause: { kind: 'control' } })
    expect(settledOutcomeOf(REF, interrupted, null)).toBeNull()
    expect(settledOutcomeOf(REF, { failure: { kind: 'denied' } } as never, null)).toBeNull()
  })

  it('reads a result of several pages to its end, and marks one whose later page cannot be read', async () => {
    const pages = new Map<string | null, unknown>([
      [null, said('one', 'p2')],
      ['p2', said('two', 'p3')],
      ['p3', said('three')],
    ])
    const asked: (string | null)[] = []
    const read = async (after: string | null) => {
      asked.push(after)
      return pages.get(after) as never
    }
    const whole = await resultTextOf(read)
    expect([whole, asked]).toEqual([
      { texts: ['one', 'two', 'three'], whole: true },
      [null, 'p2', 'p3'],
    ])
    expect(settledOutcomeOf(REF, settled({ kind: 'completed' }), whole)).toEqual({
      kind: 'called',
      call: REF,
      result: { text: 'one\ntwo\nthree' },
    })
    pages.set('p2', { failure: { kind: 'unavailable' } })
    const cut = await resultTextOf(read)
    expect(cut).toEqual({ texts: ['one'], whole: false })
    expect(settledOutcomeOf(REF, settled({ kind: 'completed' }), cut)).toEqual({
      kind: 'called',
      call: REF,
      result: { text: 'one', truncated: true },
    })
    const json = (value: unknown) => ({ kind: 'json', contract: {}, schema: {}, value })
    const withData = (page: any, value: unknown) => ({
      ok: { ...page.ok, value: { ...page.ok.value, data: json(value) } },
    })
    pages.set(null, withData(said('one', 'p2'), { kind: 'object', entries: [] }))
    pages.set('p2', withData(said('two'), { kind: 'string', value: 'later' }))
    const given = await resultTextOf(read)
    expect(given).toEqual({ texts: ['one', 'two'], whole: true, data: {} })
    expect(settledOutcomeOf(REF, settled({ kind: 'completed' }), given)).toEqual({
      kind: 'called',
      call: REF,
      result: { text: 'one\ntwo' },
      value: {},
    })
    pages.set(null, { failure: { kind: 'unavailable' } })
    expect(await resultTextOf(read)).toBeNull()
    expect(
      await resultTextOf(async () => {
        throw new Error('away')
      }),
    ).toBeNull()
  })

  it('stays unknown when the child cannot be read', async () => {
    const reads = {
      lookup: async () => {
        throw new Error('away')
      },
    } as unknown as ChildReads
    const { calling } = drbCallingOf(withTools(NO_VALUE).bound, ACCESS, () => reads)
    expect(await calling!({ tool: 'Files', command: 'write' }, {})).toEqual({
      kind: 'unknown',
      call: REF,
    })
  })
})
