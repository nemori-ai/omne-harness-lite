import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ANY,
  compileQuery,
  createJudge,
  createJudges,
  documentRow,
  documentOf,
  MODEL_MARKER,
  kindMarker,
  judgeWith,
  planAdmits,
  type CompiledQuery,
  type GramPlan,
  type SearchQuery,
} from '../src/index.ts'
import { testEntry } from '../src/testing.ts'
import {
  ALPHABET,
  LIMITS,
  entryOf,
  literals,
  queryOf,
  random,
  randomText,
  regex,
} from './support.ts'

function compiled(query: SearchQuery): CompiledQuery {
  const answer = compileQuery(query, LIMITS)
  if (typeof answer === 'string') throw new Error(`refused: ${answer}`)
  return answer
}
const gram = (text: string): GramPlan => ({ kind: 'gram', gram: text })
const all = (...of: GramPlan[]): GramPlan => ({ kind: 'and', of })
const one = (...of: GramPlan[]): GramPlan => ({ kind: 'or', of })
const everyKind = [
  'message.user',
  'message.assistant',
  'message.tool',
  'message.system_reminder',
  'message.tool_internal',
  'message.compaction',
] as const
// With every kind named and any visibility there is no filter: the plan is the content plan.
const contentPlan = (content: SearchQuery['content']): GramPlan =>
  compiled(queryOf({ content, kinds: everyKind })).plan

describe('the plan of a query: what the index is asked for', () => {
  it.each([
    ['three code points', literals(['abc']), gram('abc')],
    ['more than three: every trigram', literals(['abcd']), all(gram('abc'), gram('bcd'))],
    ['folded, sensitive or not', literals(['ABc'], true), gram('abc')],
    [
      'two code points: left to the vocabulary of the index',
      literals(['受理']),
      { kind: 'short', prefix: '受理' },
    ],
    ['one code point: what begins with it', literals(['理']), { kind: 'short', prefix: '理' }],
    [
      'several literals: all of them',
      literals(['abc', '受理']),
      all(gram('abc'), { kind: 'short', prefix: '受理' }),
    ],
    [
      'a literal that cannot narrow drops out of a conjunction',
      literals(['abc', '\u0002']),
      gram('abc'),
    ],
    ['an astral code point counts as one', literals(['a😀b']), gram('a😀b')],
    [
      'a trigram with a reserved code point is not asked for',
      literals(['ab\u0002cde']),
      gram('cde'),
    ],
    [
      'a pattern with required literals',
      regex('受理.*预算'),
      all({ kind: 'short', prefix: '受理' }, { kind: 'short', prefix: '预算' }),
    ],
    [
      'an alternation',
      regex('(foo|bar)baz', true),
      all(one(gram('foo'), gram('bar')), gram('baz')),
    ],
    ['an alternation with a branch that cannot narrow', regex('(foo|.)baz', true), gram('baz')],
    [
      'a pattern without case: the literals of the sensitive one, folded',
      regex('Hello'),
      all(gram('hel'), gram('ell'), gram('llo')),
    ],
    ['a pattern with no literal', regex('[0-9]+\\s[0-9]+'), ANY],
    ['a pattern that sets its own case flag', regex('(?i)Hello', true), ANY],
  ] as const)('%s', (_label, content, plan) => {
    expect(contentPlan(content)).toEqual(plan)
  })

  it('keeps a bounded number of trigrams of a long literal, spread over it', () => {
    const long = Array.from({ length: 200 }, (_, at) => String.fromCodePoint(0x4e00 + at)).join('')
    const plan = contentPlan(literals([long]))
    if (plan.kind !== 'and') throw new Error(plan.kind)
    expect(plan.of).toHaveLength(LIMITS.maxGramsPerLiteral)
    const grams = plan.of.map(part => (part.kind === 'gram' ? part.gram : ''))
    expect(grams[0]).toBe(long.slice(0, 3))
    expect(long.indexOf(grams.at(-1)!)).toBeGreaterThan(150)
  })

  it('gives up narrowing by an alternation of too many branches', () => {
    // Each branch starts with its own code point: the engine factors a shared prefix out.
    const branches = Array.from({ length: LIMITS.maxAlternatives + 1 }, (_, at) =>
      String.fromCodePoint(0x4e00 + at).repeat(3),
    )
    expect(contentPlan(regex(branches.join('|'), true))).toEqual(ANY)
    expect(contentPlan(regex(branches.slice(1).join('|'), true)).kind).toBe('or')
  })

  it('flattens an alternation inside an alternation, and keeps exactly the trigrams the limit allows', () => {
    expect(contentPlan(regex('(foo|(bar|qux))baz', true))).toEqual(
      all(one(gram('foo'), gram('bar'), gram('qux')), gram('baz')),
    )
    const plan = contentPlan(literals(['abcdefghijklmnopqr']))
    if (plan.kind !== 'and') throw new Error(plan.kind)
    expect(plan.of).toHaveLength(LIMITS.maxGramsPerLiteral)
  })

  it('finds the first of several literals, and refuses a window only when both ends are given', () => {
    const query = compiled(queryOf({ content: literals(['aa', 'bb']) }))
    expect(query.matches('bb then aa')).toEqual({ start: 0, end: 2 })
    expect(typeof compileQuery(queryOf({ content: literals(['abc']), from: 9 }), LIMITS)).toBe(
      'object',
    )
    expect(typeof compileQuery(queryOf({ content: literals(['abc']), to: 0 }), LIMITS)).toBe(
      'object',
    )
    expect(contentPlan(regex('(foo|x)baz', true))).toEqual(
      all(one(gram('foo'), { kind: 'short', prefix: 'x' }), gram('baz')),
    )
  })

  it('adds the filters as markers: the kinds asked for, and model-readable only when asked', () => {
    const content = literals(['abc'])
    expect(compiled(queryOf({ content })).plan).toEqual(
      all(
        gram('abc'),
        one(
          gram(kindMarker('message.user')),
          gram(kindMarker('message.assistant')),
          gram(kindMarker('message.tool')),
          gram(kindMarker('message.system_reminder')),
        ),
      ),
    )
    expect(
      compiled(queryOf({ content, kinds: ['message.user'], modelReadable: 'only' })).plan,
    ).toEqual(all(gram('abc'), gram(kindMarker('message.user')), gram(MODEL_MARKER)))
    expect(compiled(queryOf({ content: regex('.'), kinds: everyKind })).plan).toEqual(ANY)
  })
})

describe('what a query is refused for', () => {
  it.each([
    ['no literal', queryOf({ content: literals([]) }), 'empty-literal'],
    ['an empty literal', queryOf({ content: literals(['abc', '']) }), 'empty-literal'],
    [
      'too many literals',
      queryOf({ content: literals(Array.from({ length: 9 }, () => 'abc')) }),
      'too-many-literals',
    ],
    ['a literal too long', queryOf({ content: literals(['a'.repeat(257)]) }), 'literal-too-long'],
    ['a pattern too long', queryOf({ content: regex('a'.repeat(513)) }), 'pattern-too-long'],
    ['a pattern that does not parse', queryOf({ content: regex('(') }), 'pattern-invalid'],
    ['a backreference', queryOf({ content: regex('(a)\\1') }), 'pattern-invalid'],
    ['a lookahead', queryOf({ content: regex('a(?=b)') }), 'pattern-invalid'],
    [
      'a pattern whose program is too large',
      queryOf({ content: regex('(abcdefghij){900}') }),
      'pattern-too-large',
    ],
    [
      'too many sessions',
      queryOf({
        content: literals(['abc']),
        scope: {
          kind: 'sessions',
          sessions: Array.from({ length: 65 }, (_, at) => `s${String(at)}`) as never,
        },
      }),
      'too-many-sessions',
    ],
    [
      'a kind that cannot be searched',
      queryOf({ content: literals(['abc']), kinds: ['message.delivered' as never] }),
      'kind-unknown',
    ],
    ...(
      [
        ['no session', []],
        ['two', ['s1', 's2']],
      ] as const
    ).map(
      ([label, sessions]) =>
        [
          `a session of the thread when ${label} is named`,
          queryOf({
            content: literals(['abc']),
            scope: { kind: 'sessions', sessions: sessions as never, segment: 1 },
          }),
          'segment-invalid',
        ] as const,
    ),
    ...[0, -1, 1.5].map(
      segment =>
        [
          `the session ${String(segment)} of a thread`,
          queryOf({
            content: literals(['abc']),
            scope: { kind: 'sessions', sessions: ['s1'] as never, segment },
          }),
          'segment-invalid',
        ] as const,
    ),
    [
      'a window that ends before it starts',
      queryOf({ content: literals(['abc']), from: 5, to: 4 }),
      'window-invalid',
    ],
    [
      'a window that is not a time',
      queryOf({ content: literals(['abc']), from: -1 }),
      'window-invalid',
    ],
    [
      'a part no message has',
      queryOf({ content: literals(['abc']), parts: ['words', 'title'] as never }),
      'part-unknown',
    ],
    [
      'a workspace with no name',
      queryOf({ content: literals(['abc']), workspace: '' }),
      'workspace-invalid',
    ],
  ] as const)('%s', (_label, query, refusal) => {
    expect(compileQuery(query, LIMITS)).toBe(refusal)
  })

  it('admits the largest of each: the limits are inclusive', () => {
    const sessions = Array.from({ length: 64 }, (_, at) => `s${String(at)}`) as never
    for (const query of [
      queryOf({ content: literals(Array.from({ length: 8 }, () => 'a'.repeat(256))) }),
      queryOf({ content: regex('a'.repeat(512)) }),
      queryOf({ content: literals(['abc']), scope: { kind: 'sessions', sessions } }),
      queryOf({ content: literals(['abc']), from: 4, to: 4 }),
    ])
      expect(typeof compileQuery(query, LIMITS)).toBe('object')
  })
})

describe('the match of a query in an entry', () => {
  const entry = entryOf('message.assistant', [
    { text: 'first Block' },
    { text: 'hidden NEEDLE', toModel: false },
    { text: 'the needle is here, needle' },
  ])
  const judged = (over: Parameters<typeof queryOf>[0], given = entry) => {
    const document = documentOf(given, () => 1)
    return document && judgeWith(compiled(queryOf(over)))(document)
  }
  const needle = literals(['needle'])
  const around = (over: Parameters<typeof queryOf>[0]) => judged(over)?.snippet ?? null

  it('is the first matching block and the first match in it: one hit for an entry', () => {
    expect(judged({ content: needle })).toEqual({
      kind: 'message.assistant',
      part: 'words',
      segment: 1,
      snippet: { before: 'hidden ', match: 'NEEDLE', after: '' },
    })
  })

  it('reads only what the model can read when asked to', () => {
    expect(around({ content: needle, modelReadable: 'only' })).toMatchObject({ before: 'the ' })
    expect(around({ content: literals(['hidden']), modelReadable: 'only' })).toBeNull()
  })

  it('tells case apart only when asked to', () => {
    expect(around({ content: literals(['NEEDLE'], true) })).toMatchObject({ before: 'hidden ' })
    expect(around({ content: literals(['Needle'], true) })).toBeNull()
    expect(around({ content: regex('NEEDLE$', true) })).toMatchObject({ before: 'hidden ' })
    expect(around({ content: regex('needle$') })).toMatchObject({ match: 'NEEDLE' })
  })

  it('wants every literal in one block, and no match across two blocks', () => {
    expect(around({ content: literals(['the', 'here']) })).toMatchObject({ match: 'the' })
    expect(around({ content: literals(['first', 'here']) })).toBeNull()
    expect(around({ content: regex('Block.*hidden') })).toBeNull()
  })

  it('hits only the kinds asked for; the default leaves out summaries and tool-internal messages', () => {
    const internal = entryOf('message.tool_internal', [{ text: 'needle' }])
    expect(judged({ content: needle }, internal)).toBeNull()
    expect(judged({ content: needle, kinds: ['message.tool_internal'] }, internal)?.kind).toBe(
      'message.tool_internal',
    )
    expect(judged({ content: needle, kinds: ['message.user'] })).toBeNull()
    const delivered = entryOf('message.delivered', [{ text: 'needle' }])
    expect(judged({ content: needle }, delivered)).toBeNull()
  })
})

describe('the plan against the match (SH-1)', () => {
  const PATTERNS = [
    'ab',
    'a.b',
    '(ab|ba)a',
    'a+b',
    '[ab]{2}中',
    '受理.*文',
    's',
    'K',
    'a?b?',
    'σ',
    '\\bab',
    's+k',
    '理预',
    '(受理|预算)中文',
  ]

  it('admits every document of an entry the query matches: the index never hides a hit', () => {
    const seed = 1119
    const rng = random(seed)
    let matched = 0
    for (let round = 0; round < 8000; round += 1) {
      const caseSensitive = rng.next() < 0.5
      const content =
        rng.next() < 0.5
          ? literals(
              Array.from({ length: 1 + rng.below(2) }, () => randomText(rng, 4) || 'a'),
              caseSensitive,
            )
          : regex(rng.pick(PATTERNS), caseSensitive)
      const query = compiled(
        queryOf({
          content,
          kinds: rng.next() < 0.5 ? [] : [rng.pick(everyKind)],
          parts: rng.next() < 0.5 ? [] : [rng.pick(['words', 'thinking'])],
          modelReadable: rng.pick(['only', 'any']),
        }),
      )
      const entry = entryOf(
        rng.pick(everyKind),
        Array.from({ length: 1 + rng.below(3) }, () => ({
          kind: rng.pick(['text', 'thinking']),
          text: randomText(rng, 10),
          toModel: rng.next() < 0.6,
        })),
      )
      const document = documentOf(entry, () => 1)
      if (document === null || judgeWith(query)(document) === null) continue
      matched += 1
      const row = documentRow(document)
      expect(
        planAdmits(query.plan, row),
        `seed ${String(seed)} round ${String(round)}: ${JSON.stringify({ content, plan: query.plan, row })}`,
      ).toBe(true)
    }
    expect(matched).toBeGreaterThan(250)
  })

  it('has case orbits and reserved code points among what it tries', () => {
    expect(ALPHABET).toEqual(expect.arrayContaining(['ſ', 'K', 'ς', '\u0002']))
  })
})

describe('the regular expression engine', () => {
  it('answers a pattern that makes a backtracking engine explode, in time linear in the text', () => {
    const query = compiled(queryOf({ content: regex('(a+)+$', true) }))
    const started = performance.now()
    expect(query.matches(`${'a'.repeat(200_000)}b`)).toBeNull()
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('is imported by one source file only', () => {
    const src = fileURLToPath(new URL('../src/', import.meta.url))
    const importers = readdirSync(src).filter(file =>
      /from 're2js'/u.test(readFileSync(src + file, 'utf8')),
    )
    expect(importers).toEqual(['regex.ts'])
  })

  it('still gives the required literals of a pattern: an upgrade that drops them shows here', () => {
    expect(contentPlan(regex('needle[0-9]', true))).not.toEqual(ANY)
  })
})

describe('a judge built from the spec of a compiled query', () => {
  const entry = (kind: string, text: string, toModel = true, segment = 1) =>
    documentOf(testEntry({ kind, blocks: [{ text, toModel }] }, '1', '1'), () => segment)!
  const specOf = (over: Partial<SearchQuery> & Pick<SearchQuery, 'content'>) => {
    const compiled = compileQuery(queryOf(over), LIMITS)
    if (typeof compiled === 'string') throw new Error(compiled)
    // The spec crosses a thread as plain data.
    return JSON.parse(JSON.stringify(compiled.spec)) as typeof compiled.spec
  }
  const literal = (text: string) =>
    ({ kind: 'literals', all: [text], caseSensitive: false }) as const

  it('gives the verdict the search gives: the kind and the text around the match, or null', () => {
    const judge = createJudge(specOf({ content: literal('Needle') }))
    if (judge === null) throw new Error('no judge')
    expect(judge(entry('message.user', 'a NEEDLE in the hay', true, 3))).toEqual({
      kind: 'message.user',
      part: 'words',
      segment: 3,
      snippet: { before: 'a ', match: 'NEEDLE', after: ' in the hay' },
    })
    expect(judge(entry('message.user', 'nothing'))).toBeNull()
  })

  it('keeps the kinds and the visibility of the query', () => {
    const mine = createJudge(specOf({ content: literal('needle'), kinds: ['message.user'] }))!
    expect(mine(entry('message.assistant', 'needle'))).toBeNull()
    expect(mine(entry('message.user', 'needle'))).not.toBeNull()
    const readable = createJudge(specOf({ content: literal('needle'), modelReadable: 'only' }))!
    expect(readable(entry('message.user', 'needle', false))).toBeNull()
    const any = createJudge(specOf({ content: literal('needle'), modelReadable: 'any' }))!
    expect(any(entry('message.user', 'needle', false))).not.toBeNull()
  })

  it('keeps to the parts asked for, and tells which part the match stands in (SH-7)', () => {
    const blocks = [
      { kind: 'thinking', text: 'maybe a needle' },
      { kind: 'tool_call', name: 'Shell', arguments: { script: 'grep "needle" hay' } },
      { text: 'found the needle' },
    ]
    const document = documentOf(
      testEntry({ kind: 'message.assistant', blocks }, '1', '1'),
      () => 1,
    )!
    const partOf = (parts: SearchQuery['parts'], text = 'needle') =>
      createJudge(specOf({ content: literal(text), parts }))!(document)?.part ?? null
    expect(partOf([])).toBe('thinking')
    expect(partOf(['words'])).toBe('words')
    expect(partOf(['call'])).toBe('call')
    expect(partOf(['words', 'call'])).toBe('call')
    expect(partOf([], 'grep "needle" hay')).toBe('call')
    expect(partOf(['words', 'thinking'], 'grep "needle" hay')).toBeNull()
  })

  it('finds a full-width text by its half-width form and the other way round, where it was written (C2)', () => {
    const found = (text: string, word: string, caseSensitive = false) =>
      createJudge(specOf({ content: { kind: 'literals', all: [word], caseSensitive } }))!(
        entry('message.user', text),
      )?.snippet ?? null
    expect(found('版本ＡＰＩ　ｖ２！好', 'api v2!')).toEqual({
      before: '版本',
      match: 'ＡＰＩ　ｖ２！',
      after: '好',
    })
    expect(found('the api v2', 'ＡＰＩ')).toMatchObject({ match: 'api' })
    expect(found('ＡＰＩ', 'API', true)).toBeNull()
    expect(found('ＡＰＩ', 'ＡＰＩ', true)).toMatchObject({ match: 'ＡＰＩ' })
  })

  it('leaves out what is of another session of the thread, whatever it says', () => {
    const scope = { kind: 'sessions', sessions: ['s1'] as never, segment: 2 } as const
    const judge = createJudge(specOf({ content: literal('needle'), scope }))!
    expect(judge(entry('message.user', 'needle'))).toBeNull()
    expect(judge(entry('message.user', 'needle', true, 2))).toMatchObject({ segment: 2 })
  })

  it('judges a pattern as the query does, case and all', () => {
    const content = { kind: 'regex', pattern: 'ne+dle\\d', caseSensitive: true } as const
    const judge = createJudge(specOf({ content }))!
    expect(judge(entry('message.user', 'a neeedle7'))?.snippet.match).toBe('neeedle7')
    expect(judge(entry('message.user', 'a NEEDLE7'))).toBeNull()
  })

  it('is made once for the last few specs asked for, and refuses one no query compiles to', () => {
    const judgeOf = createJudges(2)
    const [one, two, three] = ['one', 'two', 'three'].map(text =>
      specOf({ content: literal(text) }),
    )
    const first = judgeOf(one!)
    expect(judgeOf({ ...one! })).toBe(first)
    expect(first(entry('message.user', 'one'))?.snippet.match).toBe('one')
    const second = judgeOf(two!)
    expect(judgeOf(one!)).toBe(first)
    judgeOf(three!)
    expect(judgeOf(two!)).toBe(second)
    expect(judgeOf(one!)).not.toBe(first)
    const none = { kind: 'literals', all: [], caseSensitive: false } as const
    expect(() => judgeOf({ ...one!, content: none })).toThrow('invalid input')
  })

  it('is null for a spec no query compiles to', () => {
    const spec = specOf({ content: literal('needle') })
    expect(
      createJudge({ ...spec, content: { kind: 'regex', pattern: '(', caseSensitive: true } }),
    ).toBeNull()
    expect(
      createJudge({ ...spec, content: { kind: 'literals', all: [], caseSensitive: false } }),
    ).toBeNull()
  })
})
