import { describe, expect, it } from 'vitest'
import { SlotStandings, SlotsHeard } from '../src/slot-standing.ts'

const own = { queued: 3, capacity: 64, resources: [], executions: ['pure', 'pty'] } as const
const other = {
  slot: 'worker-2',
  queued: 0,
  capacity: 64,
  resources: ['mcp-endpoint'],
  executions: ['pure'],
} as const

describe('how full a worker says its slot is, at each beat', () => {
  it('says nothing until its runtime tells, then that under the name of its slot, and nothing again once taken back', () => {
    const standings = new SlotStandings()
    expect(standings.beat()).toEqual({})
    const back = standings.tells('worker-1', () => own)
    expect(standings.beat()).toEqual({ standing: { slot: 'worker-1', ...own } })
    back()
    expect(standings.beat()).toEqual({})
  })

  it('says nothing while the runtime that tells has no host of instances yet', () => {
    const standings = new SlotStandings()
    standings.tells('worker-1', () => undefined)
    expect(standings.beat()).toEqual({})
    expect(standings.own()).toBeUndefined()
  })

  it('leaves the telling of a later runtime in place when an earlier one is taken back', () => {
    const standings = new SlotStandings()
    const first = standings.tells('worker-1', () => own)
    standings.tells('worker-1', () => ({ ...own, queued: 9 }))
    first()
    expect(standings.own()?.queued).toBe(9)
  })
})

describe('what a worker hears of the other slots', () => {
  it('keeps each slot told in full and leaves out its own', () => {
    const standings = new SlotStandings()
    standings.tells('worker-1', () => own)
    standings.heard([{ slot: 'worker-1', ...own }, other])
    expect(standings.others()).toEqual([other])
  })

  it.each([
    ['no slot', { ...other, slot: '' }],
    ['a queue that is no count', { ...other, queued: -1 }],
    ['a capacity of none', { ...other, capacity: 0 }],
    ['a resource it does not know', { ...other, resources: ['gpu'] }],
    ['an execution it does not know', { ...other, executions: ['remote'] }],
    ['no list of executions', { ...other, executions: 'pure' }],
    ['nothing', null],
  ])('drops a slot told with %s and keeps the rest', (_name, bad) => {
    const standings = new SlotStandings()
    standings.heard([bad, other])
    expect(standings.others()).toEqual([other])
  })

  it('knows of no other slot when what it hears is not a list, though it knew of some before', () => {
    const standings = new SlotStandings()
    standings.heard([other])
    standings.heard({ slots: [other] })
    expect(standings.others()).toEqual([])
  })
})

describe('what the daemon heard of each slot', () => {
  it('holds the last standing each worker answered a beat with, by the number of its slot', () => {
    const heard = new SlotsHeard()
    heard.said(1, { control: 'pong', standing: { slot: 'worker-1', ...own } })
    heard.said(2, { control: 'pong', standing: other })
    heard.said(1, { control: 'pong', standing: { slot: 'worker-1', ...own, queued: 5 } })
    expect(heard.all()).toEqual([{ slot: 'worker-1', ...own, queued: 5 }, other])
  })

  it.each([
    ['an answer that says no standing', { control: 'pong' }],
    ['an answer whose standing is malformed', { control: 'pong', standing: { slot: 'worker-2' } }],
    ['an answer that is no record', 'pong'],
  ])('forgets a slot at %s', (_name, pong) => {
    const heard = new SlotsHeard()
    heard.said(2, { control: 'pong', standing: other })
    heard.said(2, pong)
    expect(heard.all()).toEqual([])
  })

  it('forgets a slot whose worker fell', () => {
    const heard = new SlotsHeard()
    heard.said(1, { control: 'pong', standing: { slot: 'worker-1', ...own } })
    heard.said(2, { control: 'pong', standing: other })
    heard.gone(1)
    expect(heard.all()).toEqual([other])
  })
})
