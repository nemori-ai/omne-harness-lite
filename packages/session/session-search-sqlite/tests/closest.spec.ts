import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { GramPlan } from '@omne-harness/session-search'
import { createStore, type Store } from '../src/store.ts'
import type { StoreClosestRequest } from '../src/closest.ts'
import { EVERYTHING, document } from './support.ts'

const TENANT = 'tenant-a'
const roots: string[] = []
const stores: Store[] = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

type Said = readonly [session: string, at: number, text: string]

function holding(said: readonly Said[], vocabularyLimit = 64) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'history-index-')))
  roots.push(root)
  const store = createStore({ root, extraction: 1, readOnly: false, vocabularyLimit })
  stores.push(store)
  const begun = store.beginRebuild(TENANT, 0)
  if (begun === 'unavailable') throw new Error('begin')
  const { generation } = begun
  const written = new Map<string, number>()
  for (const [session, at, text] of said) {
    const place = String((written.get(session) ?? 0) + 1)
    written.set(session, Number(place))
    const documents = [{ position: place, revision: place, at, document: document(text) }]
    store.append({ tenant: TENANT, generation, session, through: place, at, documents })
  }
  store.adopt(TENANT, generation)
  const { content: _, ...spec } = EVERYTHING
  return (words: readonly string[], over: Partial<StoreClosestRequest> = {}) => {
    const pieces = words.map(piece => ({ piece, plan: planOf(piece) }))
    const answer = store.closest({
      tenant: TENANT,
      generation,
      narrowing: { kind: 'any' },
      pieces,
      spec,
      sessions: null,
      window: { from: null, to: null },
      limit: 50,
      known: null,
      ...over,
    })
    if (typeof answer === 'string') throw new Error(answer)
    return answer
  }
}

function planOf(piece: string): GramPlan {
  const points = Array.from(piece)
  if (points.length < 3) return { kind: 'short', prefix: piece }
  const of = points.slice(2).map((_, at): GramPlan => ({
    kind: 'gram',
    gram: points.slice(at, at + 3).join(''),
  }))
  return { kind: 'and', of }
}

const places = (answer: ReturnType<ReturnType<typeof holding>>) =>
  answer.rows.map(row => `${row.session}:${row.position}`).sort()

describe('the rows that come closest', () => {
  it('are told with how many rows in scope hold each piece', () => {
    const near = holding([
      ['s1', 1, 'kernel one'],
      ['s1', 2, 'kernel two'],
      ['s2', 3, 'other two'],
    ])
    expect(near(['kernel', 'two', 'nosuch']).holding).toEqual([2, 2, 0])
    const { holding: held, pieces } = near(['kernel', 'two'], { sessions: ['s2', 'unknown'] })
    expect(held).toEqual([0, 1])
    expect(pieces[0]!.weight).toBeGreaterThan(pieces[1]!.weight)
    expect(places(near(['kernel', 'two'], { sessions: ['s2'] }))).toEqual(['s2:1'])
    expect(places(near(['kernel'], { sessions: ['unknown'] }))).toEqual([])
  })

  it('are looked for in more sessions than the index is asked for by their marks', () => {
    const many = Array.from({ length: 90 }, (_, at): Said => [`s${at}`, at + 1, 'kernel'])
    const near = holding(many)
    const asked = many.slice(5, 80).map(([session]) => session)
    expect(places(near(['kernel'], { sessions: asked, limit: 90 }))).toHaveLength(75)
    expect(near(['kernel'], { sessions: asked, limit: 3 }).rows).toHaveLength(3)
  })

  it('are within the window, both ends in it', () => {
    const near = holding([1, 2, 3, 4].map((at): Said => ['s1', at, 'kernel']))
    expect(places(near(['kernel'], { window: { from: 2, to: 3 } }))).toEqual(['s1:2', 's1:3'])
    expect(places(near(['kernel'], { window: { from: 3, to: null } }))).toEqual(['s1:3', 's1:4'])
  })

  it('are not the long texts that hold every word by their length alone', () => {
    const long = `${'filler text of a turn '.repeat(4000)} kernel plan rebuilt`
    const near = holding([
      ...Array.from({ length: 6 }, (_, at): Said => ['s1', at + 1, `${long} ${at}`]),
      ['s2', 9, 'we rebuilt the kernel'],
    ])
    expect(places(near(['kernel', 'plan', 'rebuilt'], { limit: 1 }))).toEqual(['s2:1'])
  })

  it('are found by the other pieces when one stands in too many places to be asked for', () => {
    const near = holding(
      [
        ['s1', 1, '会一 会二 会三'],
        ['s1', 2, '会四 触发'],
        ['s1', 3, '会五'],
      ],
      2,
    )
    const answer = near(['会', '触发'])
    expect(answer.holding).toEqual([null, 1])
    expect(answer.pieces[0]!.weight).toBeLessThan(answer.pieces[1]!.weight)
    expect(places(answer)).toEqual(['s1:2'])
  })

  it('are the newest that hold it when there is nothing else to go by', () => {
    const near = holding(
      [1, 2, 3, 4].map((at): Said => ['s1', at, at === 4 ? '没有' : `会${at}`]),
      2,
    )
    expect(places(near(['会'], { limit: 2 }))).toEqual(['s1:3'])
    expect(places(near(['会']))).toEqual(['s1:1', 's1:2', 's1:3'])
    expect(places(near(['会'], { sessions: ['s1'], limit: 4 }))).toHaveLength(3)
    expect(places(near(['会'], { sessions: ['unknown'] }))).toEqual([])
  })

  it('are the newest within the window and the sessions asked for, not of all of them', () => {
    const many = Array.from({ length: 90 }, (_, at): Said => [`s${at}`, at + 1, `会${at}`])
    const near = holding(many, 2)
    const early = { from: null, to: 7 }
    expect(places(near(['会'], { window: early, limit: 2 }))).toEqual(['s5:1', 's6:1'])
    const sessions = many.slice(0, 70).map(([session]) => session)
    expect(places(near(['会'], { sessions, limit: 2 }))).toEqual(['s68:1', 's69:1'])
    const late = { from: 90, to: null }
    expect(places(near(['会'], { window: late, sessions: ['s3', 's89'] }))).toEqual(['s89:1'])
  })
})
