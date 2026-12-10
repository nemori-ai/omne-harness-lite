import { describe, expect, it } from 'vitest'
import { SPEAKING_LEVEL } from '../src/model/level.ts'
import {
  callPort,
  SPEECH_EVERY_CEILING_MS,
  SPEECH_EVERY_MS,
  type WatchedCall,
} from '../src/model/call-port.ts'

const LOUD = SPEAKING_LEVEL * 2
const QUIET = 0

function world(everyMs = SPEECH_EVERY_MS) {
  const ticks: (() => void)[] = []
  const beats: number[] = []
  let clock = 1000
  let call: { session: string; since: number | null } = { session: 's1', since: null }
  let levels = { local: QUIET, remote: QUIET }
  const watched = (): WatchedCall | undefined => ({
    session: call.session,
    inCallSince: () => call.since,
    levels: () => levels,
  })
  const lent = callPort({
    watched,
    now: () => clock,
    everyMs,
    every: (ms, tick) => {
      beats.push(ms)
      ticks.push(tick)
      return () => void ticks.splice(ticks.indexOf(tick), 1)
    },
  })
  return {
    lent,
    beats,
    reading: () => ticks.length,
    tick: (times = 1) => {
      for (let turn = 0; turn < times; turn += 1) {
        for (const each of Array.from(ticks)) each()
        clock += everyMs
      }
    },
    connects: (since = 1000, session = 's1') => void (call = { session, since }),
    hangsUp: () => void (call = { ...call, since: null }),
    says: (who: 'person' | 'agent' | 'nobody') =>
      void (levels =
        who === 'person'
          ? { local: LOUD, remote: QUIET }
          : who === 'agent'
            ? { local: QUIET, remote: LOUD }
            : { local: QUIET, remote: QUIET }),
  }
}

describe('what a plugin reads of this call', () => {
  it('says idle while this device is in no call, and reads out this page clock', () => {
    const t = world()
    const port = t.lent.hand()
    expect(port.read()).toEqual({ kind: 'idle' })
    const first = port.now()
    t.tick()
    expect([port.read(), port.now() - first]).toEqual([{ kind: 'idle' }, SPEECH_EVERY_MS])
  })

  it('once a call is on it says which session, when it came up, and no span yet', () => {
    const t = world()
    const port = t.lent.hand()
    t.connects(1500, 'session-7')
    t.tick()
    expect(port.read()).toEqual({ kind: 'in-call', session: 'session-7', since: 1500, spans: [] })
  })

  it('keeps a span of each side as it speaks, on this page clock, the newest first', () => {
    const t = world()
    const port = t.lent.hand()
    t.connects()
    t.says('person')
    t.tick(2)
    t.says('agent')
    t.tick(2)
    expect(port.read()).toEqual({
      kind: 'in-call',
      session: 's1',
      since: 1000,
      spans: [
        { side: 'agent', from: 1080, to: null },
        { side: 'person', from: 1000, to: null },
      ],
    })
  })

  it('goes back to idle when the call ends, and starts over on the next call', () => {
    const t = world()
    const port = t.lent.hand()
    t.connects(1000)
    t.says('person')
    t.tick(2)
    t.hangsUp()
    t.says('nobody')
    t.tick()
    expect(port.read()).toEqual({ kind: 'idle' })
    t.connects(5000, 's2')
    t.tick()
    expect(port.read()).toEqual({ kind: 'in-call', session: 's2', since: 5000, spans: [] })
  })

  it('a call of its own starts its spans over: what was said in the last one is not read into this one', () => {
    const t = world()
    const port = t.lent.hand()
    t.connects(1000)
    t.says('person')
    t.tick(2)
    t.connects(5000, 's2')
    t.tick()
    expect(port.read()).toEqual({
      kind: 'in-call',
      session: 's2',
      since: 5000,
      spans: [{ side: 'person', from: 1080, to: null }],
    })
  })

  it('reads from the moment it is handed out, listened to or not, and only once however many it is handed to', () => {
    const t = world()
    expect(t.reading()).toBe(0)
    const port = t.lent.hand()
    expect(t.lent.hand()).toBe(port)
    expect(t.reading()).toBe(1)
    t.connects()
    t.says('person')
    t.tick()
    expect(port.read()).toMatchObject({ kind: 'in-call', spans: [{ side: 'person' }] })
  })

  it('tells whoever listens when what it reads changes, and not on a sample that changes nothing', () => {
    const t = world()
    const port = t.lent.hand()
    const told: string[] = []
    const stop = port.subscribe(() => told.push(port.read().kind))
    t.tick()
    t.connects()
    t.tick()
    t.tick()
    t.says('person')
    t.tick()
    t.tick()
    t.hangsUp()
    t.tick()
    stop()
    t.connects()
    t.tick()
    expect(told).toEqual(['in-call', 'in-call', 'idle'])
  })

  it('when the module that lends it goes, it stops reading, says idle and tells whoever listened; nothing is read after', () => {
    const t = world()
    const port = t.lent.hand()
    let told = 0
    port.subscribe(() => (told += 1))
    t.connects()
    t.says('person')
    t.tick(2)
    const before = told
    t.lent.shut()
    expect([t.reading(), port.read(), told - before]).toEqual([0, { kind: 'idle' }, 1])
    port.subscribe(() => (told += 1))
    t.lent.hand()
    t.tick(2)
    expect([t.reading(), port.read(), told - before]).toEqual([0, { kind: 'idle' }, 1])
  })

  it('reads on the beat the assembly gives, and the default is under the ceiling', () => {
    const t = world(25)
    t.lent.hand()
    expect(t.beats).toEqual([25])
    expect(SPEECH_EVERY_MS).toBeLessThanOrEqual(SPEECH_EVERY_CEILING_MS)
    expect(SPEECH_EVERY_CEILING_MS).toBe(50)
  })

  it('an assembly that gives a beat slower than the ceiling, or none at all, is refused', () => {
    expect(() => world(SPEECH_EVERY_CEILING_MS)).not.toThrow()
    for (const bad of [SPEECH_EVERY_CEILING_MS + 1, 0, -5, Number.NaN])
      expect(() => world(bad)).toThrow(RangeError)
  })

  it('the port holds nothing that lets a page into the call: no transcript, no sound, no way to speak or hang up', () => {
    expect(Object.keys(world().lent.hand()).toSorted()).toEqual(['now', 'read', 'subscribe'])
  })
})
