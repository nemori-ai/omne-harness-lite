import { describe, expect, it } from 'vitest'
import {
  NO_WORK,
  endOfRound,
  alsoAside,
  fileCame,
  namesKnownAfterStop,
  hasWritten,
  lookedAfterStop,
  peopleHave,
  relativePath,
  respelled,
  respellingsIn,
  roundsOf,
  startRound,
  roundsToTake,
  undoingOf,
  type FileAhead,
  type FileState,
} from '@omne-harness/workspace-contract'

const [p, q] = [relativePath('p')!, relativePath('q')!]
const ahead = (path: typeof p, now: FileState, into: FileState, people = now): FileAhead => ({
  path,
  now,
  people,
  into,
})
const written = { kind: 'written', theirs: null } as const
const elsewhere = { kind: 'elsewhere' } as const
const two = startRound(NO_WORK, [ahead(p, 'p0', 'p1'), ahead(q, null, 'q1')])

it('writes only what differs, and is done when all of it came', () => {
  const work = startRound(NO_WORK, [ahead(p, 'p0', 'p1'), ahead(q, 'same', 'same')])
  expect(work.files.map(({ path }) => path)).toEqual([p])
  expect(endOfRound(work)).toEqual({ kind: 'writing' })
  expect(hasWritten(work)).toBe(false)
  const came = fileCame(work, p, written)
  expect(hasWritten(came)).toBe(true)
  expect(endOfRound(came)).toEqual({
    kind: 'done',
    rounds: [[{ path: p, before: 'p0', after: 'p1' }]],
  })
})

it('looks again when another wrote a file first, and keeps what it wrote as a round of its own', () => {
  const came = fileCame(fileCame(two, p, written), q, elsewhere)
  const end = endOfRound(came)
  expect(end).toMatchObject({
    kind: 'again',
    work: { files: [], rounds: [[{ path: p, before: 'p0', after: 'p1' }]] },
  })
  if (end.kind !== 'again') return
  const next = fileCame(startRound(end.work, [ahead(q, 'theirs', 'both')]), q, written)
  expect(roundsOf(next)).toEqual([
    [{ path: p, before: 'p0', after: 'p1' }],
    [{ path: q, before: 'theirs', after: 'both' }],
  ])
})

it('takes in what was set aside, and counts it as there before', () => {
  const first = startRound(NO_WORK, [ahead(p, 'p0', 'p1')])
  const end = endOfRound(fileCame(first, p, { kind: 'written', theirs: 'pm' }))
  if (end.kind !== 'again') throw new Error(end.kind)
  const [aside] = end.work.aside
  expect(peopleHave(aside!, 'p1')).toEqual({
    from: 'p0',
    merges: [
      { base: 'p0', right: 'pm' },
      { base: 'p1', right: 'p1' },
    ],
  })
  const next = fileCame(startRound(end.work, [ahead(p, 'p1', 'p1m', 'pm')]), p, written)
  expect(endOfRound(next)).toEqual({
    kind: 'done',
    rounds: [[{ path: p, before: 'pm', after: 'p1m' }]],
  })
})

it('is done at once when what was set aside brings nothing new', () => {
  const end = endOfRound(
    fileCame(startRound(NO_WORK, [ahead(p, 'p0', 'p1')]), p, { kind: 'written', theirs: 'pm' }),
  )
  if (end.kind !== 'again') throw new Error(end.kind)
  expect(endOfRound(startRound(end.work, [ahead(p, 'p1', 'p1', 'pm')]))).toEqual({
    kind: 'done',
    rounds: [[{ path: p, before: 'pm', after: 'p1' }]],
  })
})

describe('after a stop, what a file holds tells how far the writing came', () => {
  it.each([
    ['what was to be written', 'p1', 'written'],
    ['what was there before', 'p0', 'left'],
    ['something else', 'other', 'elsewhere'],
    ['nothing', null, 'elsewhere'],
  ] as const)('%s', (_name, holds, came) => {
    const looked = lookedAfterStop(two, path => (path === p ? holds : null))
    expect(new Map(looked.files.map(file => [file.path, file.came]))).toEqual(
      new Map([
        [p, came],
        [q, 'left'],
      ]),
    )
  })

  it('does not look again at what is known', () => {
    const known = fileCame(fileCame(two, p, written), q, elsewhere)
    expect(lookedAfterStop(known, () => 'other')).toEqual(known)
  })
})

it('takes an answer about a file once', () => {
  const came = fileCame(two, p, elsewhere)
  expect(fileCame(came, p, written)).toBe(came)
  expect(fileCame(came, relativePath('r')!, written)).toBe(came)
})

it('undoes the last round first', () => {
  const rounds = [
    { before: 'p0', after: 'p1' },
    { before: 'p1m', after: 'p2' },
  ]
  expect(undoingOf(rounds)).toEqual([
    { base: 'p2', toward: 'p1m' },
    { base: 'p1', toward: 'p0' },
  ])
})

it('takes back what the last to move it wrote, and where that wrote nothing, what the landing did', () => {
  const landed = [
    { before: 'p0', after: 'p1' },
    { before: 'p1m', after: 'p2' },
  ]
  const latest = [{ before: 'x', after: 'y' }]
  expect(roundsToTake(landed, latest, 'in')).toBe(latest)
  expect(roundsToTake(landed, [], 'out')).toBe(landed)
  expect(undoingOf(roundsToTake(landed, [], 'in'))).toEqual([
    { base: 'p0', toward: 'p1' },
    { base: 'p1m', toward: 'p2' },
  ])
})

it('keeps each of several that were put aside of one file', () => {
  const came = fileCame(startRound(NO_WORK, [ahead(p, 'p0', 'p1')]), p, {
    kind: 'written',
    theirs: 'pm',
  })
  const both = alsoAside(came, p, 'pn')
  expect(both.aside.map(({ theirs, written: { now, into } }) => [theirs, now, into])).toEqual([
    ['pm', 'p0', 'p1'],
    ['pn', 'p0', 'p1'],
  ])
  expect(endOfRound(both)).toMatchObject({ kind: 'again' })
})

it('takes what was written into a content that was taken back again for a change of that one', () => {
  const first = fileCame(startRound(NO_WORK, [ahead(p, 'p0', 'p1')]), p, elsewhere)
  expect(alsoAside(first, p, 'p1m').aside).toEqual([
    { path: p, theirs: 'p1m', written: { path: p, now: 'p1', people: 'p0', into: 'p0' } },
  ])
  const again = { ...first, rounds: [[{ path: p, before: 'a', after: 'b' }]] }
  expect(alsoAside(again, p, 'p1m').aside).toMatchObject([
    { written: { now: 'p1', people: 'a', into: 'b' } },
  ])
  expect(alsoAside(startRound(NO_WORK, [ahead(p, 'p0', 'p1')]), p, 'pm').aside).toEqual([])
})

describe('in which order it is written', () => {
  const at = (path: string) => relativePath(path)!
  const comes = (path: string) => ahead(at(path), null, `${path} new`)
  const goes = (path: string) => ahead(at(path), `${path} old`, null)
  const changes = (path: string) => ahead(at(path), `${path} old`, `${path} new`)
  const orderOf = (...files: readonly FileAhead[]) =>
    startRound(NO_WORK, files).files.map(({ path }) => path)

  it('nothing is taken away before all that comes and changes is there', () => {
    expect(orderOf(goes('a'), changes('b'), comes('c'), goes('d'), comes('e'))).toEqual([
      'c',
      'e',
      'b',
      'a',
      'd',
    ])
  })

  it.each([
    ['a directory comes where it was', 'x', 'x/y'],
    ['it was in a directory where a file comes', 'x/y', 'x'],
    ['a directory above is only spelled otherwise', 'Lib', 'lib/y'],
  ])('but what is in the way: %s', (_, going, coming) => {
    expect(orderOf(goes(going), comes(coming), goes('a'), comes('z'), changes('b'))).toEqual([
      'z',
      'b',
      going,
      coming,
      'a',
    ])
  })

  it('of as many files as a landing may have at once', () => {
    const many = Array.from({ length: 20_000 }, (_, nth) => nth)
    const files = many.flatMap(nth => [goes(`old/${nth}`), comes(`new/${nth}`)])
    expect(orderOf(...files).at(-1)).toBe('old/19999')
  })

  it('what goes is held back when something that comes could not be written, and is no part of the round', () => {
    const work = startRound(NO_WORK, [goes('a'), changes('b'), comes('c'), goes('x'), comes('x/y')])
    const met = fileCame(fileCame(work, at('c'), elsewhere), at('b'), written)
    expect(met.files.map(({ path, came }) => [path, came])).toEqual([
      ['c', 'elsewhere'],
      ['b', 'written'],
      ['x', 'left'],
      ['x/y', 'left'],
      ['a', 'elsewhere'],
    ])
    const all = fileCame(fileCame(met, at('x'), written), at('x/y'), written)
    expect(endOfRound(all)).toMatchObject({ kind: 'again' })
    expect(
      roundsOf(all)
        .flat()
        .map(({ path }) => path),
    ).toEqual(['b', 'x', 'x/y'])
  })

  it('what goes waits as well when somebody wrote in the instant the one that comes was written', () => {
    const work = startRound(NO_WORK, [goes('a'), comes('c')])
    const met = fileCame(work, at('c'), { kind: 'written', theirs: 'theirs' })
    expect(met.files.map(({ path, came }) => [path, came])).toEqual([
      ['c', 'written'],
      ['a', 'elsewhere'],
    ])
    expect(endOfRound(met)).toMatchObject({ kind: 'again' })
  })

  it('a name that is only spelled otherwise is given first, and a stop after that is known by what is there', () => {
    const work = startRound(NO_WORK, [goes('Read.md'), comes('READ.md'), goes('a')])
    const [pair, ...more] = respellingsIn(work)
    expect([pair!.from.path, pair!.to.path, more]).toEqual(['Read.md', 'READ.md', []])
    const given = respelled(work, pair!)
    const holds = (path: string) => ({ 'READ.md': 'Read.md old', a: 'a old' })[path] ?? null
    expect(lookedAfterStop(namesKnownAfterStop(work, holds), holds)).toEqual(given)
    const isWritten = (path: string) => (path === 'READ.md' ? 'READ.md new' : holds(path))
    expect(namesKnownAfterStop(work, isWritten)).toEqual(given)
    expect(namesKnownAfterStop(work, () => 'x')).toBe(work)
    expect(respellingsIn(given)).toEqual([])
    const done = fileCame(fileCame(given, at('READ.md'), written), at('a'), written)
    expect(roundsOf(done).flat()).toEqual([
      { path: 'READ.md', before: null, after: 'READ.md new' },
      { path: 'Read.md', before: 'Read.md old', after: null },
      { path: 'a', before: 'a old', after: null },
    ])
    const theirs = fileCame(given, at('READ.md'), { kind: 'written', theirs: 'theirs' })
    expect(theirs.aside).toMatchObject([
      { written: { now: 'Read.md old', people: 'Read.md old', into: 'READ.md new' } },
    ])
  })

  it('what was taken away before a stop is on record, whatever another wrote since at the new name', () => {
    const work = startRound(NO_WORK, [goes('a'), comes('c')])
    const looked = lookedAfterStop(work, path => (path === at('c') ? 'theirs' : null))
    expect(roundsOf(looked)).toEqual([[{ path: at('a'), before: 'a old', after: null }]])
    expect(endOfRound(looked)).toMatchObject({ kind: 'again' })
  })
})
