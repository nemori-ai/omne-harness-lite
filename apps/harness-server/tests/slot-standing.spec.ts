import { describe, expect, it } from 'vitest'
import { meetingOf } from '../src/route-request.ts'
import { SlotStandings, SlotsHeard, placementOf } from '../src/slot-standing.ts'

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
    expect(standings.beat()).toStrictEqual({})
    const back = standings.tells('worker-1', () => own)
    expect(standings.beat()).toEqual({ standing: { slot: 'worker-1', ...own } })
    back()
    expect(standings.beat()).toStrictEqual({})
  })

  it('says nothing while the runtime that tells has no host of instances yet', () => {
    const standings = new SlotStandings()
    standings.tells('worker-1', () => undefined)
    expect(standings.beat()).toStrictEqual({})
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
    ['a slot that is no text', { ...other, slot: 7 }],
    ['a queue that is no count', { ...other, queued: -1 }],
    ['a capacity of none', { ...other, capacity: 0 }],
    ['a resource it does not know', { ...other, resources: ['gpu'] }],
    ['an execution it does not know', { ...other, executions: ['remote'] }],
    ['no list of executions', { ...other, executions: 'pure' }],
    ['nothing', null],
  ])('drops a slot told with %s and keeps the rest', (_name, bad) => {
    const standings = new SlotStandings()
    standings.tells('worker-1', () => own)
    standings.heard([bad, other])
    expect(standings.others()).toEqual([other])
  })

  it('keeps a slot told with any of the resources and of the executions a tool may declare', () => {
    const every = {
      ...other,
      resources: ['mcp-endpoint', 'plugin-tool', 'workspace-mount'],
      executions: ['pure', 'pty', 'host-files'],
    }
    const standings = new SlotStandings()
    standings.heard([every])
    expect(standings.others()).toEqual([every])
  })

  it('knows of no other slot when what it hears is not a list, though it knew of some before', () => {
    const standings = new SlotStandings()
    standings.tells('worker-1', () => own)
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
    ['an answer that is nothing', null],
  ])('forgets a slot at %s', (_name, pong) => {
    const heard = new SlotsHeard()
    heard.said(2, { control: 'pong', standing: other })
    heard.said(2, pong)
    expect(heard.all()).toEqual([])
  })

  it('tells the slots in the order of their numbers, whichever answered first', () => {
    const heard = new SlotsHeard()
    heard.said(2, { control: 'pong', standing: other })
    heard.said(1, { control: 'pong', standing: { slot: 'worker-1', ...own } })
    expect(heard.all().map(each => each.slot)).toEqual(['worker-1', 'worker-2'])
  })

  it('forgets a slot whose worker fell', () => {
    const heard = new SlotsHeard()
    heard.said(1, { control: 'pong', standing: { slot: 'worker-1', ...own } })
    heard.said(2, { control: 'pong', standing: other })
    heard.gone(1)
    expect(heard.all()).toEqual([other])
  })
})

describe('where a worker would place a call, by what the daemon told it last', () => {
  const needs = { resources: [], execution: 'pure' } as const
  const full = { ...own, queued: 8 }
  const roomy = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }
  const told = (rule: unknown) => {
    const standings = new SlotStandings()
    standings.tells('worker-1', () => full)
    standings.heard([roomy], rule)
    return standings
  }

  it('places on its own slot, saying no slot, until the daemon says placing is on', () => {
    expect(told(undefined).place(needs)).toBeUndefined()
    expect(told({ enabled: false, queueBound: 0 }).place(needs)).toBeUndefined()
    expect(told({ enabled: true, queueBound: 4 }).placing()).toBe(true)
    expect(told(undefined).placing()).toBe(false)
  })

  it('names the roomier slot once placing is on, the tool said what it needs, and its own queue is over the bound', () => {
    expect(told({ enabled: true, queueBound: 4 }).place(needs)).toBe('worker-2')
    expect(told({ enabled: true, queueBound: 8 }).place(needs)).toBeUndefined()
    expect(told({ enabled: true, queueBound: 4 }).place(undefined)).toBeUndefined()
    expect(
      told({ enabled: true, queueBound: 4 }).place({ ...needs, execution: 'pty' }),
    ).toBeUndefined()
  })

  it('says a call may leave only with placing on, its own queue over the bound, and another slot heard of', () => {
    expect(told({ enabled: true, queueBound: 4 }).mayLeave()).toBe(true)
    expect(told({ enabled: true, queueBound: 8 }).mayLeave()).toBe(false)
    expect(told({ enabled: false, queueBound: 0 }).mayLeave()).toBe(false)
    const alone = new SlotStandings()
    alone.tells('worker-1', () => full)
    alone.heard([], { enabled: true, queueBound: 0 })
    expect(alone.mayLeave()).toBe(false)
    const untold = new SlotStandings()
    untold.heard([roomy], { enabled: true, queueBound: 0 })
    expect(untold.mayLeave()).toBe(false)
  })

  it('tells its slot as holding more calls than it does by what the assembly simulates for that slot, and no other', () => {
    const standings = new SlotStandings()
    standings.simulates('worker-1', 5)
    standings.tells('worker-1', () => own)
    expect(standings.own()?.queued).toBe(own.queued + 5)
    const other = new SlotStandings()
    other.simulates('worker-1', 5)
    other.tells('worker-2', () => own)
    expect(other.own()?.queued).toBe(own.queued)
  })

  it('keeps what the assembly itself declares a tool needs, by the name of the tool', () => {
    const standings = new SlotStandings()
    expect(standings.declared('Files')).toBeUndefined()
    standings.declares('Files', { resources: [], execution: 'host-files' })
    expect(standings.declared('Files')).toEqual({ resources: [], execution: 'host-files' })
    expect(standings.declared('Shell')).toBeUndefined()
  })

  it('places on its own slot while its runtime has not told how full it is', () => {
    const standings = new SlotStandings()
    standings.heard([roomy], { enabled: true, queueBound: 0 })
    expect(standings.place(needs)).toBeUndefined()
  })

  it.each([
    ['a rule that is no record', 'on'],
    ['a rule that is nothing', null],
    ['a bound that is no count', { enabled: true, queueBound: -1 }],
    ['a switch that is no yes or no', { enabled: 1, queueBound: 4 }],
  ])('takes %s as placing off', (_name, rule) => {
    expect(told(rule).placing()).toBe(false)
    expect(told(rule).place(needs)).toBeUndefined()
  })

  it('goes back to off when a later beat says no rule', () => {
    const standings = told({ enabled: true, queueBound: 4 })
    standings.heard([roomy], undefined)
    expect(standings.place(needs)).toBeUndefined()
  })
})

describe('the placing rule of a release', () => {
  it('is off when the release says nothing, and what the release says when it does', () => {
    expect(placementOf({})).toEqual({ enabled: false, queueBound: 0 })
    expect(placementOf(undefined)).toEqual({ enabled: false, queueBound: 0 })
    expect(placementOf({ callPlacement: { enabled: true, queueBound: 16 } })).toEqual({
      enabled: true,
      queueBound: 16,
    })
    expect(placementOf({ callPlacement: { enabled: 'yes', queueBound: 16 } })).toEqual({
      enabled: false,
      queueBound: 0,
    })
  })
})

describe('where a worker finds the clients of a tenant', () => {
  const heard = (slots: readonly string[]) =>
    slots.map(slot => ({ slot, queued: 0, capacity: 1, resources: [], executions: [] }))

  it('lists the workers the daemon told of in the order of their slots', () => {
    const standings = new SlotStandings()
    standings.heard(heard(['worker-10', 'worker-2', 'worker-1']))
    expect(standings.running()).toEqual(['worker-1', 'worker-2', 'worker-10'])
  })

  it('names the worker of the slot the front door sends the tenant to', () => {
    const standings = new SlotStandings()
    standings.heard(heard(['worker-3', 'worker-1', 'worker-4']))
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const tenant = JSON.stringify({
        organization: `org_${String(n)}`,
        account: `acc_${String(n)}`,
      })
      const door = meetingOf(tenant, [1, 3, 4])
      expect(meetingOf(tenant, standings.running()), tenant).toBe(`worker-${String(door)}`)
    }
  })
})
