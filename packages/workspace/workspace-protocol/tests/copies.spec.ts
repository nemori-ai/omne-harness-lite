import { describe, expect, it } from 'vitest'
import { workspaceProtocol } from '@omne-harness/workspace-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = workspaceProtocol
const at = { tenant, workspace: 'wsp_1' }
const files = { count: 2, first: ['src/cart.ts', '运费.md'] }
const named = { kind: 'named', landing: 'lnd_1', name: '优惠券' }
const another = { kind: 'another-participant' }
const clash = {
  path: 'src/cart.ts',
  how: 'same-lines',
  lines: [9, 30],
  with: [named, another],
  inCopy: 'both',
}
const REWORKS = [
  { kind: 'clashing', count: 1, clashes: [clash, { ...clash, how: 'whole-file', lines: [] }] },
  { kind: 'markers-left', files },
  { kind: 'still-changing', files },
  { kind: 'brought-in', files, by: [] },
  { kind: 'check-failed', command: 'npm test', brief: null, said: 'not ok 7' },
  { kind: 'unchecked', command: 'npm test', reason: 'not permitted' },
  { kind: 'settings-unreadable', file: '.omne/workspace.json', reason: 'line 1' },
]
const cannot = { count: 1, files: [{ path: 'a.ts', why: 'read-only' }] }
const STOPS = [
  ...['source-gone', 'source-away', 'copy-gone', 'copy-away', 'unsupported', 'round-failed'].map(
    kind => ({ kind, reason: 'gone' }),
  ),
  ...['not-permitted', 'source-keeps-changing', 'out-of-time', 'round-cancelled'].map(kind => ({
    kind,
  })),
  { kind: 'other-branch', now: 'main', was: null },
  { kind: 'under-way', what: 'rebase' },
  { kind: 'cannot-write', ...cannot },
  { kind: 'copy-cannot-take', ...cannot },
  { kind: 'no-room', missingBytes: null },
  ...REWORKS.map(rework => ({ kind: 'given-up', rework })),
]
const landed = { landing: 'lnd_1', isOut: false }
const STAGES = [
  ...['building', 'taking-in', 'writing'].map(kind => ({ kind })),
  { kind: 'working', notYet: null },
  { kind: 'working', notYet: '等接口定下来' },
  { kind: 'waiting', ahead: 0 },
  { kind: 'checking', command: 'npm test', sinceMs: 5 },
  ...REWORKS.map(why => ({ kind: 'rework', why, timesSentBack: 1, isPartly: false })),
  ...STOPS.map(why => ({ kind: 'stopped', why, isPartly: true })),
  { kind: 'done', landed },
  { kind: 'done', landed: null },
  { kind: 'closed', as: { why: 'all-landed' }, landed, keptUntilMs: 9 },
  {
    kind: 'closed',
    as: { why: 'discarded', repositoriesNotKept: files },
    landed: null,
    keptUntilMs: 9,
  },
  {
    kind: 'closed',
    as: { why: 'not-built', reason: 'no room' },
    landed: null,
    keptUntilMs: 9,
  },
]
const ofCopy = { copy: 'wsc_1', source: 'wsi_1', startedAtMs: 1, changedAtMs: 2 }
const own = {
  kind: 'own',
  ...ofCopy,
  name: '运费',
  directory: '/copies/wsc_1',
  stage: STAGES[3],
  session: { session: 'ses_2', dispatchedBy: 'ses_1', callId: 'call_1', isArchived: false },
  marks: [
    { kind: 'took', atMs: 3, files, by: [named], notTaken: [clash] },
    { kind: 'sent-back', atMs: 4, why: 'clashing' },
    { kind: 'landed', atMs: 5, landing: 'lnd_1' },
  ],
}
const theirs = { ...another, ...ofCopy, stage: 'rework', keptUntilMs: null, mayDiscard: true }
const listed = { copies: [own, theirs], next: null, support: { kind: 'supported' } }
const knot = {
  kind: 'entangled',
  toward: 'out',
  with: [named],
  places: [{ path: 'src/cart.ts', lines: [9] }],
  moved: { count: 0, first: [] },
}
const STANDINGS = [
  { kind: 'in', untilMs: 9 },
  { kind: 'in', untilMs: null },
  { kind: 'out', atMs: 3, untilMs: 9 },
  { kind: 'going', toward: 'in', waitsFor: another },
  { kind: 'going', toward: 'out', waitsFor: null },
  { ...knot, sorting: { kind: 'asked', session: 'ses_1' } },
  { ...knot, sorting: { kind: 'nobody' } },
  { ...knot, sorting: { kind: 'sorted', session: 'ses_1', atMs: 4, landing: null } },
  { ...knot, sorting: { kind: 'not-sorted', session: 'ses_1', reason: 'stopped' } },
]
const ofLanding = {
  landing: 'lnd_1',
  source: 'wsi_1',
  atMs: 3,
  files,
  isPartly: false,
  standing: STANDINGS[0],
}
const ownLanding = {
  kind: 'own',
  ...ofLanding,
  copy: 'wsc_1',
  name: '优惠券',
  about: '',
  checked: { kind: 'passed', command: 'npm test' },
  commits: 0,
  aside: [{ path: 'src/cart.ts', overwritten: 'ovw_1' }],
}
const theirLanding = { ...another, ...ofLanding, checked: 'no-check', mayUndo: false }

describe('the copies of a workspace', () => {
  const { body, outcomes } = operations['list-copies']

  it('are asked for by workspace, of one source or of all, page by page', () => {
    expectRoundTrip(body, at)
    expectRoundTrip(body, { ...at, source: 'wsi_1', after: 'wsc_1', limit: 20 })
    expect(readSample(body, { tenant }).ok).toBe(false)
  })

  it.each(STAGES)('tell where a line of work is: $kind', stage => {
    expectRoundTrip(outcomes.succeeded, { ...listed, copies: [{ ...own, stage }] })
  })

  it('tell of one of another tenant no name, no session and no reason', () => {
    expectRoundTrip(outcomes.succeeded, listed)
    for (const more of [{ name: '运费' }, { session: null }, { stage: STAGES[7] }])
      expect([
        more,
        readSample(outcomes.succeeded, { ...listed, copies: [{ ...theirs, ...more }] }).ok,
      ]).toEqual([more, false])
  })

  it('tell that this machine lays none out, and why', () => {
    const support = { kind: 'unsupported', reason: 'git is too old' }
    expectRoundTrip(outcomes.succeeded, { copies: [], next: null, support })
  })
})

describe('one copy looked at', () => {
  const { body, outcomes } = operations['look-at-copy']
  const place = { path: 'src/cart.ts', how: 'same-lines', with: [named], inCopy: 'both' }
  const piece = { line: 9, lines: ['return sum'], more: 0 }

  it('tells what is not in the source yet, and the two sides of each place that clashes', () => {
    expectRoundTrip(body, { ...at, copy: 'wsc_1' })
    const left = {
      kind: 'read',
      count: 4,
      files: [
        ...['added', 'changed', 'removed'].map(how => ({ how, path: `${how}.ts` })),
        { how: 'renamed', from: 'old.ts', path: 'new.ts' },
      ],
    }
    const places = [
      { ...place, sides: { own: piece, theirs: { ...piece, lines: [], more: 3 } } },
      { ...place, how: 'whole-file', sides: null },
    ]
    expectRoundTrip(outcomes.succeeded, { copy: own, left, repositories: files, places })
  })

  it('says that it cannot be read, which is not that nothing is left', () => {
    const left = { kind: 'unread', reason: 'the copy is not there' }
    expectRoundTrip(outcomes.succeeded, { copy: own, left, repositories: files, places: [] })
  })
})

describe('what landed in a source', () => {
  const { 'list-landings': list, 'read-landing': one, 'read-landed-file': file } = operations

  it('is asked for by source, the next page by where the last one ended', () => {
    expectRoundTrip(list.body, { ...at, source: 'wsi_1' })
    expectRoundTrip(list.body, { ...at, source: 'wsi_1', after: 7, limit: 20 })
    expect(readSample(list.body, at).ok).toBe(false)
  })

  it.each(STANDINGS)('tells how each stands now: $kind', standing => {
    const landings = [
      { ...ownLanding, standing },
      { ...theirLanding, standing },
    ]
    expectRoundTrip(list.outcomes.succeeded, { landings, next: 7 })
  })

  it('tells of one of another tenant neither what it was about nor what was run', () => {
    for (const more of [{ about: '' }, { checked: ownLanding.checked }, { name: '税' }]) {
      const landings = [{ ...theirLanding, ...more }]
      expect([more, readSample(list.outcomes.succeeded, { landings, next: null }).ok]).toEqual([
        more,
        false,
      ])
    }
  })

  it('tells of one landing the files it changed, and what became of each place that clashed', () => {
    expectRoundTrip(one.body, { ...at, landing: 'lnd_1' })
    expectRoundTrip(one.outcomes.succeeded, {
      landing: ownLanding,
      count: 1,
      files: [{ how: 'changed', path: 'src/cart.ts' }],
      settled: [{ path: 'src/cart.ts', with: [named], now: { line: 9, lines: ['a'], more: 0 } }],
    })
  })

  it('gives a file of it as it was before and after, part by part', () => {
    const asked = { ...at, landing: 'lnd_1', path: 'src/cart.ts', side: 'before' }
    expectRoundTrip(file.body, asked)
    expectRoundTrip(file.body, { ...asked, side: 'after', from: 3, limit: 9 })
    expect(readSample(file.body, { ...asked, side: 'now' }).ok).toBe(false)
    const part = { kind: 'file', version: 'v1', bytes: 3, from: 0, part: 'YWJj' }
    for (const each of [part, { kind: 'link', to: '../x' }, { kind: 'absent' }])
      expectRoundTrip(file.outcomes.succeeded, each)
    for (const what of ['path', 'contents']) expectRoundTrip(file.outcomes['not-found'], { what })
  })
})

describe('what a person does about them', () => {
  const REFUSED = {
    'undo-landing': ['kept-no-more', 'going', 'entangled'],
    'redo-landing': ['kept-no-more', 'going', 'entangled'],
    'sort-out-landing': ['not-entangled', 'no-session'],
    'discard-copy': ['being-written', 'partly-in-source'],
    'bring-back-copy': ['expired', 'not-built', 'source-gone'],
    'continue-copy': ['closed', 'not-built', 'landing', 'no-session', 'not-in-copy'],
  } as const
  const ON: Readonly<Record<keyof typeof REFUSED, object>> = {
    'undo-landing': { landing: 'lnd_1' },
    'redo-landing': { landing: 'lnd_1' },
    'sort-out-landing': { landing: 'lnd_1', session: 'ses_9' },
    'discard-copy': { copy: 'wsc_1' },
    'bring-back-copy': { copy: 'wsc_1' },
    'continue-copy': { copy: 'wsc_1', session: 'ses_9' },
  }
  const names = Object.keys(REFUSED) as (keyof typeof REFUSED)[]

  it.each(names)('%s names itself, and its query takes the same body', name => {
    const body = { ...at, ...ON[name], operation: 'op-1' }
    for (const each of [name, `query-${name}`] as const) {
      expectRoundTrip(operations[each].body, body)
      expect(readSample(operations[each].body, { ...body, operation: '' }).ok).toBe(false)
      expect(readSample(operations[each].body, { ...at, operation: 'op-1' }).ok).toBe(false)
    }
  })

  it.each(names)('%s is refused for reasons that can be told apart', name => {
    const { invalid, conflict } = operations[name].outcomes
    for (const reason of ['invalid-request', ...REFUSED[name]]) expectRoundTrip(invalid, { reason })
    expect(readSample(invalid, { reason: 'other' }).ok).toBe(false)
    expectRoundTrip(conflict, {})
  })

  it('answers of a discarded copy what is in the source already, and until when it comes back', () => {
    for (const inSource of [null, files])
      expectRoundTrip(operations['discard-copy'].outcomes.succeeded, { inSource, keptUntilMs: 9 })
    for (const room of [
      { what: 'disk', missingBytes: 4096 },
      { what: 'copies', most: 12 },
    ])
      expectRoundTrip(operations['bring-back-copy'].outcomes.limited, room)
  })
})

it('an observer of the copies hears that something changed, and in which source when that is known', () => {
  const { open, frame } = observations['observe-copies']
  expectRoundTrip(open, at)
  expectRoundTrip(frame, { kind: 'changed' })
  expectRoundTrip(frame, { kind: 'changed', source: 'wsi_1' })
})
