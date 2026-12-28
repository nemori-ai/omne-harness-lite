import type { WorkspaceCopyMarkBody, WorkspaceOwnCopyBody } from '@omne-harness/workspace-protocol'
import { expect, it } from 'vitest'
import { batchOf, lanePicture } from '../src/model/lane-picture.ts'

const NONE = { count: 0, first: [] }
const took = (atMs: number): WorkspaceCopyMarkBody => ({
  kind: 'took',
  atMs,
  files: NONE,
  by: [],
  notTaken: [],
})
const landed = (atMs: number): WorkspaceCopyMarkBody => ({
  kind: 'landed',
  atMs,
  landing: `lnd_${String(atMs)}`,
})
const back = (atMs: number): WorkspaceCopyMarkBody => ({ kind: 'sent-back', atMs, why: 'clashing' })
const DONE = { kind: 'done', landed: { landing: 'l', isOut: false } } as const
const CLOSED = { ...DONE, kind: 'closed', as: { why: 'all-landed' }, keptUntilMs: 1 } as const

const copy = (id: string, given: Partial<WorkspaceOwnCopyBody> = {}): WorkspaceOwnCopyBody => ({
  kind: 'own',
  copy: id,
  source: 'wsi_1',
  startedAtMs: 1,
  changedAtMs: 1,
  name: id,
  directory: '/x',
  stage: { kind: 'working', notYet: null },
  session: null,
  marks: [],
  ...given,
})
const drawn = (...copies: readonly WorkspaceOwnCopyBody[]) => {
  const { now, places } = lanePicture(copies)
  return [
    now,
    ...places.map(({ from, to, marks }) =>
      [from, ...marks.map(({ kind, at }) => `${kind}@${String(at)}`), to].join(' '),
    ),
  ]
}

it('things stand in the order they happened, what one landing brought to the others in one column', () => {
  expect(
    drawn(
      copy('a', { stage: DONE, marks: [landed(10)] }),
      copy('b', { startedAtMs: 2, marks: [took(11), back(20)] }),
      copy('c', { startedAtMs: 3, marks: [took(12)] }),
    ),
  ).toEqual([5, '0 out@1 1', '0 in@2 clash@3 5', '0 in@2 5'])
})

it('the same line twice, and something else between, begin a new column', () => {
  expect(drawn(copy('a', { marks: [took(5), took(6)] }))).toEqual([4, '0 in@1 in@2 4'])
  expect(
    drawn(copy('a'), copy('b', { startedAtMs: 9, marks: [] }), copy('c', { marks: [back(4)] })),
  ).toEqual([4, '0 4', '2 4', '0 clash@1 4'])
})

it('one that ended without landing has an end of its own; one that goes on after it landed has none', () => {
  expect(drawn(copy('a', { stage: { kind: 'done', landed: null } }))).toEqual([2, '0 1'])
  expect(drawn(copy('a', { marks: [landed(3)] }))).toEqual([3, '0 out@1 3'])
})

it('however much happened there are at most twenty columns and room for the end', () => {
  const marks = Array.from({ length: 200 }, (_, at) => back(at + 2))
  const { now, columns, places } = lanePicture([copy('a', { marks })])
  expect(now).toBeLessThanOrEqual(21)
  expect(columns).toBeGreaterThan(now)
  const at = places[0]!.marks.map(mark => mark.at)
  expect(Math.max(...at)).toBeLessThan(now)
  expect(at).toEqual(at.toSorted((one, other) => one - other))
  expect(at.at(-1)! - at.at(-2)!).toBe(1)
})

it('beside what is under way stands what ran at the same time, and not what was closed before', () => {
  const ids = (...copies: WorkspaceOwnCopyBody[]) => batchOf(copies).map(each => each.copy)
  const old = copy('old', { stage: CLOSED, startedAtMs: 1, changedAtMs: 5 })
  const beside = copy('beside', { stage: CLOSED, startedAtMs: 8, changedAtMs: 12 })
  const before = copy('before', { stage: CLOSED, startedAtMs: 6, changedAtMs: 9 })
  expect(ids(copy('now', { startedAtMs: 10 }), beside, before, old)).toEqual([
    'before',
    'beside',
    'now',
  ])
  expect(ids(beside, before, old)).toEqual(['before', 'beside'])
  expect(ids()).toEqual([])
})
