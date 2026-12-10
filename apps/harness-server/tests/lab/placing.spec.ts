import { describe, expect, it } from 'vitest'
import { applyLabPlacing, labPlacingOf } from '../../src/lab/placing.ts'
import { SlotStandings } from '../../src/slot-standing.ts'

describe('what the lab is told of placing, on its command line', () => {
  it('reads each tool with what it is taken to declare, and each worker with how many more calls it tells of', () => {
    expect(labPlacingOf(['Files=host-files', 'Shell=pty'], ['worker-1=5', 'worker-2=0'])).toEqual({
      placeable: { Files: 'host-files', Shell: 'pty' },
      queued: { 'worker-1': 5, 'worker-2': 0 },
    })
    expect(labPlacingOf(undefined, undefined)).toEqual({ placeable: {}, queued: {} })
  })

  it.each([
    ['a tool with no execution', ['Files'], undefined],
    ['an execution no tool may declare', ['Files=remote'], undefined],
    ['no tool', ['=pure'], undefined],
    ['a worker with no count', undefined, ['worker-1']],
    ['a count that is no whole number', undefined, ['worker-1=1.5']],
    ['a count below none', undefined, ['worker-1=-1']],
    ['a count that is no number', undefined, ['worker-1=many']],
    ['no worker', undefined, ['=3']],
  ])('refuses %s, naming the option', (_name, declared, simulated) => {
    const option = declared === undefined ? '--simulate-queued' : '--declare-placement'
    expect(() => labPlacingOf(declared, simulated)).toThrow(option)
  })
})

describe('what a worker of the lab does with it', () => {
  const own = { queued: 1, capacity: 64, resources: [], executions: ['pure'] } as const

  it('takes each tool to declare its execution with no resource, and tells of the more calls under the name of its slot', () => {
    const standings = new SlotStandings()
    applyLabPlacing(standings, { placeable: { Files: 'host-files' }, queued: { 'worker-1': 5 } })
    standings.tells('worker-1', () => own)
    expect(standings.declared('Files')).toEqual({ resources: [], execution: 'host-files' })
    expect(standings.own()?.queued).toBe(6)
  })

  it('does nothing where the daemon passed nothing on', () => {
    const standings = new SlotStandings()
    applyLabPlacing(standings, undefined)
    standings.tells('worker-1', () => own)
    expect([standings.declared('Files'), standings.own()?.queued]).toEqual([undefined, 1])
  })
})
