import { describe, expect, it } from 'vitest'
import { mergedPages, type PageRead } from '../../src/locality/slot-pages.ts'

type Entry = Readonly<{ slot: string; at: number; id: string }>

function rng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0
    return state / 0x1_0000_0000
  }
}

/** A slot as its store answers: its own order, its own opaque cursor, a page no longer than asked. */
function slotStore(rows: readonly Entry[], pageMax: number) {
  let reads = 0
  return {
    reads: () => reads,
    read(after: string | null, limit: number): PageRead<Entry, string> {
      reads += 1
      const from = after === null ? 0 : Number(after.split(':')[1])
      const size = Math.min(limit, pageMax)
      const entries = rows.slice(from, from + size)
      const next = from + size < rows.length ? `c:${String(from + size)}` : null
      return { ok: { entries, undated: 1, next } }
    },
  }
}

async function drain(
  slots: readonly string[],
  stores: Readonly<Record<string, ReturnType<typeof slotStore>>>,
  limit: number,
  order: 'ascending' | 'descending',
): Promise<Entry[]> {
  const got: Entry[] = []
  let after: string | null = null
  for (let guard = 0; guard < 10_000; guard += 1) {
    const page: PageRead<Entry, string> | Readonly<{ cursor: 'invalid' }> = await mergedPages<
      Entry,
      string
    >({
      slots,
      fingerprint: 'q',
      after,
      limit,
      order,
      at: entry => entry.at,
      read: async (slot, cursor, size) => stores[slot]!.read(cursor, size),
    })
    if (!('ok' in page)) throw new Error(JSON.stringify(page))
    expect(page.ok.entries.length).toBeLessThanOrEqual(limit)
    got.push(...page.ok.entries)
    if (page.ok.next === null) return got
    after = page.ok.next
  }
  throw new Error('paging did not end')
}

describe('merged pages across slots', () => {
  it('pages through every slot in one order, losing and repeating nothing', async () => {
    const random = rng(2333)
    const seen = new Set<string>()
    for (let round = 0; round < 300; round += 1) {
      const slots = ['worker-1', 'worker-2', 'worker-3'].slice(0, 1 + Math.floor(random() * 3))
      const order = random() < 0.5 ? 'ascending' : 'descending'
      const stores: Record<string, ReturnType<typeof slotStore>> = {}
      const all: Entry[] = []
      for (const slot of slots) {
        const size = Math.floor(random() * 12)
        const rows = Array.from({ length: size }, (_, index) => ({
          slot,
          at: Math.floor(random() * 20),
          id: `${slot}#${String(index)}`,
        })).sort((a, b) => (order === 'ascending' ? a.at - b.at : b.at - a.at))
        stores[slot] = slotStore(rows, 1 + Math.floor(random() * 5))
        all.push(...rows)
      }
      const limit = 1 + Math.floor(random() * 6)
      seen.add(JSON.stringify([slots.length, order, limit, all.map(row => row.at)]))
      const got = await drain(slots, stores, limit, order)
      expect(got.map(row => row.id).sort()).toEqual(all.map(row => row.id).sort())
      const ats = got.map(row => row.at)
      const sorted = [...ats].sort((a, b) => (order === 'ascending' ? a - b : b - a))
      expect(ats).toEqual(sorted)
    }
    console.log(`merged pages property: distinct inputs ${String(seen.size)}`)
    expect(seen.size).toBeGreaterThan(250)
  })

  it('a slot that cannot be read fails the page instead of leaving its entries out', async () => {
    const failing = await mergedPages<Entry, string>({
      slots: ['worker-1', 'worker-2'],
      fingerprint: 'q',
      after: null,
      limit: 5,
      order: 'ascending',
      at: entry => entry.at,
      read: async slot =>
        slot === 'worker-2'
          ? { failure: 'unit_holder_down' }
          : { ok: { entries: [{ slot, at: 1, id: 'a' }], undated: 0, next: null } },
    })
    expect(failing).toEqual({ failure: 'unit_holder_down' })
  })

  it('refuses a cursor of another query, another slot count, or a larger page', async () => {
    const stores = {
      'worker-1': slotStore(
        [
          { slot: 'worker-1', at: 1, id: 'a' },
          { slot: 'worker-1', at: 2, id: 'b' },
        ],
        1,
      ),
    }
    const first = await mergedPages<Entry, string>({
      slots: ['worker-1'],
      fingerprint: 'q',
      after: null,
      limit: 1,
      order: 'ascending',
      at: entry => entry.at,
      read: async (slot, cursor, size) => stores[slot as 'worker-1'].read(cursor, size),
    })
    if (!('ok' in first) || first.ok.next === null) throw new Error('expected a next page')
    const base = {
      slots: ['worker-1'],
      order: 'ascending' as const,
      at: (entry: Entry) => entry.at,
      read: async () => ({ ok: { entries: [], undated: 0, next: null } }),
    }
    const after = first.ok.next
    expect(await mergedPages({ ...base, fingerprint: 'other', after, limit: 1 })).toEqual({
      cursor: 'invalid',
    })
    expect(
      await mergedPages({
        ...base,
        slots: ['worker-1', 'worker-2'],
        fingerprint: 'q',
        after,
        limit: 1,
      }),
    ).toEqual({ cursor: 'invalid' })
    expect(await mergedPages({ ...base, fingerprint: 'q', after, limit: 2 })).toEqual({
      cursor: 'invalid',
    })
    expect(await mergedPages({ ...base, fingerprint: 'q', after: 'forged', limit: 1 })).toEqual({
      cursor: 'invalid',
    })
  })
})
