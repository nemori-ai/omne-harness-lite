import type { ToolState } from '@omne-harness/tool-contract'
import type { ToolTask } from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import { needsNoExecution } from '../src/ledger-ending.ts'

const settled = {
  phase: 'settled',
  execution: { kind: 'none' },
  terminal: {},
} as unknown as ToolState
const withdrawnButRunning = { ...settled, execution: { kind: 'live' } } as unknown as ToolState
const task = (kind: ToolTask['kind'], state: ToolTask['state'] = 'pending') =>
  ({ kind, state, operation: `${kind}-1`, diagnostic: null }) as unknown as ToolTask

const LEDGER_ALONE = ['deliver', 'placeholder', 'account', 'clock'] as const
const NEEDS_THE_EXECUTION = [
  'prepare',
  'release',
  'start',
  'answer',
  'stop',
  'suspend',
  'wait-registration',
  'queue',
  'settle',
  'facts',
  'file-changes',
  'resource-wait',
  'fact-ack',
] as const satisfies readonly Exclude<ToolTask['kind'], (typeof LEDGER_ALONE)[number]>[]

describe('when no process needs to hold a call any more', () => {
  it('a settled call that owes nothing, or only what the ledger alone can pay', () => {
    expect(needsNoExecution(settled, [])).toBe(true)
    expect(
      needsNoExecution(
        settled,
        LEDGER_ALONE.map(kind => task(kind)),
      ),
    ).toBe(true)
  })

  it.each(NEEDS_THE_EXECUTION)('not while it owes %s, whatever else it owes', kind => {
    expect(needsNoExecution(settled, [task(kind)])).toBe(false)
    expect(needsNoExecution(settled, [task('deliver'), task(kind)])).toBe(false)
  })

  it('facts whose source is gone are not waited for; any other task that is blocked still is', () => {
    expect(needsNoExecution(settled, [task('facts', 'blocked')])).toBe(true)
    expect(needsNoExecution(settled, [task('release', 'blocked')])).toBe(false)
  })

  it('not while the call goes on, nor while its execution outlives a withdrawal', () => {
    expect(needsNoExecution({ phase: 'running' } as unknown as ToolState, [])).toBe(false)
    expect(needsNoExecution(withdrawnButRunning, [])).toBe(false)
  })
})
