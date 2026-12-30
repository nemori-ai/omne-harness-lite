// @module-tag slow
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, StatementSync, type SQLInputValue } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SEARCHABLE_KINDS, SEARCH_PARTS, type SearchPart } from '@omne-harness/session-search'
import { random, type Rng } from '@omne-harness/session-search/testing'
import { directoryOf, fileOf } from '../../src/files.ts'
import { piecesOf } from '../../src/meaning/pieces.ts'
import type { StoreNearestRequest } from '../../src/meaning/nearest.ts'
import { createMeaningStore } from '../../src/meaning/store.ts'
import { openTableModel } from '../../src/meaning/table-model.ts'
import { createStore } from '../../src/store.ts'
import { EVERYTHING } from '../support.ts'
import { WORDS, temporary, writeModel } from './fixture.ts'

const TENANT = 'a-tenant'
const LIMITS = { characters: 60, most: 3 }
const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close()
})

function standing(
  over: { seed?: number; name?: string; root?: string; pieces?: typeof LIMITS } = {},
) {
  const root = over.root ?? temporary('store')
  const model = { directory: writeModel(join(root, 'model'), over.seed), name: over.name ?? 'one' }
  const index = createStore({ root, extraction: 1, readOnly: false, vocabularyLimit: 64, boot: 1 })
  const meaning = createMeaningStore({ root, model, pieces: over.pieces ?? LIMITS })
  closers.push(() => {
    meaning.close()
    index.close()
    if (over.root === undefined) rmSync(root, { recursive: true, force: true })
  })
  return { root, model, index, meaning, directory: directoryOf(root, TENANT) }
}
type Standing = ReturnType<typeof standing>

function begun(index: Standing['index']): number {
  const built = index.beginRebuild(TENANT, 0)
  if (typeof built === 'string') throw new Error(built)
  index.adopt(TENANT, built.generation)
  return built.generation
}

type Said = Readonly<{
  session: string
  at: number
  text: string
  kind?: (typeof SEARCHABLE_KINDS)[number]
  part?: SearchPart
  toModel?: boolean
  segment?: number
}>

function writer(index: Standing['index'], generation: number) {
  let position = 0
  return (...messages: readonly Said[]): readonly string[] =>
    messages.map(
      ({
        session,
        at,
        text,
        kind = 'message.user',
        part = 'words',
        toModel = true,
        segment = 1,
      }) => {
        position += 1
        const entry = {
          position: String(position),
          revision: String(position),
          at,
          document: { kind, segment, blocks: [{ part, text, toModel }] },
        }
        const through = String(position)
        expect(
          index.append({
            tenant: TENANT,
            generation,
            session,
            through,
            at,
            documents: [entry],
          } as never),
        ).toBeNull()
        return String(position)
      },
    )
}

const { content: _, ...SPEC } = EVERYTHING
const asking = (
  generation: number,
  texts: readonly string[],
  over: Partial<StoreNearestRequest> = {},
): StoreNearestRequest => ({
  tenant: TENANT,
  generation,
  texts,
  spec: SPEC,
  sessions: null,
  window: { from: null, to: null },
  limit: 100,
  ...over,
})
const positions = (found: ReturnType<Standing['meaning']['nearest']>) =>
  found.map(({ position }) => position)

const sentence = (rng: Rng, most = 40) =>
  Array.from({ length: 1 + rng.below(most) }, () => WORDS[rng.below(WORDS.length)]!).join(' ')

/** The order worked out one text at a time, from the levels the packed numbers stand for. */
function byHand(
  directory: string,
  texts: readonly string[],
  messages: readonly (readonly [string, string])[],
) {
  const { vectorOf } = openTableModel(directory)
  const levels = (vector: Float32Array) => {
    const sizes = [...vector].map(Math.abs).sort((left, right) => left - right)
    const middle = (sizes[(sizes.length - 1) >> 1]! + sizes[sizes.length >> 1]!) / 2
    return [...vector].map(value => (value < 0 ? -1 : 1) * (Math.abs(value) > middle ? 2 : 1))
  }
  const scored = messages.map(([position, text]) => {
    const near = piecesOf(text, LIMITS)
      .slice(0, LIMITS.most)
      .flatMap(piece => {
        const held = levels(vectorOf(piece.text))
        return texts.map(
          asked =>
            held.reduce((sum, value, at) => sum + value * vectorOf(asked)[at]!, 0) /
            Math.hypot(...held),
        )
      })
    return { position, score: Math.max(...near) }
  })
  return new Map(scored.map(({ position, score }) => [position, score]))
}

describe('the messages nearest to a text', () => {
  it('are those a comparison one by one gives, in its order (SH-18)', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const s = standing({ seed })
      const generation = begun(s.index)
      const rng = random(seed)
      const messages = Array.from({ length: 60 }, (_, at) => ({
        session: `s-${rng.below(5)}`,
        at: 1000 + at,
        text: sentence(rng),
      }))
      const at = writer(s.index, generation)(...messages)
      expect(s.meaning.catchUp(TENANT, 10_000)).toBe(0)
      const texts = [sentence(rng, 6), sentence(rng, 6)]
      const scores = byHand(
        s.model.directory,
        texts,
        messages.map(({ text }, n) => [at[n]!, text]),
      )
      const found = positions(s.meaning.nearest(asking(generation, texts)))
      expect(found.toSorted()).toEqual([...at].toSorted())
      for (const [n, position] of found.slice(1).entries())
        expect(scores.get(position)!).toBeLessThanOrEqual(scores.get(found[n]!)! + 1e-4)
    }
  })

  it('are of the sessions, the time and the kinds asked for', () => {
    const s = standing()
    const generation = begun(s.index)
    const [one, two, three, , five] = writer(s.index, generation)(
      { session: 's-a', at: 1000, text: 'the kernel' },
      { session: 's-b', at: 2000, text: 'the kernel', kind: 'message.assistant' },
      { session: 's-b', at: 3000, text: 'the kernel', toModel: false, segment: 2 },
      { session: 's-b', at: 4000, text: 'the kernel', part: 'thinking' },
      { session: 's-c', at: 5000, text: 'the kernel' },
      { session: 's-c', at: 6000, text: 'the kernel', kind: 'message.tool' },
    )
    s.meaning.catchUp(TENANT, 10_000)
    const found = (over: Partial<StoreNearestRequest> = {}, spec = {}) =>
      positions(
        s.meaning.nearest(asking(generation, ['kernel'], { ...over, spec: { ...SPEC, ...spec } })),
      ).toSorted()
    expect(found()).toEqual([one, two, three, five])
    expect(found({ sessions: ['s-b', 'none'] })).toEqual([two, three])
    expect(found({ sessions: [] })).toEqual([])
    expect(found({ window: { from: 2000, to: 3000 } })).toEqual([two, three])
    expect(found({ sessions: ['s-c'], window: { from: null, to: 4999 } })).toEqual([])
    expect(found({}, { kinds: ['message.assistant'] })).toEqual([two])
    expect(found({}, { parts: ['thinking', 'call'] })).toEqual([])
    expect(found({}, { modelReadable: 'only' })).toEqual([one, two, five])
    expect(found({}, { segment: 2 })).toEqual([three])
    expect(found({ limit: 1 })).toHaveLength(1)
    expect(positions(s.meaning.nearest(asking(generation, [' '])))).toEqual([])
    expect(SEARCH_PARTS).toContain('thinking')
  })

  it('show the stretch that comes nearest, with nothing marked in it', () => {
    const s = standing()
    const generation = begun(s.index)
    const text = `${'bird '.repeat(200)}\n\nthe kernel is rebuilt again\n\n${'old '.repeat(200)}`
    writer(s.index, generation)(
      { session: 's-a', at: 1000, text: text.slice(0, 60) },
      { session: 's-b', at: 1, text },
    )
    s.meaning.catchUp(TENANT, 10_000)
    const [first] = s.meaning.nearest(asking(generation, ['old old'], { sessions: ['s-b'] }))
    expect(first!.match).toMatchObject({
      part: 'words',
      segment: 1,
      snippet: { before: '', match: '' },
    })
    expect(first!.match.snippet.after).toMatch(/old old/u)
    expect(first!.match.snippet.after.length).toBeLessThanOrEqual(320)
  })
})

describe('taking in what the index holds', () => {
  const many = (count: number): readonly Said[] =>
    Array.from({ length: count }, (_, at) => ({
      session: 's-a',
      at: 1000 + at * 100_000_000,
      text: `the kernel ${at}`,
    }))

  it('goes from the newest back, a little at a time, and stands where it was after the thread is gone', () => {
    const s = standing()
    const generation = begun(s.index)
    const at = writer(s.index, generation)(...many(30))
    const left = s.meaning.catchUp(TENANT, 0)
    expect(left).toBe(29)
    expect(positions(s.meaning.nearest(asking(generation, ['kernel'])))).toEqual([at.at(-1)])
    s.meaning.close()
    expect(s.meaning.catchUp(TENANT, 0)).toBe(28)
    expect(s.meaning.catchUp(TENANT, 10_000)).toBe(0)
    writer(s.index, generation)
    expect(positions(s.meaning.nearest(asking(generation, ['kernel'])))).toHaveLength(30)
  })

  it('takes in what is written later, of an earlier day too', () => {
    const s = standing()
    const generation = begun(s.index)
    const write = writer(s.index, generation)
    write({ session: 's-a', at: 900_000_000, text: 'the core' })
    expect(s.meaning.catchUp(TENANT, 10_000)).toBe(0)
    const [late] = write({ session: 's-b', at: 1, text: 'the kernel' })
    expect(positions(s.meaning.nearest(asking(generation, ['kernel'])))).not.toContain(late)
    expect(s.meaning.catchUp(TENANT, 10_000)).toBe(0)
    expect(positions(s.meaning.nearest(asking(generation, ['kernel'])))[0]).toBe(late)
  })

  it('writes nothing into the index (SH-17)', () => {
    const s = standing()
    const generation = begun(s.index)
    writer(s.index, generation)(...many(5))
    s.index.close()
    const file = fileOf(s.directory, generation)
    const before = readFileSync(file)
    s.meaning.catchUp(TENANT, 10_000)
    s.meaning.nearest(asking(generation, ['kernel']))
    s.meaning.close()
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('begins anew with another generation of the index, and drops what it held of the last', () => {
    const s = standing()
    const first = begun(s.index)
    writer(s.index, first)(...many(3))
    s.meaning.catchUp(TENANT, 10_000)
    const second = begun(s.index)
    writer(s.index, second)({ session: 's-b', at: 5, text: 'the bird' })
    expect(s.meaning.nearest(asking(first, ['kernel']))).toEqual([])
    expect(s.meaning.nearest(asking(second, ['kernel']))).toEqual([])
    expect(s.meaning.catchUp(TENANT, 10_000)).toBe(0)
    expect(s.meaning.nearest(asking(second, ['kernel']))).toHaveLength(1)
    expect(s.meaning.nearest(asking(first, ['kernel']))).toEqual([])
    s.index.beginRebuild(TENANT, 0)
    s.meaning.close()
    s.meaning.catchUp(TENANT, 0)
    expect(readdirSync(s.directory).filter(name => /^n\d+\.db$/u.test(name))).toEqual([
      `n${second}.db`,
    ])
  })

  it('begins anew with another model', () => {
    const s = standing()
    const generation = begun(s.index)
    writer(s.index, generation)(...many(4))
    s.meaning.catchUp(TENANT, 10_000)
    s.meaning.close()
    const same = standing({ root: s.root })
    expect(same.meaning.nearest(asking(generation, ['kernel']))).toHaveLength(4)
    same.meaning.close()
    const other = standing({ root: s.root, name: 'two', seed: 9 })
    expect(other.meaning.nearest(asking(generation, ['kernel']))).toEqual([])
    expect(other.meaning.catchUp(TENANT, 10_000)).toBe(0)
    expect(other.meaning.nearest(asking(generation, ['kernel']))).toHaveLength(4)
  })

  it('finds nothing and takes nothing in while no index stands, and gives up all it held when told', () => {
    const s = standing()
    expect(s.meaning.catchUp(TENANT, 10)).toBe(0)
    expect(s.meaning.nearest(asking(1, ['kernel']))).toEqual([])
    s.meaning.drop(TENANT)
    const generation = begun(s.index)
    writer(s.index, generation)(...many(2))
    s.meaning.catchUp(TENANT, 10_000)
    s.meaning.drop(TENANT)
    expect(readdirSync(s.directory).some(name => name.startsWith('n'))).toBe(false)
    expect(existsSync(fileOf(s.directory, generation))).toBe(true)
  })
})

describe('taking in a long history a little at a time', () => {
  const many = 600
  function takenIn(pieces = LIMITS) {
    const s = standing({ pieces })
    const generation = begun(s.index)
    const rng = random(3)
    writer(
      s.index,
      generation,
    )(
      ...Array.from({ length: many }, (_, at) => ({
        session: 's',
        at: 1000 + at,
        text: sentence(rng),
      })),
    )
    return s
  }

  it('goes over each row a few times at most, however many stretches it takes', () => {
    const s = takenIn()
    let rows = 0
    const iterate = StatementSync.prototype.iterate
    const watched = vi.spyOn(StatementSync.prototype, 'iterate').mockImplementation(function* (
      this: StatementSync,
      ...given: SQLInputValue[]
    ) {
      for (const row of iterate.apply(this, given as Parameters<typeof iterate>)) {
        rows += 1
        yield row
      }
    } as unknown as typeof iterate)
    let stretches = 1
    while (s.meaning.catchUp(TENANT, 0) > 0) stretches += 1
    watched.mockRestore()
    expect(stretches).toBeGreaterThan(many / 2)
    expect(rows).toBeLessThan(3 * many)
  })

  it('leaves its file no larger than one packed afterwards', () => {
    const s = takenIn({ characters: 3, most: 60 })
    while (s.meaning.catchUp(TENANT, 0) > 0);
    const pagesOf = (file: string) => {
      const db = new DatabaseSync(file)
      closers.push(() => db.close())
      const { page_count: pages } = db.prepare('PRAGMA page_count').get()!
      return { db, pages: Number(pages) }
    }
    const { db, pages } = pagesOf(join(s.directory, 'n1.db'))
    const packed = join(s.root, 'packed.db')
    db.prepare('VACUUM INTO ?').run(packed)
    expect(pages).toBeLessThanOrEqual(pagesOf(packed).pages + 1)
  })

  it('comes to what was said while it was at it, too', () => {
    const s = takenIn()
    const generation = 1
    s.meaning.catchUp(TENANT, 0)
    s.index.append({
      tenant: TENANT,
      generation,
      session: 'late',
      through: '9000',
      at: 9000,
      documents: [
        {
          position: '9000',
          revision: '9000',
          at: 9000,
          document: {
            kind: 'message.user',
            segment: 1,
            blocks: [{ part: 'words', text: 'the kernel', toModel: true }],
          },
        },
      ],
    } as never)
    while (s.meaning.catchUp(TENANT, 0) > 0);
    expect(
      positions(s.meaning.nearest(asking(generation, ['the kernel'], { limit: 700 }))),
    ).toContain('9000')
  })
})
