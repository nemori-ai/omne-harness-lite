import { describe, expect, it } from 'vitest'
import { createMemoryStore, tenantOf } from '@omne-harness/canvas/testing'
import type { CanvasPileChanges, PileEvent, PileToldAnswer } from '@omne-harness/canvas-contract'
import { createPileDrain, pileHappenings } from '@omne-harness/canvas'
import { kind, media, world } from './fixture.ts'

const TENANT = tenantOf('tenant-1')
const WHEN = '2026-11-24T06:00:00.000Z'
const BY = { kind: 'human' } as const

async function drawn() {
  const w = world()
  w.kinds.declare(kind('media.object'))
  const ids: string[] = []
  for (const ref of ['a', 'b', 'c', 'd']) {
    const placed = await w.canvas.place(w.ctx, { canvas: 'main', reference: media(ref) })
    if (placed.kind !== 'done') throw new Error(placed.kind)
    ids.push(placed.value.item.id)
  }
  return { ...w, ids }
}

const event = (revision: number, what: PileEvent['what'], name: string | null = null) => ({
  canvas: 'main',
  revision,
  pile: 'p1',
  what,
  name,
  by: BY,
  when: WHEN,
})

describe('what one write did to a pile', () => {
  it('keeps one event per pile a write changed, the first happening that holds, in the same commit', async () => {
    const w = await drawn()
    const [a, b, c, d] = w.ids
    const ctx = w.ctx
    await w.canvas.pile(ctx, { canvas: 'main', pile: 'p1', items: [a, b] })
    await w.canvas.pile(ctx, { canvas: 'main', pile: 'p1', items: [c] })
    await w.canvas.arrange(ctx, { canvas: 'main', items: [{ item: a, pile: null }] })
    await w.canvas.arrange(ctx, { canvas: 'main', items: [], piles: [{ pile: 'p1', name: 'N' }] })
    await w.canvas.arrange(ctx, {
      canvas: 'main',
      items: [],
      piles: [{ pile: 'p1', at: { x: 800, y: 800 } }],
    })
    expect(await w.canvas.lock(ctx, { canvas: 'main', items: [a], locked: true })).toEqual({
      kind: 'done',
      value: { revision: 10 },
    })
    await w.canvas.arrange(ctx, {
      canvas: 'main',
      items: [
        { item: d, pile: 'p1' },
        { item: c, pile: null },
      ],
      piles: [{ pile: 'p1', name: 'M' }],
    })
    const sized = { item: d, size: { width: 200, height: 100 } }
    expect(await w.canvas.arrange(ctx, { canvas: 'main', items: [sized] })).toEqual({
      kind: 'done',
      value: { revision: 12 },
    })
    await w.canvas.scatter(ctx, { canvas: 'main', pile: 'p1' })
    expect(w.store.facts(TENANT).pileEvents(100)).toEqual([
      event(5, 'piled'),
      event(6, 'entered'),
      event(7, 'left'),
      event(8, 'renamed', 'N'),
      event(9, 'moved', 'N'),
      event(11, 'entered', 'M'),
      event(13, 'scattered', 'M'),
    ])
  })

  it('tells a pile emptied by its last item taken as scattered', async () => {
    const w = await drawn()
    const [a] = w.ids
    await w.canvas.pile(w.ctx, { canvas: 'main', pile: 'p1', items: [a] })
    await w.canvas.take(w.ctx, { canvas: 'main', items: [a] })
    expect(w.store.facts(TENANT).pileEvents(100)).toEqual([
      event(5, 'piled'),
      event(6, 'scattered'),
    ])
  })
})

const told = (answers: PileToldAnswer['kind'][]) => {
  const heard: number[] = []
  const port: CanvasPileChanges = {
    async told(_tenant, event) {
      heard.push(event.revision)
      const kind = answers.shift() ?? 'taken'
      return kind === 'refused' ? { kind, reason: 'no' } : { kind }
    },
  }
  return { port, heard }
}

async function kept(store: ReturnType<typeof createMemoryStore>) {
  const w = world({ store })
  w.kinds.declare(kind('media.object'))
  for (const ref of ['a', 'b', 'c']) {
    const placed = await w.canvas.place(w.ctx, { canvas: 'main', reference: media(ref) })
    if (placed.kind !== 'done') throw new Error(placed.kind)
    await w.canvas.pile(w.ctx, { canvas: 'main', pile: `p${ref}`, items: [placed.value.item.id] })
  }
  return store
    .facts(TENANT)
    .pileEvents(100)
    .map(event => event.revision)
}

describe('telling the kept events outside', () => {
  it.each([
    [['taken', 'taken', 'taken'], [2, 4, 6], []],
    [['refused', 'taken', 'refused'], [2, 4, 6], []],
    [
      ['taken', 'unavailable'],
      [2, 4],
      [4, 6],
    ],
    [['unknown'], [2], [2, 4, 6]],
  ] as const)('answers %j: told %j, still kept %j', async (answers, heard, left) => {
    const store = createMemoryStore()
    expect(await kept(store)).toEqual([2, 4, 6])
    const outside = told([...answers])
    await createPileDrain(store, outside.port).drain(TENANT)
    expect(outside.heard).toEqual(heard)
    expect(
      store
        .facts(TENANT)
        .pileEvents(100)
        .map(event => event.revision),
    ).toEqual(left)
  })

  it('a port that throws keeps the event as not known told', async () => {
    const store = createMemoryStore()
    await kept(store)
    const port = { told: () => Promise.reject(new Error('down')) }
    await createPileDrain(store, port).drain(TENANT)
    expect(
      store
        .facts(TENANT)
        .pileEvents(100)
        .map(event => event.revision),
    ).toEqual([2, 4, 6])
  })

  it('drains after each write; the answer of the write is the same when the port fails', async () => {
    const store = createMemoryStore()
    const w = world({ store, pileChanges: { told: () => Promise.reject(new Error('down')) } })
    w.kinds.declare(kind('media.object'))
    const placed = await w.canvas.place(w.ctx, { canvas: 'main', reference: media('a') })
    if (placed.kind !== 'done') throw new Error(placed.kind)
    const items = [placed.value.item.id]
    const piled = await w.canvas.pile(w.ctx, { canvas: 'main', pile: 'p1', items })
    expect(piled).toEqual({ kind: 'done', value: { revision: 2 } })
    expect(
      store
        .facts(TENANT)
        .pileEvents(100)
        .map(e => e.revision),
    ).toEqual([2])

    const outside = told([])
    const later = world({ store, pileChanges: outside.port })
    later.kinds.declare(kind('media.object'))
    await later.canvas.scatter(later.ctx, { canvas: 'main', pile: 'p1' })
    await later.canvas.drain(TENANT)
    expect(outside.heard).toEqual([2, 3])
    expect(store.facts(TENANT).pileEvents(100)).toEqual([])
  })
})

describe('pileHappenings on the facts of one write', () => {
  const pile = (id: string, x = 0, y = 0) => [id, { id, name: 'P', at: { x, y } }] as const
  const piles = (...entries: Array<readonly [string, unknown]>) => new Map(entries) as never
  const inPile = (id: string, pile: string | null) =>
    [id, pile === null ? { state: 'off' } : { state: 'on', pile }] as const
  const items = (...entries: Array<readonly [string, unknown]>) => new Map(entries) as never

  it('tells a move along one axis only as moved', () => {
    const none = items()
    expect(pileHappenings(piles(pile('p', 0, 0)), piles(pile('p', 5, 0)), none, none)).toEqual([
      ['p', 'moved', 'P'],
    ])
    expect(pileHappenings(piles(pile('p', 0, 0)), piles(pile('p', 0, 5)), none, none)).toEqual([
      ['p', 'moved', 'P'],
    ])
    expect(pileHappenings(piles(pile('p', 1, 1)), piles(pile('p', 1, 1)), none, none)).toEqual([])
  })

  it('tells an item that came into a pile from nowhere, or went to nowhere, as entered and left', () => {
    const same = piles(pile('p'))
    expect(pileHappenings(same, same, items(), items(inPile('i', 'p')))).toEqual([
      ['p', 'entered', 'P'],
    ])
    expect(pileHappenings(same, same, items(inPile('i', 'p')), items())).toEqual([
      ['p', 'left', 'P'],
    ])
    expect(pileHappenings(same, same, items(inPile('i', 'p')), items(inPile('i', null)))).toEqual([
      ['p', 'left', 'P'],
    ])
  })

  it('sees the piles of both sides, the ones before only and after only, sorted', () => {
    const none = items()
    expect(
      pileHappenings(piles(pile('c'), pile('b')), piles(pile('a'), pile('b')), none, none),
    ).toEqual([
      ['a', 'piled', 'P'],
      ['c', 'scattered', 'P'],
    ])
  })
})
