// @module-tag slow
// The official loop live on held calls: the front opens the call, spawns one session that does the work and only
// passes things on. Each case drives one property of the model live-switch (docs/architecture/verification).
import { afterEach, describe, expect, it } from 'vitest'
import {
  answer,
  BACK_INSTRUCTIONS,
  delegation,
  endsAsked,
  modelSaid,
  give,
  MEMBER,
  settle,
  staffDouble,
  openFront,
  pickedUp,
  PREV,
  saysAsked,
  spoken,
  transcript,
  type Front,
} from './live-front-world.ts'
import type { W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const back = (front: Front) => front.staff.sessions[0] ?? 'no session'
const ended = (front: Front) => front.w.until(() => front.w.endedRuns().length === 1, 30_000)
const outcomes = (front: Front) => front.w.endedRuns().map(run => run.outcome)
// The outcomes of background calls the front's takes were fed, by how each call ended.
const outcomesTaken = (front: Front) =>
  front.landed.flatMap(entry =>
    entry.kind === 'fed' && entry.answer.kind === 'inline'
      ? (
          (entry.answer.value as { inputs?: { background?: { ended: string } }[] }).inputs ?? []
        ).flatMap(input =>
          input.background === undefined ? [] : [{ ended: input.background.ended }],
        )
      : [],
  )
const fromBack = (front: Front, text: string) => ({
  from: back(front),
  agent: 'coding',
  relation: 'child',
  text,
})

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

  it('answers the open call with the limit of one command its profile gives', async () => {
    const front = await openFront(worlds, 'limits', { command: '64' })
    await pickedUp(front)
    const opened = front.landed.flatMap(entry =>
      entry.kind === 'asked' && entry.target.kind === 'model' && entry.target.named === 'live'
        ? [entry.call]
        : [],
    )[0]
    const fed = front.landed.find(
      entry => entry.kind === 'fed' && entry.call === opened && entry.answer.kind === 'inline',
    )
    expect(fed).toEqual({
      kind: 'fed',
      call: opened,
      answer: {
        kind: 'inline',
        value: { ok: true, call: front.double.calls()[0]?.reference, limits: { command: 64 } },
      },
    })
  })

  it('TypedNeverDropped: what the member typed before the leg goes to the session spawned once the call opened', async () => {
    const front = await openFront(worlds, 'typed-first')
    await pickedUp(front, 'book a table for two')
    await front.w.until(() => spoken(front).length === 1, 30_000)
    expect(front.staff.log.map(args => args['command'])).toEqual(['dispatch', 'message'])
    expect(front.staff.params('message')).toEqual([
      { to: back(front), text: 'book a table for two' },
    ])
    expect(spoken(front)).toEqual([{ use: 'context', about: null, text: 'book a table for two' }])
  })

  it('TypedNeverDropped: when no call opens, the round fails with why and selects its loop back', async () => {
    const front = await openFront(worlds, 'typed-unopened', { refuses: true })
    await give(front.w, 'typed-1', MEMBER, 'book a table')
    await give(front.w, 'leg-1', 'live.leg', 'Call', {})
    await settle()
    front.ready()
    await ended(front)
    expect(outcomes(front)).toEqual(['failed'])
    expect(front.staff.log).toEqual([{ command: 'use', params: { name: PREV } }])
    expect(JSON.stringify(await front.w.runEnd(front.w.endedRuns()[0]!.run))).toContain(
      'The call did not open: no upstream answered',
    )
  })

  it('BackForked and BackConfig: it spawns once the call opened, before anything else, on the loop selected before, naming no definition, model or effort', async () => {
    const front = await openFront(worlds, 'spawned')
    await pickedUp(front, 'what is on today')
    expect(front.staff.log[0]).toEqual({
      command: 'dispatch',
      intent: 'spawn an agent',
      params: { mode: 'spawn', instruction: BACK_INSTRUCTIONS, loop: PREV },
    })
    expect(front.double.calls()).toHaveLength(1)
  })

  it('BackConfig: with nothing selected before, it spawns without a loop', async () => {
    const front = await openFront(worlds, 'spawned-plain', { prev: null })
    await pickedUp(front)
    expect(front.staff.params('dispatch')).toEqual([
      { mode: 'spawn', instruction: BACK_INSTRUCTIONS },
    ])
  })

  // The w2 world keeps a live call in the memory of one process, so the drive is not taken up by another here; that
  // the spawn happens once per call whatever the drive is follows from the graph (agent tests/live-graph.spec.ts).
  it('OneBack: three errands in one call go to the one session it spawned', async () => {
    const front = await openFront(worlds, 'one-back')
    const { double, staff } = front
    await pickedUp(front)
    for (const [seq, id] of [
      [1, 'd1'],
      [2, 'd2'],
      [3, 'd3'],
    ] as const) {
      await double.frames(0, [delegation(seq, id)])
      await front.w.until(() => staff.of('message').length === seq, 30_000)
    }
    expect(staff.of('dispatch')).toHaveLength(1)
    expect(staff.params('message')).toEqual(
      ['d1', 'd2', 'd3'].map(id => ({ to: back(front), text: id, id: `live-${id}` })),
    )
  })

  it('the spawn ending with its first run answered ready is taken by the front, said into no call and spawns no other', async () => {
    const spawned = Promise.withResolvers<void>()
    const front = await openFront(worlds, 'back-ready', {
      staff: staffDouble({ spawned: spawned.promise }),
    })
    await pickedUp(front)
    spawned.resolve()
    await settle()
    await front.double.frames(0, [delegation(1, 'd1')])
    await front.w.until(() => outcomesTaken(front).length === 1, 30_000)
    await front.w.until(() => front.staff.of('message').length === 1, 30_000)
    front.double.close(0)
    await ended(front)
    expect(outcomesTaken(front)).toEqual([{ ended: 'completed' }])
    expect(saysAsked(front.landed)).toEqual([])
    expect(front.staff.of('dispatch')).toHaveLength(1)
    expect(front.staff.params('message')).toEqual([{ to: back(front), text: 'd1', id: 'live-d1' }])
    expect(outcomes(front)).toEqual(['completed'])
  })

  it('BackKept and SelectionSettles: hanging up withdraws nothing; it selects the loop before back once and ends', async () => {
    const front = await openFront(worlds, 'kept')
    await pickedUp(front)
    await front.double.frames(0, [delegation(1, 'd1')])
    await front.w.until(() => front.staff.of('message').length === 1, 30_000)
    front.double.close(0)
    await ended(front)
    expect(front.staff.of('withdraw')).toEqual([])
    expect(front.staff.of('use')).toEqual([{ command: 'use', params: { name: PREV } }])
    expect(outcomes(front)).toEqual(['completed'])
  })

  it('HandedOnce: an errand goes with an identity its number gives, with the words said since; later words go without it', async () => {
    const front = await openFront(worlds, 'handed-once')
    const { double, staff } = front
    await pickedUp(front)
    await double.frames(0, [transcript(1, 'find a train to Bergen'), delegation(2, 'd1')])
    await front.w.until(() => staff.of('message').length === 1, 30_000)
    await double.frames(0, [transcript(3, 'in the morning')])
    await settle()
    await give(front.w, 'nudge-1', 'live.intake', '')
    await front.w.until(() => staff.of('message').length === 2, 30_000)
    expect(staff.params('message')).toEqual([
      { to: back(front), text: 'd1\nfind a train to Bergen', id: 'live-d1' },
      { to: back(front), text: 'd1\nin the morning' },
    ])
  })

  it('SaidOnlyWhileOpen: what the session says after the call ended is not said into any call', async () => {
    const front = await openFront(worlds, 'said-after')
    await pickedUp(front)
    const restored = Promise.withResolvers<void>()
    front.staff.gates.select = restored.promise
    front.double.close(0)
    await front.w.until(() => front.staff.of('use').length === 1, 30_000)
    await give(
      front.w,
      'back-1',
      'dispatch.message',
      'late',
      fromBack(front, 'speak d1\nthe train leaves at nine'),
    )
    restored.resolve()
    await ended(front)
    expect(saysAsked(front.landed)).toEqual([])
    expect(outcomes(front)).toEqual(['completed'])
  })

  it('IntakeOnlyInCall: an entry of an input source after the call ended is not said into any call', async () => {
    const front = await openFront(worlds, 'intake-after')
    await pickedUp(front)
    const restored = Promise.withResolvers<void>()
    front.staff.gates.select = restored.promise
    front.double.close(0)
    await front.w.until(() => front.staff.of('use').length === 1, 30_000)
    await give(front.w, 'intake-1', 'live.intake', 'The screen shows a map.')
    restored.resolve()
    await ended(front)
    expect(saysAsked(front.landed)).toEqual([])
    expect(outcomes(front)).toEqual(['completed'])
  })

  // Session takes no media block no processor measured, so the entry here is words only; the graph's own test
  // (agent tests/live-graph.spec.ts) holds that its references go to the session with it.
  it('IntakeBothSides: the text of an entry goes to the call, the whole entry to the session', async () => {
    const front = await openFront(worlds, 'intake-both')
    await pickedUp(front)
    await give(front.w, 'intake-1', 'live.intake', 'The screen shows a map.')
    await front.w.until(() => front.staff.of('message').length === 1, 30_000)
    expect(spoken(front)).toEqual([
      { use: 'context', about: null, text: 'The screen shows a map.' },
    ])
    expect(front.staff.params('message')).toEqual([
      { to: back(front), text: 'The screen shows a map.' },
    ])
  })
})

describe('the official loop live: what the session spawned says, and the rounds with no call to open (C205)', () => {
  it('says each use as the session marked it, and cuts a long speak into pieces within the limit', async () => {
    const front = await openFront(worlds, 'uses', { command: '5' })
    await pickedUp(front)
    await front.double.frames(0, [delegation(1, 'd1')])
    await front.w.until(() => front.staff.of('message').length === 1, 30_000)
    await give(
      front.w,
      'back-1',
      'dispatch.message',
      'progress',
      fromBack(front, 'context d1\nlooking'),
    )
    await give(front.w, 'back-2', 'dispatch.message', 'fix', fromBack(front, 'directive d1\nstop'))
    await give(front.w, 'back-3', 'dispatch.message', 'plain', fromBack(front, 'no mark here'))
    await give(
      front.w,
      'back-4',
      'dispatch.message',
      'result',
      fromBack(front, 'speak d1\nIt is booked. Seat four.'),
    )
    await front.w.until(() => spoken(front).length === 5, 30_000)
    expect(spoken(front)).toEqual([
      { use: 'context', about: 'd1', text: 'looking' },
      { use: 'directive', about: 'd1', text: 'stop' },
      { use: 'context', about: null, text: 'no mark here' },
      { use: 'speak', about: 'd1', text: 'It is booked.' },
      { use: 'speak', about: 'd1', text: 'Seat four.' },
    ])
  })

  it('does not say again what the call refused', async () => {
    const front = await openFront(worlds, 'refused-say')
    await pickedUp(front)
    const held = front.double.calls()[0]!
    held.phase = 'closing'
    await give(front.w, 'back-1', 'dispatch.message', 'result', fromBack(front, 'speak d1\nbooked'))
    await front.w.until(() => saysAsked(front.landed).length === 1, 30_000)
    await give(front.w, 'typed-2', MEMBER, 'and one more')
    await front.w.until(() => saysAsked(front.landed).length === 2, 30_000)
    expect(saysAsked(front.landed)).toEqual([
      { call: held.reference, use: 'speak', about: 'd1', content: 'booked' },
      { call: held.reference, use: 'context', about: null, content: 'and one more' },
    ])
    expect(spoken(front)).toEqual([])
  })

  it('hands what the member typed after the call ended and before the round ends to the session of that call', async () => {
    const front = await openFront(worlds, 'typed-after')
    await pickedUp(front)
    const restored = Promise.withResolvers<void>()
    front.staff.gates.select = restored.promise
    front.double.close(0)
    await front.w.until(() => front.staff.of('use').length === 1, 30_000)
    await give(front.w, 'typed-2', MEMBER, 'and the hotel too')
    await settle()
    restored.resolve()
    await ended(front)
    expect(front.staff.params('message')).toEqual([{ to: back(front), text: 'and the hotel too' }])
    expect(saysAsked(front.landed)).toEqual([])
    expect(outcomes(front)).toEqual(['completed'])
  })

  it('tells the call nothing can be done when no session could be spawned, and again at each errand; it spawns no other', async () => {
    const front = await openFront(worlds, 'no-spawn', { staff: staffDouble({ spawns: false }) })
    await pickedUp(front)
    await front.w.until(() => spoken(front).length === 1, 30_000)
    await front.double.frames(0, [delegation(1, 'd1')])
    await front.w.until(() => spoken(front).length === 2, 30_000)
    const line = 'Nothing can be done for the person during this call; say so when asked.'
    expect(spoken(front)).toEqual([
      { use: 'directive', about: null, text: line },
      { use: 'directive', about: 'd1', text: line },
    ])
    expect(front.staff.of('dispatch')).toHaveLength(1)
    expect(front.staff.of('message')).toEqual([])
  })

  it('SelectionSettles: with no leg to open it selects the loop before back and ends with a line saying why', async () => {
    const front = await openFront(worlds, 'no-leg')
    await give(front.w, 'back-1', 'dispatch.message', 'late', {
      from: 's-x',
      text: 'speak d1\nlate',
    })
    front.ready()
    await ended(front)
    expect(outcomes(front)).toEqual(['completed'])
    expect(front.staff.log).toEqual([{ command: 'use', params: { name: PREV } }])
    expect(JSON.stringify(await front.w.modelView())).toContain('No call came to open.')
  })

  it("SelectionSettles: with no leg and the member's words, it selects back and fails so the words go back", async () => {
    const front = await openFront(worlds, 'no-leg-typed')
    await give(front.w, 'typed-1', MEMBER, 'hello')
    await give(front.w, 'back-1', 'dispatch.message', 'late', { from: 's-x', text: 'late' })
    await settle()
    front.ready()
    await ended(front)
    expect(outcomes(front)).toEqual(['failed'])
    expect(front.staff.log).toEqual([{ command: 'use', params: { name: PREV } }])
  })

  it('SelectionSettles: a call refused at the point before it opens selects back too, saying why', async () => {
    const front = await openFront(worlds, 'vetoed', { vetoed: true })
    await give(front.w, 'leg-1', 'live.leg', 'Call', {})
    await settle()
    front.ready()
    await ended(front)
    expect(front.double.calls()).toEqual([])
    expect(front.staff.log).toEqual([{ command: 'use', params: { name: PREV } }])
    expect(JSON.stringify(await front.w.modelView())).toContain(
      'The call was refused before it opened: not now',
    )
  })

  it('SelectionSettles: when the selection before cannot be read it clears the selection, opens nothing and says so', async () => {
    const front = await openFront(worlds, 'unreadable', { prev: 'unreadable' })
    await give(front.w, 'leg-1', 'live.leg', 'Call', {})
    await settle()
    front.ready()
    await ended(front)
    expect(front.double.calls()).toEqual([])
    expect(front.staff.log).toEqual([{ command: 'clear', params: {} }])
    expect(JSON.stringify(await front.w.modelView())).toContain('cannot be read')
  })
})

// The person says goodbye: the call ends itself when both the caller's sentence and the model's next one pass the
// line, the person saying nothing else between; a delegation or another sentence of the person voids the first (C503).
const BYE = [transcript(1, 'okay, bye.'), answer(2, 'end_call', 'caller')]
const FAREWELL = [modelSaid(3, 'Bye, take care.'), answer(4, 'farewell', 'model')]
const errand = async (front: Front, seq: number, id: string, count: number) => {
  await front.double.frames(0, [delegation(seq, id)])
  await front.w.until(() => front.staff.of('message').length === count, 30_000)
}
const phase = (front: Front) => front.double.calls()[0]?.phase

describe('the official loop live: the person says goodbye (C503)', () => {
  it('asks the call to end once the model says goodbye after the person did, and selects back when it has ended; the session spawned is told nothing', async () => {
    const front = await openFront(worlds, 'goodbye')
    await pickedUp(front)
    await front.double.frames(0, [transcript(1, 'read note.txt'), delegation(2, 'd1')])
    await front.w.until(() => front.staff.of('message').length === 1, 30_000)
    const told = [...front.staff.log]
    await front.double.frames(0, [
      transcript(3, 'okay, bye.'),
      answer(4, 'end_call', 'caller', 0.97),
      modelSaid(5, 'Bye, take care.'),
      answer(6, 'farewell', 'model', 0.93),
    ])
    await front.w.until(() => endsAsked(front.landed) === 1, 30_000)
    expect(phase(front)).toBe('closing')
    await front.double.frames(0, [modelSaid(7, 'Bye!'), answer(8, 'farewell', 'model')])
    await settle()
    expect(endsAsked(front.landed)).toBe(1)
    front.double.close(0)
    await ended(front)
    expect(endsAsked(front.landed)).toBe(1)
    expect(front.staff.of('use')).toEqual([{ command: 'use', params: { name: PREV } }])
    expect(front.staff.log).toEqual([...told, { command: 'use', params: { name: PREV } }])
    expect(outcomes(front)).toEqual(['completed'])
  })

  it.each([
    ['only the person said goodbye', BYE],
    ['only the model said goodbye', FAREWELL.map((f, at) => ({ ...f, seq: at + 1 }))],
    [
      'the person said something else between',
      [
        ...BYE,
        transcript(3, 'wait, one more thing'),
        modelSaid(4, 'Sure.'),
        answer(5, 'farewell', 'model'),
      ],
    ],
    [
      'the model said goodbye first',
      [
        modelSaid(1, 'Bye.'),
        answer(2, 'farewell', 'model'),
        transcript(3, 'bye.'),
        answer(4, 'end_call', 'caller'),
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
      ...FAREWELL.map((f, at) => ({ ...f, seq: at + 4 })),
    ])
    await front.w.until(() => front.staff.of('message').length === 1, 30_000)
    await settle()
    expect(endsAsked(front.landed)).toBe(0)
    expect(phase(front)).toBe('open')
    expect(front.staff.params('message')).toEqual([
      { to: back(front), text: 'd1\nokay, bye.', id: 'live-d1' },
    ])
  })

  it('weighs no question it did not ask, nor an answer of the other side', async () => {
    const front = await openFront(worlds, 'other-questions')
    await pickedUp(front)
    await front.double.frames(0, [
      transcript(1, 'bye.'),
      answer(2, 'end_call', 'model'),
      answer(3, 'weather', 'caller'),
      ...FAREWELL.map((f, at) => ({ ...f, seq: at + 4 })),
    ])
    await settle()
    await errand(front, 6, 'd1', 1)
    expect(endsAsked(front.landed)).toBe(0)
  })
})
