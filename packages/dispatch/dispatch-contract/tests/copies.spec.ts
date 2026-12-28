import { describe, expect, it } from 'vitest'
import {
  cameIn,
  copiesDropped,
  dispatchRequestSchema,
  landedEnd,
  landingText,
  mayHaveLanded,
  namingRefusal,
  shortNameSchema,
  stopConfirmed,
  transition,
  type Dispatch,
  type DispatchEvent,
  type Isolation,
  type Landing,
  type LandingNow,
  type WorkNow,
} from '@omne-harness/dispatch-contract'
import { AT, dispatchIn, PENDING } from './cells.ts'

const ROOT = {
  at: 'main',
  name: 'shop',
  workspace: 'wsp_1',
  instance: 'wsi_1',
  directory: '/src/shop',
  writable: true,
}
const LAID = {
  kind: 'laid',
  roots: [{ at: 'main', source: '/src/shop', root: '/copies/1', copy: 'wsi_c1' }],
  place: 'in the copy',
} as const
const isolation = (change: Partial<Isolation> = {}): Isolation => ({
  roots: [ROOT],
  without: [],
  notes: [],
  copies: LAID,
  kept: null,
  ...change,
})
const NONE = { count: 0, first: [] }
const landing = (kind: Landing['kind'], change: Partial<Landing> = {}): Landing => ({
  kind,
  reason: null,
  parts: [],
  ...change,
})
const part = {
  source: '/src/shop',
  copy: 'wsi_c1',
  landed: { count: 2, first: ['a.ts', 'b.ts'] },
  left: NONE,
  checked: { kind: 'passed', command: 'pnpm test' },
} as const
const inCopies = (state: Dispatch['state'], change: Partial<Isolation> = {}, over = {}) => ({
  ...dispatchIn(state),
  isolation: isolation(change),
  ...over,
})
const after = (dispatch: Dispatch, event: DispatchEvent): Dispatch => {
  const result = transition(dispatch, event, AT)
  if (result.kind !== 'changed') throw new Error(result.kind)
  return result.next
}

describe('the end of work in copies, over what landing answers and how the work stands', () => {
  const WORKS: Readonly<Record<WorkNow['kind'], WorkNow>> = {
    going: { kind: 'going' },
    between: { kind: 'between' },
    ended: { kind: 'ended', reply: 'the last reply' },
    failed: { kind: 'failed', detail: 'no answer' },
    cancelled: { kind: 'cancelled', detail: 'stopped' },
  }
  const ANSWERED: Readonly<Record<LandingNow['kind'], LandingNow>> = {
    landing: { kind: 'landing' },
    landed: landing('landed'),
    'no-changes': landing('no-changes'),
    'sent-back': landing('sent-back'),
    stopped: landing('stopped'),
    'put-off': landing('put-off'),
    open: landing('open'),
    unknown: landing('unknown'),
  }
  const KEPT = [null, 'the report kept'] as const
  /** `-`: it goes on. Else the state the dispatch comes to. */
  const cell = (work: WorkNow['kind'], answer: LandingNow['kind'], kept: string | null) => {
    if (work === 'going' || answer === 'landing') return '-'
    if (work === 'between') return kept === null ? '-' : 'reported'
    return work === 'ended' ? 'reported' : 'failed'
  }

  for (const [name, work] of Object.entries(WORKS))
    for (const answer of Object.values(ANSWERED))
      for (const kept of KEPT)
        it(`${name}, ${answer.kind}, ${kept === null ? 'no report' : 'a report kept'}: ${cell(work.kind, answer.kind, kept)}`, () => {
          const dispatch = inCopies('started', { kept })
          const event = mayHaveLanded(work, { kept }) ? landedEnd(work, answer) : null
          const expected = cell(work.kind, answer.kind, kept)
          if (event === null) return expect(expected).toBe('-')
          const next = after(dispatch, event)
          expect(next.state).toBe(expected)
          expect(next.landing).toEqual(answer)
          expect(next.delivery).toEqual(PENDING)
          if (expected === 'reported')
            expect(next.report).toEqual(
              kept === null
                ? { text: 'the last reply', origin: 'final-reply' }
                : { text: kept, origin: 'report' },
            )
          else expect(next.isolation?.kept).toBe(kept)
        })
})

describe('a report handed over from a copy', () => {
  it('is only kept, a later one takes its place, and the same one again changes nothing', () => {
    const first = after(inCopies('started'), { kind: 'report', text: 'first' })
    expect([first.state, first.report, first.isolation?.kept]).toEqual(['started', null, 'first'])
    expect(transition(first, { kind: 'report', text: 'first' }, AT)).toEqual({ kind: 'recalled' })
    expect(after(first, { kind: 'report', text: 'second' }).isolation?.kept).toBe('second')
  })

  it('is held to the declared shape before it is kept', () => {
    const shape = {
      type: 'object',
      properties: { n: { type: 'integer' } },
      required: ['n'],
      additionalProperties: false,
    } as const
    const asked = inCopies('started', {}, { shape })
    expect(transition(asked, { kind: 'report', text: 'words' }, AT)).toMatchObject({
      kind: 'refused',
      reason: 'unfit',
    })
    expect(after(asked, { kind: 'report', text: '{"n":1}' }).isolation?.kept).toBe('{"n":1}')
    const ended = { kind: 'run-ended', reply: 'words', landing: landing('landed') } as const
    expect(after(asked, ended)).toMatchObject({
      state: 'failed',
      failure: { cause: 'report-unfit' },
      landing: { kind: 'landed' },
    })
  })
})

describe('the copies of a dispatch', () => {
  const laid = { kind: 'copies-laid', roots: LAID.roots, place: LAID.place } as const

  it('are on record before the session is made, once', () => {
    const next = after(inCopies('accepted', { copies: { kind: 'unlaid' } }), laid)
    expect([next.state, next.isolation?.copies]).toEqual(['accepted', LAID])
    expect(transition(next, laid, AT)).toEqual({ kind: 'recalled' })
    expect(transition(dispatchIn('accepted'), laid, AT)).toMatchObject({ kind: 'refused' })
  })

  it.each<[string, DispatchEvent, string]>([
    [
      'they were refused',
      { kind: 'session-failed', cause: 'copies-not-laid', detail: 'full' },
      'failed',
    ],
    ['the session was refused', { kind: 'session-failed', detail: 'no model' }, 'failed'],
  ])('are to be discarded when no session works in them: %s', (_name, event, state) => {
    for (const copies of [{ kind: 'unlaid' }, LAID] as const) {
      const next = after(inCopies('accepted', { copies }), event)
      expect([next.state, next.isolation?.copies, next.delivery]).toEqual([
        state,
        { kind: 'dropping' },
        PENDING,
      ])
      const dropped = copiesDropped(next, AT)
      expect(dropped?.isolation?.copies).toEqual({ kind: 'dropped' })
      expect(copiesDropped(dropped!, AT)).toBeNull()
    }
  })

  it.each<[string, DispatchEvent]>([
    ['it was withdrawn', { kind: 'withdraw', by: 'dispatcher' }],
    ['the dispatching work was archived', { kind: 'dispatcher-archived' }],
  ])('are to be discarded once it is known that no session works in them: %s', (_name, event) => {
    const dropping = {
      state: 'withdrawn',
      stop: 'not-needed',
      isolation: { copies: { kind: 'dropping' } },
      delivery: PENDING,
    }
    const unlaid = inCopies('accepted', { copies: { kind: 'unlaid' } })
    expect(after(unlaid, event)).toMatchObject(dropping)
    const asked = after(inCopies('accepted'), event)
    expect([asked.stop, asked.isolation?.copies, asked.delivery]).toEqual([
      'start-not-known',
      LAID,
      null,
    ])
    expect(after(asked, { kind: 'session-failed', detail: 'never made' })).toMatchObject(dropping)
    const found = after(asked, { kind: 'session-created' })
    expect([found.stop, found.isolation?.copies, found.delivery]).toEqual(['requested', LAID, null])
  })

  it('stay once a session worked in them, however its work ended', () => {
    for (const event of [
      { kind: 'withdraw', by: 'dispatcher' },
      { kind: 'dispatcher-archived' },
      { kind: 'run-failed', detail: 'x', landing: landing('open') },
    ] as const)
      expect(after(inCopies('started'), event).isolation?.copies).toEqual(LAID)
  })

  it('that were refused are told to the call alone, not to the person', () => {
    const refused = { kind: 'session-failed', cause: 'copies-not-laid', detail: 'full' } as const
    expect(after(inCopies('accepted'), refused).notice).toBeNull()
    expect(after(inCopies('accepted'), { kind: 'session-failed', detail: 'x' }).notice).toBe(
      'pending',
    )
  })
})

describe('work in copies that is withdrawn', () => {
  it('has its outcome only with what had come into the source, once it stopped', () => {
    const withdrawn = after(inCopies('started'), { kind: 'withdraw', by: 'dispatcher' })
    expect([withdrawn.stop, withdrawn.delivery]).toEqual(['requested', null])
    const came = landing('stopped', { reason: 'called away', parts: [part] })
    const settled = stopConfirmed(withdrawn, { done: [], stopped: [] }, AT, came)
    expect(settled).toMatchObject({ stop: 'confirmed', landing: came, delivery: PENDING })
  })

  it('that shares the place of the dispatcher has its outcome at once', () => {
    const withdrawn = after(dispatchIn('started'), { kind: 'withdraw', by: 'dispatcher' })
    expect(withdrawn.delivery).toEqual(PENDING)
    const delivered = { ...withdrawn, delivery: { kind: 'wait-closed' } } as const
    expect(stopConfirmed(delivered, { done: [], stopped: [] }, AT)?.delivery).toEqual({
      kind: 'wait-closed',
    })
  })
})

describe('the name of a dispatched work', () => {
  const ASK = { mode: 'delegate', agent: 'helper', instruction: 'x', call: 'c' } as const
  const fits = (over: object) => dispatchRequestSchema.safeParse({ ...ASK, ...over }).success

  it('is a line of at most twelve characters, and work in copies has one', () => {
    for (const name of ['运费', '一二三四五六七八九十甲乙', 'free ship'])
      expect(shortNameSchema.safeParse(name).success).toBe(true)
    for (const name of ['', ' 运费', '一二三四五六七八九十甲乙丙', '运\n费'])
      expect(shortNameSchema.safeParse(name).success).toBe(false)
    expect(fits({ isolated: true })).toBe(false)
    expect(fits({ isolated: true, name: '运费' })).toBe(true)
    expect(fits({ name: '运费' })).toBe(true)
    expect(fits({ mode: 'handoff', isolated: true, name: '运费' })).toBe(false)
    expect(fits({ mode: 'handoff', name: '运费' })).toBe(true)
  })

  const HERE = { mode: 'delegate', name: '运费', place: 'shop' } as const
  const open = (change: Partial<Dispatch>) => ({
    ...dispatchIn('started'),
    place: 'shop',
    ...change,
  })

  it('is taken once among the open works in copies', () => {
    const other = open({ name: '运费', isolation: isolation() })
    expect(namingRefusal(HERE, 'own', [other])).toBe('name-taken')
    expect(namingRefusal(HERE, 'own', [{ ...other, name: '优惠券' }])).toBeNull()
    expect(namingRefusal(HERE, 'own', [open({ name: '运费' })])).toBeNull()
    expect(namingRefusal(HERE, 'shared', [other])).toBeNull()
  })

  it('alone does not say whether to share a place where other work is open', () => {
    expect(namingRefusal(HERE, 'unsaid', [open({})])).toBe('isolation-unsaid')
    expect(namingRefusal(HERE, 'unsaid', [open({ isolation: isolation() })])).toBe(
      'isolation-unsaid',
    )
    expect(namingRefusal(HERE, 'unsaid', [])).toBeNull()
    expect(namingRefusal(HERE, 'unsaid', [open({ place: 'docs' })])).toBeNull()
    expect(namingRefusal(HERE, 'shared', [open({})])).toBeNull()
    expect(namingRefusal({ ...HERE, name: null }, 'unsaid', [open({})])).toBeNull()
    expect(namingRefusal({ ...HERE, mode: 'handoff' }, 'unsaid', [open({})])).toBeNull()
  })
})

describe('what became of the changes, in words', () => {
  it('names what is in each source, how it was checked, and what is left in the copy', () => {
    const left = { count: 12, first: ['c.ts', 'd.ts'] }
    const checked = { kind: 'unchecked', reason: 'the command did not start' } as const
    const text = landingText(
      landing('stopped', {
        reason: 'cart.ts overlaps with 优惠券 at line 9',
        parts: [
          { ...part, left, checked },
          { ...part, source: '/src/docs', copy: 'wsi_c2', landed: NONE, left: part.landed },
        ],
      }),
    )
    expect(text).toBe(
      [
        'Its changes were not taken into the source: cart.ts overlaps with 优惠券 at line 9. Only some of its files are there.',
        '- In /src/shop: 2 files: a.ts, b.ts. Not checked: the command did not start Still only in the copy wsi_c1: 12 files: c.ts, d.ts, and 10 more.',
        '- In /src/docs: nothing of it is there. Still only in the copy wsi_c2: 2 files: a.ts, b.ts.',
      ].join('\n'),
    )
  })

  it('says that what is left in a copy cannot be read, and not that nothing is', () => {
    const text = landingText(landing('unknown', { parts: [{ ...part, left: null }] }))
    expect(text).toContain('What is still only in the copy wsi_c1 cannot be read.')
  })

  it.each<[Landing, string, string]>([
    [landing('landed', { parts: [part] }), 'all', 'Its changes are in the source.'],
    [landing('no-changes'), 'all', 'It changed no file.'],
    [
      landing('put-off', { reason: 'the port is not chosen' }),
      'none',
      'Its changes were not taken into the source, because its agent said not yet: the port is not chosen.',
    ],
    [landing('open'), 'none', 'Its changes are not in the source.'],
    [
      landing('unknown', { reason: 'the copy cannot be read: no index', parts: [part] }),
      'unknown',
      'Whether all of its changes are in the source is not known: the copy cannot be read: no index.',
    ],
    [
      landing('stopped', { reason: 'cart.ts is read only', parts: [part] }),
      'some',
      'Its changes were not taken into the source: cart.ts is read only. Only some of its files are there.',
    ],
  ])('says of %j how much came in', (of, came, first) => {
    expect(cameIn(of)).toBe(came)
    expect(landingText(of).split('\n')[0]).toBe(first)
  })
})

it('has nothing to discard when it never had copies', () => {
  expect(copiesDropped(dispatchIn('failed'), AT)).toBeNull()
})
