import { describe, expect, it } from 'vitest'
import { judgeTries, type Evidence, type Line } from '../src/index.ts'

const PERSON = 10
const OTHER = 20
const ms = (count: number) => count * 1e6
const awake = (skip: (at: number) => boolean = () => false): readonly Line[] =>
  ['windows', 'keyboard', 'main'].flatMap(of =>
    Array.from({ length: 100 }, (_, at) => ({ t: ms(at * 10), kind: 'awake', of })).filter(
      line => of !== 'keyboard' || !skip(line.t / 1e6),
    ),
  )
const seat: readonly Line[] = [
  {
    t: 0,
    kind: 'windows',
    windows: [
      [1, PERSON],
      [2, OTHER],
    ],
  },
  { t: 0, kind: 'front', pid: PERSON },
  { t: 0, kind: 'keyboard', pid: PERSON },
  { t: 0, kind: 'input-source', id: 'abc' },
  { t: 0, kind: 'pointer', x: 5, y: 5 },
  { t: 0, kind: 'pasteboard', count: 7 },
]
const evidence = (more: Partial<Evidence> = {}): Evidence => ({
  acts: [
    { t: ms(90), kind: 'ordered', n: 1 },
    { t: ms(100), kind: 'try', at: 0, covered: 0.5 },
    { t: ms(400), kind: 'tried', at: 0 },
    { t: ms(900), kind: 'watched' },
  ],
  witness: [...seat, ...awake()],
  subject: [
    { t: ms(95), kind: 'reset', n: 1, holds: { slider: 0.05 } },
    { t: ms(200), kind: 'state', holds: { slider: 0.4 } },
    { t: ms(300), kind: 'state', holds: { slider: 0.7 } },
    { t: ms(450), kind: 'state', holds: { slider: 0.05 } },
  ],
  window: [{ t: ms(152), kind: 'key', chars: 'a' }],
  typed: [
    { t: ms(150), kind: 'typed', chars: 'a' },
    { t: ms(250), kind: 'typed', chars: 's' },
  ],
  person: PERSON,
  ...more,
})

describe('judgeTries', () => {
  it('tells what the window held in the end, not that something moved, and which keys were lost meanwhile', () => {
    expect(judgeTries(evidence())).toMatchObject([
      {
        at: 0,
        covered: 0.5,
        before: { slider: 0.05 },
        after: { slider: 0.7 },
        keysLost: 1,
        seat: [],
        void: undefined,
      },
    ])
  })

  it('says nothing by a try one thread of the witness slept through', () => {
    const witness = [...seat, ...awake(at => at > 200 && at < 230)]
    expect(judgeTries(evidence({ witness }))).toMatchObject([
      { napMs: { windows: 10, keyboard: 30, main: 10 }, void: 'the witness slept for 30.0 ms' },
    ])
  })

  it('says nothing by a try whose window was not set back, and leaves out one that was cut short', () => {
    const [one] = judgeTries(
      evidence({ subject: [{ t: ms(80), kind: 'state', holds: { slider: 0.7 } }] }),
    )
    expect(one?.void).toBe('the window was not set back')
    const acts = evidence().acts.filter(line => line.kind !== 'tried')
    expect(judgeTries(evidence({ acts }))).toEqual([])
  })

  const more = (...lines: readonly Line[]) => evidence({ witness: [...seat, ...lines, ...awake()] })
  const front = (at: number, pid: number) => ({ t: ms(at), kind: 'front', pid })
  const answers = (at: number, yes: boolean) => ({ t: ms(at), kind: 'keyboard-answers', yes })

  it('puts a front that was taken after a try, and given back before the next, down to that try', () => {
    const { acts } = evidence()
    const next = [
      ...acts.filter(line => line.kind !== 'watched'),
      { t: ms(480), kind: 'ordered', n: 2 },
      { t: ms(500), kind: 'gave-back' },
      { t: ms(550), kind: 'try', at: 1, covered: 0.5 },
      { t: ms(700), kind: 'tried', at: 1 },
      { t: ms(900), kind: 'watched' },
    ]
    const subject = [
      ...evidence().subject,
      { t: ms(490), kind: 'reset', n: 2, holds: { slider: 0.05 } },
    ]
    const witness = [...seat, front(460, OTHER), front(510, PERSON), ...awake()]
    expect(judgeTries(evidence({ acts: next, subject, witness }))).toMatchObject([
      {
        until: ms(550),
        seat: [],
        late: [
          'after it, front: front went to 20',
          'while the next was set up, front: it had to be given back to the person',
        ],
        void: undefined,
      },
      { at: 1, seat: [], late: [], void: undefined },
    ])
  })

  it('looks after the last try too, at everything but the order of the windows, which is set back there', () => {
    const over = [
      [2, OTHER],
      [1, PERSON],
    ]
    const [one] = judgeTries(
      more(
        { t: ms(450), kind: 'windows', windows: over },
        { t: ms(800), kind: 'pasteboard', count: 8 },
      ),
    )
    expect(one).toMatchObject({
      seat: [],
      late: ['after it, pasteboard: pasteboard went from 7 to 8'],
    })
  })

  it('counts a key lost after the try, before the next one began', () => {
    const typed = [...evidence().typed, { t: ms(600), kind: 'typed', chars: 'd' }]
    expect(judgeTries(evidence({ typed }))).toMatchObject([{ keysLost: 2 }])
  })

  it('says nothing by a try nobody watched for long enough afterwards, or slept after', () => {
    const acts = evidence().acts.filter(line => line.kind !== 'watched')
    expect(judgeTries(evidence({ acts }))[0]?.void).toBe('nobody watched for long enough after it')
    const witness = [...seat, ...awake(at => at > 500 && at < 700)]
    expect(judgeTries(evidence({ witness }))[0]?.void).toBe(
      'the witness slept for 200.0 ms after it',
    )
  })

  it('says nothing by a try with one thread of the witness missing', () => {
    const witness = [...seat, ...awake().filter(line => line['of'] !== 'main')]
    expect(judgeTries(evidence({ witness }))[0]?.void).toBe(
      'no word that the witness was awake to the main',
    )
  })

  it.each([
    ['for a while in the middle', [answers(50, true), answers(200, false), answers(380, true)]],
    ['all the time', [answers(50, false)]],
    ['after it', [answers(50, true), answers(500, false)]],
  ])('says nothing by a try when the system would not say who has the keyboard: %s', (_, lines) => {
    expect(judgeTries(more(...lines))).toMatchObject([
      { unanswered: true, void: 'the system would not say who has the keyboard' },
    ])
    expect(judgeTries({ ...more(...lines), mayNotAnswer: true })).toMatchObject([
      { unanswered: true, void: undefined },
    ])
  })

  it('does not hold an answer that failed before the try against it', () => {
    expect(judgeTries(more(answers(20, false), answers(60, true)))).toMatchObject([
      { unanswered: false, void: undefined },
    ])
  })

  it.each(['front', 'keyboard'])(
    'says nothing by a try that began with the %s in other hands',
    part => {
      const taken = { t: ms(50), kind: part, pid: OTHER }
      const [one] = judgeTries(evidence({ witness: [...seat, taken, ...awake()] }))
      expect(one?.void).toBe(`the person did not have the ${part} to begin with`)
    },
  )

  it('does without the word on the keyboard only where the system may refuse it', () => {
    const witness = [...seat.filter(line => line.kind !== 'keyboard'), ...awake()]
    expect(judgeTries(evidence({ witness }))[0]?.void).toBe(
      'the witness never had a word on the keyboard',
    )
    expect(judgeTries(evidence({ witness, mayNotAnswer: true }))[0]?.void).toBeUndefined()
  })
})
