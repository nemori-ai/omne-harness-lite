import { describe, expect, it } from 'vitest'
import type { Heard } from '../src/heard.ts'
import type { LinkInput, Pulled } from '../src/provider.ts'
import { listensTo, pulledLink } from '../src/pulling.ts'

const heard = (id: string): Heard => ({
  id,
  kind: 'said',
  of: null,
  place: { id: 'g', name: 'g', kind: 'group' },
  topic: null,
  quotes: null,
  from: { id: 'u', name: 'u', kind: 'colleague' },
  addressed: 'yes',
  text: id,
  files: [],
  at: '2027-01-01T00:00:00.000Z',
})
const page = (cursor: string, ...ids: string[]): Pulled => ({
  heard: ids.map(heard),
  cursor,
})

function world(cursor: string | null = null) {
  const pages: (Pulled | Error)[] = []
  const asked: (string | null)[] = []
  const taken: [string, string | null][] = []
  const states: string[] = []
  const waits: { ms: number; fire: () => void }[] = []
  const script = { refuses: '' }
  const on = {
    account: 'a',
    options: {},
    keys: {},
    signal: new AbortController().signal,
    cursor,
    taken: async ({ id }: Heard, at: string | null) => {
      if (id === script.refuses) throw new Error('not written down')
      taken.push([id, at])
    },
    state: (now: string) => void states.push(now),
  } as unknown as LinkInput
  const pull = async ({ cursor: from }: { cursor: string | null }) => {
    asked.push(from)
    const next = pages.shift() ?? page(from ?? 'now')
    if (next instanceof Error) throw next
    return next
  }
  const times = {
    everyMs: 10,
    atMostMs: 50,
    after(ms: number, fire: () => void) {
      const wait = { ms, fire }
      waits.push(wait)
      return () => void waits.splice(waits.indexOf(wait), 1)
    },
  }
  const passes = async () => {
    waits.shift()?.fire()
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
  }
  return { pages, asked, taken, states, waits, script, on, pull, times, passes }
}

describe('hearing by asking', () => {
  it('asks from where it was last written down, and moves on once a page is', async () => {
    const at = world('c0')
    at.pages.push(page('c1', 'm1', 'm2'), page('c2', 'm3'))
    const link = await pulledLink(at.on, at.pull, at.times)
    expect([at.taken, link.cursor(), at.states]).toEqual([
      [
        ['m1', 'c0'],
        ['m2', 'c0'],
      ],
      'c1',
      ['linked'],
    ])
    await at.passes()
    expect([at.asked, at.taken.at(-1), link.cursor()]).toEqual([['c0', 'c1'], ['m3', 'c1'], 'c2'])
    expect(at.waits.map(({ ms }) => ms)).toEqual([10])
  })

  it('asks for a page again where one word of it could not be written down', async () => {
    const at = world()
    at.pages.push(page('c1', 'm1', 'm2', 'm3'), page('c1', 'm1', 'm2', 'm3'))
    at.script.refuses = 'm2'
    const link = await pulledLink(at.on, at.pull, at.times)
    expect([at.taken.map(([id]) => id), link.cursor()]).toEqual([['m1'], null])
    at.script.refuses = ''
    await at.passes()
    expect([at.asked, at.taken.map(([id]) => id), link.cursor()]).toEqual([
      [null, null],
      ['m1', 'm1', 'm2', 'm3'],
      'c1',
    ])
    expect(at.states).toEqual(['linked'])
  })

  it('is away while it fails, asks less and less often, and goes on from the same place', async () => {
    const at = world('c0')
    const link = await pulledLink(at.on, at.pull, at.times)
    at.pages.push(
      new Error('down'),
      new Error('down'),
      new Error('down'),
      new Error('down'),
      page('c1', 'm1'),
    )
    const waited: (number | undefined)[] = []
    for (let time = 0; time < 5; time += 1) {
      await at.passes()
      waited.push(at.waits[0]?.ms)
    }
    expect(waited).toEqual([10, 20, 40, 50, 10])
    expect(at.states).toEqual(['linked', 'away', 'linked'])
    expect([at.taken, link.cursor()]).toEqual([[['m1', 'c0']], 'c1'])
  })

  it('does not stand where the first answer does not come', async () => {
    const at = world()
    at.pages.push(new Error('down'))
    await expect(pulledLink(at.on, at.pull, at.times)).rejects.toThrow('down')
    expect(at.waits).toEqual([])
  })

  it('closed, it asks no more, and takes nothing of what was on its way', async () => {
    const at = world()
    let arrives = (_page: Pulled): void => {}
    const pages = [Promise.resolve(page('c1')), new Promise<Pulled>(resolve => (arrives = resolve))]
    const link = await pulledLink(at.on, () => pages.shift()!, at.times)
    at.waits.shift()?.fire()
    const closing = link.close()
    arrives(page('c2', 'late'))
    await closing
    expect([at.taken, link.cursor(), at.waits]).toEqual([[], 'c1', []])
  })

  it('is one of two ways: a platform that links is linked to, and one with neither is not heard', async () => {
    const at = world()
    const made = { cursor: () => 'x', close: async () => {} }
    expect(await listensTo({ connect: async () => made }, at.on, at.times)).toBe(made)
    const link = await listensTo({ pull: at.pull }, at.on, at.times)
    expect(link.cursor()).toBe('now')
    await expect(listensTo({}, at.on, at.times)).rejects.toThrow('no way')
  })
})
