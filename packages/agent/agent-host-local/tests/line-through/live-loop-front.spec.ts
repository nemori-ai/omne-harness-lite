// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LiveFrame } from '@omne-harness/model-contract'
import {
  answer,
  delegation,
  endsAsked,
  give,
  modelSaid,
  openFront,
  pickedUp,
  saysAsked,
  settle,
  spoken,
  transcript,
  type Front,
} from './live-front-world.ts'
import { cancelRun } from './loop-world.ts'
import type { W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const entry = (text: string, more: Readonly<Record<string, boolean>> = {}) => ({
  source: 'screen',
  text,
  carry: 1,
  ...more,
})
const ended = (front: Front) => front.w.until(() => front.w.endedRuns().length === 1, 30_000)
const outcomes = (front: Front) => front.w.endedRuns().map(run => run.outcome)
const phase = (front: Front) => front.double.calls()[0]?.phase
const errand = async (front: Front, seq: number, id: string, count: number) => {
  await front.double.frames(0, [delegation(seq, id)])
  await front.w.until(() => front.line.errands().length === count, 30_000)
}
/** What the session of the call says, as Live gives it to the front. */
const says = (front: Front, name: string, text: string, speak: boolean, settles: string[] = []) =>
  give(front.w, name, 'live.line', text, { speak, settles })

describe('the official loop live, the front of a call (C205)', () => {
  it('CallOnlyUnderLive: the call it opened has ended when its round ends', async () => {
    const front = await openFront(worlds, 'only-under-live')
    await pickedUp(front)
    front.double.close(0)
    await ended(front)
    expect(outcomes(front)).toEqual(['completed'])
    const opened = front.landed.flatMap(entry =>
      entry.kind === 'asked' && entry.target.kind === 'model' && entry.target.named === 'live'
        ? [entry.call]
        : [],
    )
    const settled = front.landed.flatMap(entry => (entry.kind === 'live-ended' ? [entry.call] : []))
    expect(settled).toEqual(opened)
    expect(opened).toHaveLength(1)
  })

  it('HeardOnce, HeardInOrder, WordsBeforeErrand (LV-15, LV-16): gives on each word as it comes, then the work, then how the call ended', async () => {
    const front = await openFront(worlds, 'heard')
    await pickedUp(front)
    await front.double.frames(0, [
      transcript(1, 'nice weather'),
      modelSaid(2, 'It is.'),
      answer(3, 'closes', 'caller', 0.01),
      transcript(4, 'now read note.txt', 700, 900),
      delegation(5, 'd1'),
    ])
    await front.w.until(() => front.line.errands().length === 1, 30_000)
    await front.double.frames(0, [transcript(6, 'the second one', 1000, 1200)])
    await front.w.until(() => front.line.words().length === 4, 30_000)
    front.double.close(0)
    await ended(front)
    const call = front.double.calls()[0]!
    const heard = front.line.all()
    expect(front.line.words()).toEqual([
      'nice weather',
      'It is.',
      'now read note.txt',
      'the second one',
    ])
    expect(heard.findIndex(item => item.kind === 'errand')).toBe(3)
    expect(heard.at(-1)).toMatchObject({
      kind: 'heard',
      said: { call: call.reference, ended: {} },
    })
    expect(front.line.errands()).toEqual([
      { kind: 'errand', id: 'd1', text: null, media: [], seq: 5 },
    ])
    expect([...front.line.calls]).toEqual([call.reference])
    const wakes = heard.map(item => (item.kind === 'heard' ? item.wake : null))
    expect(wakes).toEqual([false, false, false, null, true, true])
  })

  it('NothingSkipped (LV-15): while the side of the call is away it stays at the one thing, and goes on from there', async () => {
    const front = await openFront(worlds, 'line-away')
    await pickedUp(front)
    front.line.answers.away = 3
    await front.double.frames(0, [transcript(1, 'one'), delegation(2, 'd1')])
    await front.w.until(() => front.line.errands().length === 1, 30_000)
    expect(front.line.words()).toEqual(['one'])
    const asked = front.line.asked.map(item => item.kind)
    expect(asked).toEqual(['heard', 'heard', 'heard', 'heard', 'errand'])
  })

  it('a side that takes nothing any more does not hold the call: it still ends', async () => {
    const front = await openFront(worlds, 'line-refuses')
    await pickedUp(front)
    front.line.answers.refuses = true
    await front.double.frames(0, [transcript(1, 'one'), delegation(2, 'd1')])
    front.double.close(0)
    await ended(front)
    expect(outcomes(front)).toEqual(['completed'])
    expect(front.line.all()).toEqual([])
  })

  it('cancelled while the side of the call is away, it ends once the call has', async () => {
    const front = await openFront(worlds, 'line-away-cancel')
    await pickedUp(front)
    front.line.answers.away = Number.POSITIVE_INFINITY
    await front.double.frames(0, [transcript(1, 'one')])
    await front.w.until(() => front.line.asked.length > 0, 30_000)
    await cancelRun(front.w, 'cancel-away')
    await front.w.until(() => front.double.calls()[0]?.cancelled === true, 30_000)
    front.double.close(0)
    await ended(front)
    expect(outcomes(front)).toEqual(['cancelled'])
  })

  it('says an answer as the answer to the work the call handed over, and lets the call know the rest', async () => {
    const front = await openFront(worlds, 'answers')
    await pickedUp(front)
    await errand(front, 1, 'd1', 1)
    await says(front, 'doing', 'Looking at the file.', false)
    await says(front, 'answer', 'It has three lines.', true, ['d1'])
    await says(front, 'more', 'And one is empty.', true)
    await front.w.until(() => spoken(front).length === 3, 30_000)
    expect(spoken(front)).toEqual([
      { use: 'context', about: null, text: 'Looking at the file.' },
      { use: 'speak', about: 'd1', text: 'It has three lines.' },
      { use: 'speak', about: null, text: 'And one is empty.' },
    ])
    await front.double.frames(0, [transcript(2, 'thanks', 1000, 1100)])
    await front.w.until(() => front.line.words().length === 1, 30_000)
    expect(front.line.all().at(-1)).toMatchObject({ kind: 'heard', wake: false })
  })

  it('asks the call to end when it is told that the person hung up, and says nothing of that into it', async () => {
    const front = await openFront(worlds, 'hung-up')
    await pickedUp(front)
    await give(front.w, 'over', 'live.line', 'The person hung up.', { over: true })
    await front.w.until(() => endsAsked(front.landed) === 1, 30_000)
    expect(spoken(front)).toEqual([])
    front.double.close(0)
    await front.w.until(() => front.w.endedRuns().length === 1, 30_000)
    expect(front.line.all().at(-1)).toMatchObject({ kind: 'heard', said: { ended: {} } })
  })

  it('does not say again what the call refused', async () => {
    const front = await openFront(worlds, 'refused-say')
    await pickedUp(front)
    const held = front.double.calls()[0]!
    held.phase = 'closing'
    await says(front, 'one', 'booked', true)
    await says(front, 'two', 'and one more', false)
    await front.w.until(() => saysAsked(front.landed).length === 2, 30_000)
    expect(saysAsked(front.landed)).toEqual([
      { call: held.reference, use: 'speak', about: null, content: 'booked' },
      { call: held.reference, use: 'context', about: null, content: 'and one more' },
    ])
    expect(spoken(front)).toEqual([])
  })

  it('SaidOnlyWhileOpen and IntakeOnlyInCall (LV-9, LV-17): what comes after the call ended is said into no call', async () => {
    const front = await openFront(worlds, 'said-after')
    await pickedUp(front)
    front.line.answers.away = 2
    front.double.close(0)
    await front.w.until(() => front.line.asked.length > 0, 30_000)
    await says(front, 'late', 'the train leaves at nine', true)
    await give(front.w, 'intake-1', 'live.intake', 'A map.', entry('A map.'))
    await ended(front)
    expect(saysAsked(front.landed)).toEqual([])
    expect(outcomes(front)).toEqual(['completed'])
  })

  it('AG-67: the words of an entry go to the call and no work goes out; the next delegation carries them', async () => {
    const front = await openFront(worlds, 'intake-kept')
    await pickedUp(front)
    const text = 'The screen shows a map.'
    await give(front.w, 'intake-1', 'live.intake', text, entry(text))
    await front.w.until(() => spoken(front).length === 1, 30_000)
    expect(front.line.errands()).toEqual([])
    await errand(front, 1, 'd1', 1)
    expect(spoken(front)).toEqual([{ use: 'context', about: null, text }])
    expect(front.line.errands()).toEqual([{ kind: 'errand', id: 'd1', text, media: [], seq: 1 }])
  })

  it('AG-67: an entry that wakes goes out at once, with the entry kept before it', async () => {
    const front = await openFront(worlds, 'intake-wake')
    await pickedUp(front)
    await give(front.w, 'intake-1', 'live.intake', 'A map.', entry('A map.'))
    await front.w.until(() => spoken(front).length === 1, 30_000)
    const urges = entry('It is done.', { wake: true })
    await give(front.w, 'intake-2', 'live.intake', 'It is done.', urges)
    await front.w.until(() => front.line.errands().length === 1, 30_000)
    expect(spoken(front).map(one => one.text)).toEqual(['A map.', 'It is done.'])
    expect(front.line.errands()).toEqual([
      { kind: 'errand', id: 'shown0', text: 'It is done.\nA map.', media: [], seq: null },
    ])
  })
})

describe('the official loop live: the rounds with no call to open (C205)', () => {
  it('with no leg to open it ends with a line saying why', async () => {
    const front = await openFront(worlds, 'no-leg')
    await says(front, 'one', 'hello', true)
    await ended(front)
    expect(outcomes(front)).toEqual(['completed'])
    expect(front.double.calls()).toEqual([])
    expect(JSON.stringify(await front.w.modelView())).toContain('No call came to open.')
  })

  it.each([
    ['does not open', { refuses: true }, 'The call did not open: no upstream answered'],
    [
      'is refused at the point before it opens',
      { vetoed: true },
      'refused before it opened: not now',
    ],
  ] as const)('a call that %s ends the round, saying why', async (_case, options, why) => {
    const front = await openFront(worlds, `not-opened-${why.length}`, options)
    await give(front.w, 'leg-1', 'live.leg', 'Call', {})
    await ended(front)
    expect(outcomes(front)).toEqual(['completed'])
    expect(front.double.calls()).toEqual([])
    expect(front.line.all()).toEqual([])
    expect(JSON.stringify(await front.w.modelView())).toContain(why)
  })
})

const BYE = [transcript(1, 'okay, bye.'), answer(2, 'closes', 'caller')]
const LET_GO = [modelSaid(3, 'Bye, take care.'), answer(4, 'lets_go', 'model')]
const renumbered = (frames: readonly LiveFrame[]) =>
  frames.map((frame, at) => ({ ...frame, seq: at + 1 }) as LiveFrame)

describe('the official loop live: the person says goodbye (C503)', () => {
  it('asks the call to end once the model lets the person go after the person closed, not on a sentence that goes on, and ends when it has ended; every word went to the side of the call, and no work', async () => {
    const front = await openFront(worlds, 'goodbye')
    await pickedUp(front)
    await front.double.frames(0, [transcript(1, 'read note.txt'), delegation(2, 'd1')])
    await front.w.until(() => front.line.errands().length === 1, 30_000)
    await front.double.frames(0, [
      transcript(3, 'okay, bye.', 1000, 1300),
      answer(4, 'closes', 'caller', 0.97, [1000, 1300]),
      modelSaid(5, 'Sure.', 1300, 1500),
    ])
    await settle()
    expect(endsAsked(front.landed)).toBe(0)
    await front.double.frames(0, [
      modelSaid(6, 'Bye, take care.', 1600, 1900),
      answer(7, 'lets_go', 'model', 0.96, [1600, 1900]),
    ])
    await front.w.until(() => endsAsked(front.landed) === 1, 30_000)
    expect(phase(front)).toBe('closing')
    await front.double.frames(0, [
      modelSaid(8, 'Bye!', 2000, 2300),
      answer(9, 'lets_go', 'model', 1, [2000, 2300]),
    ])
    await settle()
    expect(endsAsked(front.landed)).toBe(1)
    front.double.close(0)
    await ended(front)
    expect(endsAsked(front.landed)).toBe(1)
    expect(front.line.errands().map(one => one.id)).toEqual(['d1'])
    expect(front.line.words()).toEqual([
      'read note.txt',
      'okay, bye.',
      'Sure.',
      'Bye, take care.',
      'Bye!',
    ])
    expect(outcomes(front)).toEqual(['completed'])
  })

  it.each([
    [
      'the model let go over the end of the person and its answer came first (call A of 503)',
      [
        transcript(1, '好的,就这样,挂了吧,再见。', 20600, 23000),
        modelSaid(2, '好,再见。', 21600, 22800),
        answer(3, 'lets_go', 'model', 1, [21600, 22800]),
        answer(4, 'closes', 'caller', 1, [20600, 23000]),
      ],
    ],
    [
      'the model began its goodbye before the person (call C of 503)',
      [
        modelSaid(1, '嗯,再见。', 3600, 4600),
        answer(2, 'lets_go', 'model', 1, [3600, 4600]),
        transcript(3, '再见', 3800, 4000),
        answer(4, 'closes', 'caller', 0.96, [3800, 4000]),
      ],
    ],
    [
      'the two overlap and the answer of the person came first',
      [
        transcript(1, 'bye.', 1000, 2000),
        answer(2, 'closes', 'caller', 1, [1000, 2000]),
        modelSaid(3, 'Bye.', 1500, 2500),
        answer(4, 'lets_go', 'model', 1, [1500, 2500]),
      ],
    ],
    [
      'the person took an offer to end with one word and the model let go',
      [
        modelSaid(1, '没别的事的话我先挂了?', 0, 900),
        transcript(2, '好', 1000, 1200),
        answer(3, 'closes', 'caller', 0.21, [1000, 1200]),
        modelSaid(4, '好的,再见。', 1300, 1800),
        answer(5, 'lets_go', 'model', 0.9, [1300, 1800]),
      ],
    ],
    [
      'Order 2: the person answered done to an offer and the model ratified at 0.72',
      [
        modelSaid(1, '还有别的事吗?', 0, 900),
        transcript(2, '没了', 1000, 1200),
        answer(3, 'done', 'caller', 0.95, [1000, 1200]),
        modelSaid(4, '好,那就这样。', 1300, 1800),
        answer(5, 'lets_go', 'model', 0.72, [1300, 1800]),
      ],
    ],
  ])('asks the call to end once when %s', async (name, frames) => {
    const front = await openFront(worlds, `ends-${String(name.length)}`)
    await pickedUp(front)
    await front.double.frames(0, frames)
    await front.w.until(() => endsAsked(front.landed) === 1, 30_000)
    expect(phase(front)).toBe('closing')
    expect(front.line.errands()).toEqual([])
  })

  it.each([
    ['only the person closed', BYE],
    ['only the model let go', renumbered(LET_GO)],
    [
      'the person picked an option with closing words and the model went on',
      [
        transcript(1, '那就古镇吧就这样', 0, 300),
        answer(2, 'closes', 'caller', 0.89, [0, 300]),
        modelSaid(3, '好啊。', 300, 500),
        modelSaid(4, '那你从哪个城市出发?', 600, 1200),
      ],
    ],
    [
      'the person said something else after closing',
      [
        ...BYE,
        transcript(3, 'wait, one more thing', 1000, 1500),
        modelSaid(4, 'Sure, bye.', 1200, 1600),
        answer(5, 'lets_go', 'model', 1, [1200, 1600]),
      ],
    ],
    [
      'the model had let go before the person began',
      [
        modelSaid(1, 'Bye.', 0, 300),
        answer(2, 'lets_go', 'model', 1, [0, 300]),
        transcript(3, 'bye.', 1000, 1300),
        answer(4, 'closes', 'caller', 1, [1000, 1300]),
      ],
    ],
    [
      'a guard passed for the sentence of the person',
      [
        transcript(1, 'bye, oh wait.', 0, 300),
        answer(2, 'later', 'caller', 0.95, [0, 300]),
        answer(3, 'closes', 'caller', 0.97, [0, 300]),
        modelSaid(4, 'Bye.', 300, 600),
        answer(5, 'lets_go', 'model', 1, [300, 600]),
      ],
    ],
    [
      'the model let go, then the person said a sentence that does not overlap it',
      [
        transcript(1, 'read it', 0, 500),
        modelSaid(2, 'Bye.', 400, 800),
        answer(3, 'lets_go', 'model', 1, [400, 800]),
        transcript(4, 'bye.', 2000, 2300),
        answer(5, 'closes', 'caller', 1, [2000, 2300]),
      ],
    ],
  ])('does not end the call when %s', async (_case, frames) => {
    const front = await openFront(worlds, `not-${frames.length}-${String(_case.length)}`)
    await pickedUp(front)
    await front.double.frames(0, frames)
    await settle()
    await errand(front, frames.length + 1, 'd1', 1)
    expect(endsAsked(front.landed)).toBe(0)
    expect(phase(front)).toBe('open')
  })

  it('does not end the call when a delegation came between; the delegation is handed as before', async () => {
    const front = await openFront(worlds, 'delegated-between')
    await pickedUp(front)
    await front.double.frames(0, [
      ...BYE,
      delegation(3, 'd1'),
      ...LET_GO.map((f, at) => ({ ...f, seq: at + 4 })),
    ])
    await front.w.until(() => front.line.errands().length === 1, 30_000)
    await settle()
    expect(endsAsked(front.landed)).toBe(0)
    expect(phase(front)).toBe('open')
    expect(front.line.words()).toEqual(['okay, bye.', 'Bye, take care.'])
  })

  it('does not end the call when a delegation came after the let-go of the model and before the answer of the person', async () => {
    const front = await openFront(worlds, 'delegated-before-answer')
    await pickedUp(front)
    await front.double.frames(0, [
      transcript(1, 'okay, bye.', 0, 300),
      modelSaid(2, 'Bye.', 300, 600),
      answer(3, 'lets_go', 'model', 1, [300, 600]),
      delegation(4, 'd1'),
      answer(5, 'closes', 'caller', 1, [0, 300]),
    ])
    await front.w.until(() => front.line.errands().length === 1, 30_000)
    await settle()
    expect(endsAsked(front.landed)).toBe(0)
    expect(phase(front)).toBe('open')
  })

  it('weighs no question it did not ask, nor an answer of the other side', async () => {
    const front = await openFront(worlds, 'other-questions')
    await pickedUp(front)
    await front.double.frames(0, [
      transcript(1, 'bye.'),
      answer(2, 'end_call', 'model'),
      answer(3, 'weather', 'caller'),
      answer(4, 'lets_go', 'caller'),
      answer(5, 'closes', 'model'),
      answer(6, 'farewell', 'model'),
    ])
    await settle()
    await errand(front, 7, 'd1', 1)
    expect(endsAsked(front.landed)).toBe(0)
  })

  it('vetoes a false preclose via judge_exchange and ratifies a genuine closing exchange below fast-path thresholds', async () => {
    const vetoFront = await openFront(worlds, 'judge-veto', {
      judge: () => ({
        choice: 'ongoing_task_or_substep',
        probabilities: {
          ongoing_task_or_substep: 0.96,
          hold_quote_or_aside: 0.01,
          call_closing_complete: 0.03,
        },
        hangNow: 0.02,
      }),
    })
    await pickedUp(vetoFront)
    await vetoFront.double.frames(0, [
      modelSaid(1, '你想去古镇还是海边?', 0, 800),
      transcript(2, '那就古镇吧就这样', 1000, 1400),
      answer(3, 'closes', 'caller', 0.89, [1000, 1400]),
      modelSaid(4, '好。', 1500, 1700),
      answer(5, 'lets_go', 'model', 0.95, [1500, 1700]),
    ])
    await vetoFront.w.until(() => vetoFront.judgedCalls.length === 1, 30_000)
    await settle()
    expect(endsAsked(vetoFront.landed)).toBe(0)
    expect(phase(vetoFront)).toBe('open')
    await errand(vetoFront, 6, 'd1', 1)

    const ratifyFront = await openFront(worlds, 'judge-ratify', {
      judge: () => ({
        choice: 'call_closing_complete',
        probabilities: {
          ongoing_task_or_substep: 0.02,
          hold_quote_or_aside: 0.01,
          call_closing_complete: 0.97,
        },
        hangNow: 0.94,
      }),
    })
    await pickedUp(ratifyFront)
    await ratifyFront.double.frames(0, [
      modelSaid(1, '好的,已经记下了。', 0, 800),
      transcript(2, '好嘞,先这样', 1000, 1400),
      answer(3, 'closes', 'caller', 0.35, [1000, 1400]),
      modelSaid(4, '嗯,祝你顺利。', 1500, 1900),
      answer(5, 'lets_go', 'model', 0.45, [1500, 1900]),
    ])
    await ratifyFront.w.until(() => endsAsked(ratifyFront.landed) === 1, 30_000)
    expect(ratifyFront.judgedCalls).toHaveLength(1)
    expect(phase(ratifyFront)).toBe('closing')
  })
})
