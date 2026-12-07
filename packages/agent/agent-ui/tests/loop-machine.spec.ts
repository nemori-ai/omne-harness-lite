import { describe, expect, it } from 'vitest'
import type { SessionLoopBody, SessionLoopFrame } from '@omne-harness/agent-protocol'
import { stepLoop, UNREAD, type LoopView } from '../src/model/loop-machine.ts'

const graph = { kind: 'object', entries: [] } as never
const loop = {
  pin: { kind: 'named', name: 'default', version: '3' },
  attendance: 'attended',
  graph,
} as never
const standing = (node: string) =>
  ({ regions: [{ path: [], node, walked: [] }], detached: [], exits: [] }) as never
const driven = (execution: string, revision: string, node = 'model'): SessionLoopBody =>
  ({ kind: 'driven', execution, loop, revision, standing: standing(node) }) as SessionLoopBody
const undriven = (execution: string): SessionLoopBody =>
  ({ kind: 'undriven', execution, loop }) as SessionLoopBody
const idle: SessionLoopBody = {
  kind: 'idle',
  next: { pin: { kind: 'named', name: 'default', version: '3' }, graph },
} as SessionLoopBody
const frame = (execution: string, revision: string, node = 'act'): SessionLoopFrame =>
  ({ kind: 'standing', execution, revision, standing: standing(node) }) as SessionLoopFrame
const open = (shown: SessionLoopBody | null): LoopView => ({ shown, link: 'open', problem: null })

describe('the view of one session loop, every cell of the table', () => {
  it('reads: what it read stands, and an error it had is gone', () => {
    const [view, effect] = stepLoop(
      { ...open(null), problem: 'unreadable' },
      { kind: 'read', answer: { outcome: 'succeeded', body: idle } },
    )
    expect([view, effect]).toEqual([open(idle), null])
  })

  it('reads an older revision of the same execution than it holds: it keeps what it holds', () => {
    const held = open(driven('e1', '9'))
    expect(
      stepLoop(held, { kind: 'read', answer: { outcome: 'succeeded', body: driven('e1', '7') } }),
    ).toEqual([held, null])
    expect(
      stepLoop(held, { kind: 'read', answer: { outcome: 'succeeded', body: driven('e2', '1') } })[0]
        .shown,
    ).toEqual(driven('e2', '1'))
  })

  it.each(['not-found', 'denied'] as const)('reads %s: nothing is shown, and why', outcome => {
    expect(stepLoop(open(driven('e1', '3')), { kind: 'read', answer: { outcome } })).toEqual([
      { shown: null, link: 'open', problem: outcome },
      null,
    ])
  })

  it.each(['unavailable', 'uncertain', 'basis-unavailable'])(
    'reads %s: what it held stays, marked unreadable',
    outcome => {
      expect(stepLoop(open(idle), { kind: 'read', answer: { outcome } })).toEqual([
        { ...open(idle), problem: 'unreadable' },
        null,
      ])
    },
  )

  it('takes a frame of the same execution only when its revision is later: equal and earlier are dropped', () => {
    const held = open(driven('e1', '10'))
    expect(stepLoop(held, { kind: 'frame', frame: frame('e1', '11') })).toEqual([
      open({ ...(driven('e1', '11', 'act') as object) } as SessionLoopBody),
      null,
    ])
    expect(stepLoop(held, { kind: 'frame', frame: frame('e1', '10') })).toEqual([held, null])
    expect(stepLoop(held, { kind: 'frame', frame: frame('e1', '9') })).toEqual([held, null])
    expect(
      stepLoop(open(driven('e1', '99999999999999999999')), {
        kind: 'frame',
        frame: frame('e1', '100000000000000000000'),
      })[0].shown,
    ).toMatchObject({ revision: '100000000000000000000' })
  })

  it('takes the first frame of an execution nobody was seen driving, on the graph it read', () => {
    expect(stepLoop(open(undriven('e1')), { kind: 'frame', frame: frame('e1', '4') })).toEqual([
      open(driven('e1', '4', 'act')),
      null,
    ])
  })

  it('reads again on a frame of another execution, or with nothing read, and when the basis changed', () => {
    for (const held of [open(null), open(idle), open(driven('e1', '3'))])
      expect(stepLoop(held, { kind: 'frame', frame: frame('e2', '1') })).toEqual([held, 'read'])
    expect(stepLoop(open(idle), { kind: 'frame', frame: { kind: 'changed' } })).toEqual([
      open(idle),
      'read',
    ])
  })

  it('hears again once the frames are open, keeping what it showed', () => {
    expect(stepLoop({ ...open(idle), link: 'lost' }, { kind: 'opened' })).toEqual([
      open(idle),
      null,
    ])
    expect(stepLoop(UNREAD, { kind: 'opened' })).toEqual([{ ...UNREAD, link: 'open' }, null])
  })

  it('loses the frames when they end and opens them again after a while; what it showed stays, as from before', () => {
    expect(stepLoop(open(driven('e1', '3')), { kind: 'ended', refused: false })).toEqual([
      { shown: driven('e1', '3'), link: 'lost', problem: null },
      'reopen',
    ])
  })

  it('stops for good when the frames are refused: nothing shown, no right to see it', () => {
    expect(stepLoop(open(driven('e1', '3')), { kind: 'ended', refused: true })).toEqual([
      { shown: null, link: 'lost', problem: 'denied' },
      null,
    ])
  })
})
