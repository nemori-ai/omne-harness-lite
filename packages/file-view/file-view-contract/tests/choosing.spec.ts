import {
  AS_TEXT,
  candidatesOf,
  chooseView,
  goOn,
  hasEnding,
  pickFor,
  pickKeysOf,
  readPicks,
  sameView,
  VIEW_KEY,
  viewKeysOf,
  writtenPicks,
  type Choosing,
  type OfferedView,
  type ViewName,
} from '@omne-harness/file-view-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

const own = (key: string, id: string, spare = false): OfferedView => ({
  key,
  id,
  by: 'official',
  official: true,
  spare,
})
const theirs = (key: string, id: string, by = `plugin:${id}`): OfferedView => ({
  key,
  id,
  by,
  official: false,
  spare: false,
})
const NOTHING = { picked: null, isText: true }

describe('the keys of a file', () => {
  it.each([
    ['报告.excalidraw.md', 'text/plain', ['name:报告.excalidraw.md', '.excalidraw.md', '.md']],
    ['src/Makefile', undefined, ['name:makefile']],
    ['.env', undefined, ['name:.env', '.env']],
    ['A.PNG', 'image/PNG; q=1', ['name:a.png', '.png']],
    ['v1.2 稿.tar.gz', undefined, ['name:v1.2 稿.tar.gz', '.tar.gz', '.gz']],
    ['odd.a b', undefined, ['name:odd.a b']],
  ])('%s of type %s goes from the whole name to the family of its type', (name, mediaType, due) => {
    const types = mediaType?.startsWith('image')
      ? ['type:image/png', 'type:image/*']
      : mediaType === undefined
        ? []
        : ['type:text/plain', 'type:text/*']
    expect(viewKeysOf({ name, mediaType })).toEqual([...due, ...types])
  })

  it('bytes of no known type give no key by their type', () => {
    expect(viewKeysOf({ name: 'x', mediaType: 'application/octet-stream' })).toEqual(['name:x'])
  })

  it('every key a file gives is one a plugin may write', () => {
    const written = new RegExp(VIEW_KEY, 'u')
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        fc.constantFrom('image/png', 'text/x-a+b'),
        (name, mediaType) => {
          const [, ...keys] = viewKeysOf({ name, mediaType })
          expect(keys.every(key => written.test(key))).toBe(true)
        },
      ),
    )
    for (const bad of ['md', '.', '.a b', 'type:image', 'type:*/*', 'name:', ''])
      expect(written.test(bad), bad).toBe(false)
  })
})

describe('what a file opens in', () => {
  const cells: readonly (readonly [
    string,
    readonly OfferedView[],
    ViewName | null,
    Choosing<OfferedView>,
  ])[] = [
    ['nothing offered, never picked', [], null, { kind: 'text', isPicked: false }],
    ['nothing offered, the text picked', [], AS_TEXT, { kind: 'text', isPicked: true }],
    [
      'an official one, never picked',
      [own('.a', 'own'), theirs('.a', 'x')],
      null,
      { kind: 'view', view: own('.a', 'own') },
    ],
    [
      'an official one, another picked',
      [own('.a', 'own'), theirs('.a', 'x')],
      theirs('.a', 'x'),
      { kind: 'view', view: theirs('.a', 'x') },
    ],
    [
      'an official one, a pick that is gone',
      [own('.a', 'own')],
      theirs('.a', 'x'),
      { kind: 'view', view: own('.a', 'own') },
    ],
    [
      'an official one and a spare',
      [own('.a', 'a', true), own('.a', 'b')],
      null,
      { kind: 'view', view: own('.a', 'b') },
    ],
    [
      'one of others, never picked',
      [theirs('.a', 'x')],
      null,
      { kind: 'view', view: theirs('.a', 'x') },
    ],
    [
      'one of others, the text picked',
      [theirs('.a', 'x')],
      AS_TEXT,
      { kind: 'text', isPicked: true },
    ],
    [
      'two of others, never picked',
      [theirs('.a', 'x'), theirs('.a', 'y')],
      null,
      { kind: 'ask', among: [theirs('.a', 'x'), theirs('.a', 'y')] },
    ],
    [
      'two of others, one picked',
      [theirs('.a', 'x'), theirs('.a', 'y')],
      theirs('.a', 'y'),
      { kind: 'view', view: theirs('.a', 'y') },
    ],
    [
      'one of others on the most specific key, an official one below',
      [theirs('.a.b', 'x'), own('.b', 'own')],
      null,
      { kind: 'view', view: theirs('.a.b', 'x') },
    ],
  ]
  it.each(cells)('%s', (_, candidates, picked, due) => {
    expect(chooseView(candidates, { picked, isText: true })).toEqual(due)
  })

  it('what is no text and nothing draws opens in nothing, whatever was picked', () => {
    expect(chooseView([], { picked: null, isText: false })).toEqual({ kind: 'none' })
    expect(chooseView([], { picked: AS_TEXT, isText: false })).toEqual({ kind: 'none' })
  })

  it('one party counts once with an id, on its most specific key; two parties are two', () => {
    const offered = [theirs('.b', 'x', 'p'), theirs('.a.b', 'x', 'p'), theirs('.b', 'x', 'q')]
    expect(candidatesOf(offered, ['.a.b', '.b'])).toEqual([
      theirs('.a.b', 'x', 'p'),
      theirs('.b', 'x', 'q'),
    ])
  })
})

const KEYS = ['.a.b', '.b', 'type:t/*']
const view = fc
  .record({
    key: fc.constantFrom(...KEYS),
    id: fc.constantFrom('x', 'y', 'text'),
    by: fc.constantFrom('official', 'plugin:p', 'plugin:q'),
    spare: fc.boolean(),
  })
  .map(each => ({
    ...each,
    official: each.by === 'official',
    spare: each.spare && each.by === 'official',
  }))
const offers = fc.uniqueArray(view, {
  selector: each => `${each.key} ${each.id} ${each.by}`,
  maxLength: 7,
})
const picks = fc.option(
  fc.record({
    by: fc.constantFrom('official', 'plugin:p', 'gone'),
    id: fc.constantFrom('x', 'y', 'text'),
  }),
)

type Choose = typeof chooseView
const orderCounts = (choose: Choose) =>
  fc.property(
    offers.chain(all =>
      fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length })),
    ),
    picks,
    ([all, shuffled], picked) => {
      const one = choose(candidatesOf(all, KEYS), { ...NOTHING, picked })
      return (
        JSON.stringify(one) ===
        JSON.stringify(choose(candidatesOf(shuffled, KEYS), { ...NOTHING, picked }))
      )
    },
  )

describe('FV-1 and FV-2 over any offer', () => {
  it('whoever came first changes nothing', () => {
    fc.assert(orderCounts(chooseView), { numRuns: 2000 })
  })

  it('a rule of first come first served breaks it', () => {
    const inOrder = (offered: readonly OfferedView[]) =>
      offered[0] === undefined
        ? ({ kind: 'none' } as const)
        : ({ kind: 'view', view: offered[0] } as const)
    const broken = fc.check(
      fc.property(
        offers.chain(all =>
          fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length })),
        ),
        ([all, shuffled]) => JSON.stringify(inOrder(all)) === JSON.stringify(inOrder(shuffled)),
      ),
    )
    expect(broken.failed).toBe(true)
  })

  it('with a candidate it opens or asks; with none there is the text, or nothing that is no text', () => {
    fc.assert(
      fc.property(offers, picks, fc.boolean(), (all, picked, isText) => {
        const candidates = candidatesOf(all, KEYS)
        const { kind } = chooseView(candidates, { picked, isText })
        if (candidates.length > 0) expect(kind).not.toBe('none')
        else expect(kind).toBe(isText ? 'text' : 'none')
      }),
      { numRuns: 2000 },
    )
  })

  it('what the person picked is what opens while it can be had, and nothing asks among one', () => {
    fc.assert(
      fc.property(offers, picks, (all, picked) => {
        const candidates = candidatesOf(all, KEYS)
        const chosen = chooseView(candidates, { picked, isText: true })
        const there = picked !== null && candidates.some(each => sameView(each, picked))
        if (there) expect(chosen.kind === 'view' && sameView(chosen.view, picked)).toBe(true)
        if (chosen.kind === 'ask') expect(chosen.among.length).toBeGreaterThan(1)
        if (chosen.kind === 'ask') expect(chosen.among.some(each => each.official)).toBe(false)
      }),
      { numRuns: 2000 },
    )
  })
})

describe('an open file when what is offered changes', () => {
  const x = theirs('.a', 'x')
  const y = theirs('.a', 'y')
  const given = (isDrafted: boolean, picked: ViewName | null = null) => ({
    picked,
    isText: true,
    isDrafted,
  })
  const text = { kind: 'text', isPicked: false } as const

  it('stays in the drawing it is in while that one is there, whatever else comes', () => {
    expect(goOn({ kind: 'view', view: x }, [own('.a', 'own'), x], given(false))).toEqual({
      now: { kind: 'view', view: x },
      offer: null,
    })
  })

  it('goes from the stand-in text to the drawing that came, at once', () => {
    expect(goOn(text, [x], given(false))).toEqual({ now: { kind: 'view', view: x }, offer: null })
  })

  it('with a draft it stays in the text and says what it could be drawn as', () => {
    expect(goOn(text, [x], given(true))).toEqual({ now: text, offer: x })
    expect(goOn(text, [], given(true))).toEqual({ now: text, offer: null })
  })

  it('text the person picked stays, draft or not, and nothing is offered', () => {
    const picked = { kind: 'text', isPicked: true } as const
    for (const isDrafted of [true, false])
      expect(goOn(picked, [x], given(isDrafted, AS_TEXT))).toEqual({ now: picked, offer: null })
  })

  it('a drawing that left gives way to what the file would open in', () => {
    expect(goOn({ kind: 'view', view: x }, [], given(true)).now).toEqual(text)
    expect(goOn({ kind: 'view', view: x }, [y], given(false)).now).toEqual({
      kind: 'view',
      view: y,
    })
    expect(goOn({ kind: 'view', view: x }, [], { ...given(false), isText: false }).now).toEqual({
      kind: 'none',
    })
  })

  it('a question is asked anew, and so is nothing', () => {
    expect(goOn({ kind: 'ask', among: [x, y] }, [x], given(false)).now).toEqual({
      kind: 'view',
      view: x,
    })
    expect(goOn({ kind: 'none' }, [x], { ...given(false), isText: false }).now).toEqual({
      kind: 'view',
      view: x,
    })
  })
})

describe('a pick is kept by the ending of the name', () => {
  it('under the most specific ending that is offered now, else under the last one, else the whole name', () => {
    const file = { name: 'a.excalidraw.md' }
    expect(pickKeysOf(file, new Set(['.excalidraw.md', '.md'])).kept).toBe('.excalidraw.md')
    expect(pickKeysOf(file, new Set(['.md'])).kept).toBe('.md')
    expect(pickKeysOf(file, new Set()).kept).toBe('.md')
    expect(pickKeysOf({ name: 'Makefile' }, new Set()).kept).toBe('name:makefile')
  })

  it('is read from the longest ending that has one; another kind of file has none', () => {
    const picked = { '.excalidraw.md': { by: 'p', id: 'x' }, '.md': AS_TEXT }
    const of = (name: string) => pickFor(picked, pickKeysOf({ name }, new Set()).sought)
    expect(of('a.excalidraw.md')).toEqual({ by: 'p', id: 'x' })
    expect(of('b.MD')).toEqual(AS_TEXT)
    expect(of('b.json')).toBeNull()
  })

  it('is read back as it was written; what cannot be read counts as none', () => {
    const picked = { '.a': { by: 'p', id: 'x' } }
    expect(readPicks(writtenPicks(picked))).toEqual(picked)
    for (const text of [null, '', '{', '[]', '{"format":"omne/file-views@2","picked":{}}'])
      expect(readPicks(text)).toEqual({})
    expect(readPicks('{"format":"omne/file-views@1","picked":{".a":{"by":1},".b":null}}')).toEqual(
      {},
    )
  })

  it('a name with an ending is told from one without', () => {
    expect(['a.b', '.env', 'Makefile'].map(hasEnding)).toEqual([true, true, false])
  })
})
