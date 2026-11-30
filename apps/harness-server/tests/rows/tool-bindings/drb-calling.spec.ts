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
import { callOutcomeOf, drbCallingOf } from '../../../src/rows/tool-bindings/drb-calling.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const ok = <T>(read: { ok: T } | { failure: unknown }): T => {
  if (!('ok' in read)) throw new Error(JSON.stringify(read.failure))
  return read.ok
}
const CALL = ok(decodeToolCallId('tcall_drb_test'))
const ADMISSION = ok(decodeToolOperationId('top_drb_test'))
const REF = ok(encodeToolInvocationRef({ tenant: TENANT, call: CALL, admission: ADMISSION }))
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
    expect(callOutcomeOf(value, REF)).toEqual({ kind: 'called', call: REF, result: 'x' })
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

function withTools() {
  const asked: unknown[] = []
  let settled = 0
  const table = {
    phase: 'open',
    positions: [{ ordinal: 0, child: CALL, admission: ADMISSION, state: 'registered' }],
  }
  const tools = {
    async call(input: unknown) {
      asked.push(input)
      return { kind: 'value', value: null, external: false }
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
    const { calling, settle } = drbCallingOf(w.bound, TENANT)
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
    await drbCallingOf(w.bound, TENANT).settle()
    expect(w.settled()).toBe(0)
    expect(drbCallingOf(scope(), TENANT).calling).toBeUndefined()
  })
})
