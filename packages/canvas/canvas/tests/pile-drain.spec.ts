import { describe, expect, it } from 'vitest'
import { tenantOf } from '@omne-harness/canvas/testing'
import type { CanvasPileChanges, PileEvent, PileToldAnswer } from '@omne-harness/canvas-contract'
import { createPileDrain } from '@omne-harness/canvas'

const A = tenantOf('tenant-a')
const B = tenantOf('tenant-b')

const event = (revision: number): PileEvent => ({
  canvas: 'main',
  revision,
  pile: `p${revision}` as PileEvent['pile'],
  what: 'piled',
  name: null,
  by: { kind: 'human' },
  when: '2026-12-01T00:00:00.000Z' as PileEvent['when'],
})
const events = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => event(from + i))
const key = ({ canvas, revision, pile }: PileEvent) => ({ canvas, revision, pile })

type Read = { kind: 'read'; value: PileEvent[] } | { kind: 'unavailable' } | 'throw'
type Commit = { kind: 'committed'; value: null } | { kind: 'rolled-back' } | { kind: 'unknown' }

/** A store that answers its reads from a queue (then empty pages) and records every call. */
function store(reads: Read[], commit: Commit = { kind: 'committed', value: null }) {
  const calls: unknown[] = []
  const gates: Array<Promise<void>> = []
  return {
    calls,
    gates,
    store: {
      async pendingPileEvents(tenant: string, limit: number) {
        calls.push(['read', tenant, limit])
        const gate = gates.shift()
        if (gate !== undefined) await gate
        const next = reads.shift() ?? { kind: 'read', value: [] }
        if (next === 'throw') throw new Error('store down')
        return next
      },
      async settlePileEvents(tenant: string, command: { events: unknown }) {
        calls.push(['settle', tenant, command.events])
        return commit
      },
    },
  }
}

function outside(answers: Array<PileToldAnswer['kind'] | 'throw'> = []) {
  const heard: number[] = []
  const port: CanvasPileChanges = {
    async told(_tenant, e) {
      heard.push(e.revision)
      const answer = answers.shift() ?? 'taken'
      if (answer === 'throw') throw new Error('down')
      return answer === 'refused' ? { kind: answer, reason: 'no' } : { kind: answer }
    },
  }
  return { port, heard }
}

const run = async (s: ReturnType<typeof store>, o: ReturnType<typeof outside>) =>
  createPileDrain(s.store as never, o.port).drain(A)

describe('the pile drain', () => {
  it('does not tell or settle what could not be read', async () => {
    const s = store([{ kind: 'unavailable' }, { kind: 'read', value: events(2, 2) }])
    const o = outside()
    await run(s, o)
    expect({ heard: o.heard, calls: s.calls }).toEqual({ heard: [], calls: [['read', A, 100]] })
  })

  it.each([
    [
      ['taken', 'refused', 'taken'],
      [2, 4, 6],
    ],
    [['taken', 'unavailable', 'taken'], [2]],
    [['taken', 'unknown', 'taken'], [2]],
    [['taken', 'throw', 'taken'], [2]],
  ] as const)(
    'answers %j: told in order, settles %j, stops at the first owed',
    async (answers, settled) => {
      const all = [event(2), event(4), event(6)]
      const s = store([{ kind: 'read', value: all }])
      const o = outside([...answers])
      await run(s, o)
      const stopped = settled.length < 3
      expect(o.heard).toEqual(stopped ? [2, 4] : [2, 4, 6])
      expect(s.calls).toEqual([
        ['read', A, 100],
        ['settle', A, all.filter(e => settled.includes(e.revision as never)).map(key)],
      ])
    },
  )

  it('does not settle when nothing was told through, and does not read again', async () => {
    const s = store([
      { kind: 'read', value: events(1, 100) },
      { kind: 'read', value: events(101, 1) },
    ])
    const o = outside(['unavailable'])
    await run(s, o)
    expect({ heard: o.heard, calls: s.calls }).toEqual({ heard: [1], calls: [['read', A, 100]] })
  })

  it('reads no further page after a page that stopped at an owed event', async () => {
    const s = store([
      { kind: 'read', value: events(1, 100) },
      { kind: 'read', value: events(101, 1) },
    ])
    const answers = Array.from({ length: 99 }, () => 'taken' as const)
    const o = outside([...answers, 'unknown'])
    await run(s, o)
    expect(s.calls).toEqual([
      ['read', A, 100],
      ['settle', A, events(1, 99).map(key)],
    ])
  })

  it.each([[{ kind: 'rolled-back' }], [{ kind: 'unknown' }]] as const)(
    'reads no further page when the commit answered %j',
    async commit => {
      const s = store(
        [
          { kind: 'read', value: events(1, 100) },
          { kind: 'read', value: events(101, 1) },
        ],
        commit,
      )
      await run(s, outside())
      expect(s.calls).toEqual([
        ['read', A, 100],
        ['settle', A, events(1, 100).map(key)],
      ])
    },
  )

  it('reads the next page after a full page was settled, and stops at a short one', async () => {
    const s = store([
      { kind: 'read', value: events(1, 100) },
      { kind: 'read', value: events(101, 99) },
      { kind: 'read', value: events(200, 5) },
    ])
    const o = outside()
    await run(s, o)
    expect(s.calls.map(c => (c as unknown[])[0])).toEqual(['read', 'settle', 'read', 'settle'])
    expect(o.heard.length).toBe(199)
  })

  it('a short page settled is not followed by a read', async () => {
    const s = store([{ kind: 'read', value: events(1, 3) }])
    await run(s, outside())
    expect(s.calls).toEqual([
      ['read', A, 100],
      ['settle', A, events(1, 3).map(key)],
    ])
  })

  it('ends the pass without throwing when the store read throws', async () => {
    const s = store(['throw'])
    await expect(run(s, outside())).resolves.toBeUndefined()
    expect(s.calls).toEqual([['read', A, 100]])
  })
})

describe('one drain at a time per tenant', () => {
  const deferred = () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    return { gate, release }
  }
  const tick = () => new Promise(resolve => setTimeout(resolve, 0))

  it('a drain asked for during one is the same promise and runs once more after it', async () => {
    const s = store([
      { kind: 'read', value: [] },
      { kind: 'read', value: events(7, 1) },
    ])
    const hold = deferred()
    s.gates.push(hold.gate)
    const o = outside()
    const drain = createPileDrain(s.store as never, o.port)
    const first = drain.drain(A)
    const second = drain.drain(A)
    expect(second).toBe(first)
    await tick()
    expect(s.calls).toEqual([['read', A, 100]])
    hold.release()
    await first
    expect({ heard: o.heard, calls: s.calls }).toEqual({
      heard: [7],
      calls: [
        ['read', A, 100],
        ['read', A, 100],
        ['settle', A, [key(event(7))]],
      ],
    })
  })

  it('a drain asked for after one ended is a new pass', async () => {
    const s = store([])
    const drain = createPileDrain(s.store as never, outside().port)
    const first = drain.drain(A)
    await first
    const second = drain.drain(A)
    expect(second).not.toBe(first)
    await second
    expect(s.calls).toEqual([
      ['read', A, 100],
      ['read', A, 100],
    ])
  })

  it('tenants do not wait for one another', async () => {
    const s = store([])
    const hold = deferred()
    s.gates.push(hold.gate)
    const drain = createPileDrain(s.store as never, outside().port)
    const a = drain.drain(A)
    const b = drain.drain(B)
    expect(b).not.toBe(a)
    await b
    expect(s.calls).toEqual([
      ['read', A, 100],
      ['read', B, 100],
    ])
    hold.release()
    await a
    expect(s.calls).toEqual([
      ['read', A, 100],
      ['read', B, 100],
    ])
  })
})
