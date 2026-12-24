import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  judgeSeat,
  longestNaps,
  missedClaims,
  readLog,
  SEAT_PARTS,
  type Line,
  type SeatPart,
} from '../src/index.ts'

const PERSON = 10
const OTHER = 20
const ms = (count: number) => count * 1e6
const TO = ms(1000)

const START: readonly Line[] = [
  {
    t: 0,
    kind: 'windows',
    windows: [
      [1, PERSON],
      [2, OTHER],
      [3, 30],
    ],
  },
  { t: 0, kind: 'front', pid: PERSON },
  { t: 0, kind: 'keyboard', pid: PERSON },
  { t: 0, kind: 'input-source', id: 'abc' },
  { t: 0, kind: 'pointer', x: 5, y: 5 },
  { t: 0, kind: 'pasteboard', count: 7 },
]
const AWAKE: readonly Line[] = Array.from({ length: 21 }, (_, at) => ({
  t: ms(at * 50),
  kind: 'awake',
}))

const DISTURBED: Readonly<Record<SeatPart, Line>> = {
  order: {
    t: ms(400),
    kind: 'windows',
    windows: [
      [2, OTHER],
      [1, PERSON],
      [3, 30],
    ],
  },
  front: { t: ms(400), kind: 'front', pid: OTHER },
  keyboard: { t: ms(400), kind: 'keyboard', pid: OTHER },
  'input-source': { t: ms(400), kind: 'input-source', id: 'pinyin' },
  pointer: { t: ms(400), kind: 'pointer', x: 6, y: 5 },
  pasteboard: { t: ms(400), kind: 'pasteboard', count: 8 },
}

const judged = (more: readonly Line[], rest: Partial<Parameters<typeof judgeSeat>[0]> = {}) =>
  judgeSeat({ lines: [...START, ...AWAKE, ...more], person: PERSON, from: 0, to: TO, ...rest })

const orderOf = (...windows: readonly (readonly [number, number])[]) =>
  judged([{ t: ms(400), kind: 'windows', windows }]).disturbances

describe('judgeSeat', () => {
  it('finds nothing in a run where nothing changed, and says it was awake', () => {
    expect(judged([])).toEqual({ awake: true, blind: [], disturbances: [] })
  })

  it.each(SEAT_PARTS)('finds a change of the %s', part => {
    const { disturbances } = judged([DISTURBED[part]])
    expect(disturbances.map(found => [found.part, found.t, found.claimed])).toEqual([
      [part, ms(400), null],
    ])
  })

  it.each(SEAT_PARTS)('is not awake when it never had a word on the %s', part => {
    const kind = part === 'order' ? 'windows' : part
    const lines = [...START.filter(line => line.kind !== kind), ...AWAKE]
    expect(judgeSeat({ lines, person: PERSON, from: 0, to: TO }).awake).toBe(false)
  })

  it('names the process whose window came over the one of the person', () => {
    expect(orderOf([9, 40], [1, PERSON], [2, OTHER], [3, 30])).toMatchObject([{ by: 40 }])
    expect(orderOf([1, PERSON], [3, 30], [2, OTHER])).toMatchObject([{ by: 30 }])
  })

  it('leaves alone a window that only changes places with others of its own application', () => {
    const windows = (...all: readonly (readonly [number, number])[]) => all
    const seen = (at: number, all: ReturnType<typeof windows>) => ({
      t: ms(at),
      kind: 'windows',
      windows: all,
    })
    const first = seen(300, windows([1, PERSON], [2, OTHER], [3, 30], [4, 30]))
    const own = seen(400, windows([1, PERSON], [2, OTHER], [4, 30], [3, 30]))
    const others = seen(400, windows([1, PERSON], [4, 30], [2, OTHER], [3, 30]))
    const from = (...lines: readonly ReturnType<typeof seen>[]) =>
      judged(lines).disturbances.filter(({ t }) => t === ms(400))
    expect(from(first, own)).toEqual([])
    expect(from(first, others)).toMatchObject([{ by: 30 }])
  })

  it('leaves alone a window that opens behind the person and one that goes away', () => {
    expect(orderOf([1, PERSON], [9, 40], [2, OTHER], [3, 30])).toEqual([])
    expect(orderOf([1, PERSON], [3, 30])).toEqual([])
  })

  it.each([
    { bundle: 'com.apple.inputmethod.SCIM', path: '' },
    { bundle: '', path: '/System/Library/Input Methods/SCIM.app/Contents/PlugIns/One.appex/One' },
  ])(
    'leaves alone the candidates an input method shows over the person, and nobody else',
    named => {
      const application = { t: 0, kind: 'application', of: '40', pid: 40, ...named }
      const over = (...windows: readonly (readonly [number, number])[]) =>
        judged([application, { t: ms(400), kind: 'windows', windows }]).disturbances
      const rest = [
        [1, PERSON],
        [2, OTHER],
        [3, 30],
      ] as const
      expect(over([9, 40], ...rest)).toEqual([])
      expect(over([9, 40], [8, 41], ...rest)).toMatchObject([{ by: 41 }])
      expect(over([9, 40], [2, OTHER], [1, PERSON], [3, 30])).toMatchObject([{ by: OTHER }])
    },
  )

  it('counts coming back as a second change of a value, and as nothing when the holder is the person again', () => {
    const back = (kind: string, more: object) => ({ t: ms(500), kind, ...more })
    expect(judged([DISTURBED.pointer, back('pointer', { x: 5, y: 5 })]).disturbances).toHaveLength(
      2,
    )
    expect(judged([DISTURBED.front, back('front', { pid: PERSON })]).disturbances).toHaveLength(1)
  })

  it('takes the word of the window of the person when the witness saw nothing', () => {
    const window = [{ t: ms(300), kind: 'lost', part: 'keyboard' }]
    expect(judged([], { window }).disturbances).toMatchObject([
      { part: 'keyboard', t: ms(300), by: null },
    ])
  })

  it('puts a silence of the witness down as not seen', () => {
    const lines = [...START, ...AWAKE.filter(line => line.t < ms(300) || line.t > ms(600))]
    const verdict = judgeSeat({ lines, person: PERSON, from: 0, to: TO })
    expect(verdict).toMatchObject({ awake: false, blind: [{ from: ms(250), to: ms(650) }] })
  })

  it('is not awake when one of its threads was held up, however awake the others were', () => {
    const threads = ['windows', 'keyboard'].flatMap(of => AWAKE.map(line => ({ ...line, of })))
    const held = threads.filter(
      line => line.of === 'windows' || line.t < ms(300) || line.t > ms(600),
    )
    const of = (lines: readonly Line[]) =>
      judgeSeat({ lines: [...START, ...lines], person: PERSON, from: 0, to: TO }).awake
    expect([of(threads), of(held)]).toEqual([true, false])
    expect(longestNaps(held, 0, TO)).toEqual({ windows: 50, keyboard: 400 })
  })

  it('is blind to the end when the witness stopped early, and from the start when it came late', () => {
    const early = [...START, ...AWAKE.filter(line => line.t <= ms(500))]
    const late = [...START, ...AWAKE.filter(line => line.t >= ms(500))]
    expect(judgeSeat({ lines: early, person: PERSON, from: 0, to: TO }).awake).toBe(false)
    expect(judgeSeat({ lines: late, person: PERSON, from: 0, to: TO }).awake).toBe(false)
  })

  it('judges only between the two moments, by how things stood before', () => {
    const verdict = judged([DISTURBED.pointer], { from: ms(450) })
    expect(verdict.disturbances).toEqual([])
  })

  it('puts the name of a claim on what happened inside it, for its own part only', () => {
    const claims = [{ part: 'front', name: 'planted', from: ms(390), to: ms(410) }] as const
    const { disturbances } = judged([DISTURBED.front, DISTURBED.keyboard], { claims })
    expect(disturbances.map(found => found.claimed)).toEqual(['planted', null])
  })

  it('misses a claim that nothing answered', () => {
    const claims = SEAT_PARTS.map(part => ({ part, name: part, from: ms(390), to: ms(410) }))
    const verdict = judged([DISTURBED.pointer, DISTURBED.order], { claims })
    expect(missedClaims(verdict, claims).map(claim => claim.part)).toEqual([
      'front',
      'keyboard',
      'input-source',
      'pasteboard',
    ])
  })

  it('finds a window that overtook another, wherever it stood', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 12 }), fc.nat(), fc.nat(), (count, pick, land) => {
        const from = 1 + (pick % (count - 1))
        const to = land % from
        const order = Array.from({ length: count }, (_, at) => [
          at + 1,
          at === 0 ? PERSON : 50 + at,
        ])
        const moved = [...order]
        moved.splice(to, 0, ...moved.splice(from, 1))
        const lines = [
          ...START.filter(line => line.kind !== 'windows'),
          { t: 0, kind: 'windows', windows: order },
          ...AWAKE,
          { t: ms(400), kind: 'windows', windows: moved },
        ]
        const verdict = judgeSeat({ lines, person: PERSON, from: 0, to: TO })
        expect(verdict.disturbances).toMatchObject([{ part: 'order', by: 50 + from }])
      }),
    )
  })
})

describe('readLog', () => {
  it('reads a line each and refuses one without a moment', () => {
    expect(readLog('{"t":1,"kind":"awake"}\n')).toEqual([{ t: 1, kind: 'awake' }])
    expect(() => readLog('{"t":1,"kind":"awake"}\n{"kind":"awake"}\n')).toThrow('line 2')
  })
})
