import { expect, it } from 'vitest'
import {
  callContextOf,
  segmentContextOf,
  type ToolExecutionContext,
} from '@omne-harness/tool-contract/provider'

function callContext(): ToolExecutionContext & { emitted: unknown[] } {
  const emitted: unknown[] = []
  return {
    emitted,
    mode: 'foreground',
    signal: new AbortController().signal,
    body: undefined as never,
    emit: (update: unknown) => void emitted.push(update),
    wait: async () => ({ kind: 'no-answer' }),
  } as unknown as ToolExecutionContext & { emitted: unknown[] }
}

it('gives a segment its call to read what was attached to the call, and nothing to wait with', () => {
  const call = callContext()
  const segment = segmentContextOf(call)
  expect(callContextOf(segment)).toBe(call)
  expect(segment.signal).toBe(call.signal)
  expect('wait' in segment).toBe(false)
  segment.emit({ kind: 'progress' } as never)
  expect(call.emitted).toEqual([{ kind: 'progress' }])
  const other = callContext()
  expect(callContextOf(other)).toBe(other)
})
