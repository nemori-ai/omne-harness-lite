import { describe, expect, it } from 'vitest'
import {
  EMPTY,
  stepped,
  type Answer,
  type Effect,
  type LendState,
  type ObserveEvent,
  type Registry,
} from '../src/main/observe-lend.ts'

const L = 'lend-1'
const OTHER = 'lend-2'

/** Walks the events from an empty registry; answers the registry and what the last event answered. */
function walk(...events: readonly ObserveEvent[]): Readonly<{
  registry: Registry
  answer: Answer
  effects: readonly Effect[]
  all: readonly Effect[]
}> {
  let registry = EMPTY
  let answer: Answer = { kind: 'nothing-happens' }
  let effects: readonly Effect[] = []
  const all: Effect[] = []
  for (const event of events) {
    const step = stepped(registry, event)
    registry = step.registry
    answer = step.answer
    effects = step.effects
    all.push(...step.effects)
  }
  return { registry, answer, effects, all }
}

const asks = (lend = L, permitted = true): ObserveEvent => ({ kind: 'page-asks', lend, permitted })
const picks = (lend = L, target: 'there' | 'gone' = 'there'): ObserveEvent => ({
  kind: 'person-picks',
  lend,
  target,
})
const drawn = (lend = L): ObserveEvent => ({ kind: 'mark-drawn', lend })
const wants = (lend = L): ObserveEvent => ({ kind: 'page-wants-frame', lend })
const back = (generation: number, lend = L): ObserveEvent => ({
  kind: 'shot-back',
  lend,
  generation,
})

/** The three ways in: a lend waiting for the person, one being watched, one with its mark up. */
const CHOOSING = [asks()] as const
const WATCHING = [...CHOOSING, picks()] as const
const MARKED = [...WATCHING, drawn()] as const

describe('the lend registry: a request, the person picking, and the mark', () => {
  it('a request with the permission builds one lend that waits for the person; without it, nothing is built', () => {
    const yes = walk(asks())
    expect(yes.answer).toEqual({ kind: 'choosing' })
    expect(yes.registry.get(L)).toEqual({ kind: 'choosing' })
    expect(yes.effects).toEqual([])
    const no = walk(asks(L, false))
    expect(no.answer).toEqual({ kind: 'cannot', why: 'no-permission' })
    expect(no.registry.size).toBe(0)
  })

  it('a request always builds a new one: a request on a lend that is here is refused', () => {
    expect(walk(...CHOOSING, asks()).answer).toEqual({ kind: 'cannot', why: 'already-here' })
    expect(walk(...MARKED, asks()).answer).toEqual({ kind: 'cannot', why: 'already-here' })
  })

  it('the person picking a target that is there puts the mark up and watches', () => {
    const picked = walk(...WATCHING)
    expect(picked.answer).toEqual({ kind: 'watching' })
    expect(picked.effects).toEqual([{ kind: 'mark', lend: L }])
    expect(picked.registry.get(L)).toEqual({
      kind: 'watching',
      generation: 0,
      marked: false,
      inflight: false,
    })
  })

  it('the person picking a target that has gone ends the lend, and no mark is put up', () => {
    const picked = walk(...CHOOSING, picks(L, 'gone'))
    expect(picked.answer).toEqual({ kind: 'ended', why: 'target-gone' })
    expect(picked.effects).toEqual([])
  })

  it('the person cancelling ends the lend; cancelling anywhere else does nothing', () => {
    expect(walk(...CHOOSING, { kind: 'person-cancels', lend: L }).answer).toEqual({
      kind: 'ended',
      why: 'person-did-not-pick',
    })
    expect(walk(...MARKED, { kind: 'person-cancels', lend: L }).answer).toEqual({
      kind: 'nothing-happens',
    })
  })
})

describe('asking for a frame', () => {
  it('no frame goes out before the mark is up: the page is told one is coming, and nothing is taken', () => {
    const early = walk(...WATCHING, wants())
    expect(early.answer).toEqual({ kind: 'coming' })
    expect(early.effects).toEqual([])
  })

  it('with the mark up, asking takes one shot at this lend s generation', () => {
    const asked = walk(...MARKED, wants())
    expect(asked.answer).toEqual({ kind: 'coming' })
    expect(asked.effects).toEqual([{ kind: 'take-a-shot', lend: L, generation: 0 }])
  })

  it('asking again while one is in flight takes no second shot', () => {
    const twice = walk(...MARKED, wants(), wants())
    expect(twice.answer).toEqual({ kind: 'coming' })
    expect(twice.effects).toEqual([])
  })

  it('a lend that is not here, has not started, is paused or has ended each answer their own way', () => {
    expect(walk(wants()).answer).toEqual({ kind: 'no-such-lend' })
    expect(walk(...CHOOSING, wants()).answer).toEqual({ kind: 'not-started' })
    expect(walk(...MARKED, { kind: 'person-pauses', lend: L }, wants()).answer).toEqual({
      kind: 'paused',
    })
    expect(walk(...MARKED, { kind: 'person-takes-back', lend: L }, wants()).answer).toEqual({
      kind: 'ended',
      why: 'person-took-back',
    })
  })
})

describe('a shot coming back', () => {
  it('is given to the page while this lend watches at the generation it was sent in', () => {
    const got = walk(...MARKED, wants(), back(0))
    expect(got.effects).toEqual([{ kind: 'give-to-page', lend: L, frame: 'shot' }])
    expect(got.registry.get(L)).toMatchObject({ inflight: false })
  })

  it('a shot sent before a pause is dropped after the person goes on, and the next ask takes a new one', () => {
    const over = walk(
      ...MARKED,
      wants(),
      { kind: 'person-pauses', lend: L },
      { kind: 'person-resumes', lend: L },
      back(0),
    )
    expect(over.effects).toEqual([])
    const again = stepped(over.registry, wants())
    expect(again.effects).toEqual([{ kind: 'take-a-shot', lend: L, generation: 2 }])
  })

  it('a shot that comes back while paused or ended is dropped', () => {
    expect(walk(...MARKED, wants(), { kind: 'person-pauses', lend: L }, back(0)).effects).toEqual(
      [],
    )
    expect(
      walk(...MARKED, wants(), { kind: 'person-takes-back', lend: L }, back(0)).effects,
    ).toEqual([])
    expect(walk(back(0)).answer).toEqual({ kind: 'nothing-happens' })
  })

  it('one that could not be taken is told to the page with its reason, and the lend watches on', () => {
    const failed = walk(...MARKED, wants(), {
      kind: 'shot-failed',
      lend: L,
      generation: 0,
      why: 'minimised',
    })
    expect(failed.effects).toEqual([
      { kind: 'give-to-page', lend: L, frame: { cannot: 'minimised' } },
    ])
    expect(failed.registry.get(L)).toMatchObject({ kind: 'watching', inflight: false })
  })
})

describe('pausing and going on (DT-76)', () => {
  it('a pause by either of them raises the generation, so the shot in flight will be dropped', () => {
    for (const who of ['person-pauses', 'page-pauses'] as const) {
      const paused = walk(...MARKED, { kind: who, lend: L })
      expect(paused.answer).toEqual({ kind: 'paused' })
      expect(paused.registry.get(L)).toMatchObject({ kind: 'paused', generation: 1 })
    }
  })

  it('the person takes over a pause the page made; a pause the person made is not given back', () => {
    const taken = walk(
      ...MARKED,
      { kind: 'page-pauses', lend: L },
      { kind: 'person-pauses', lend: L },
    )
    expect(taken.registry.get(L)).toMatchObject({ by: 'person', generation: 1 })
    const kept = walk(
      ...MARKED,
      { kind: 'person-pauses', lend: L },
      { kind: 'page-pauses', lend: L },
    )
    expect(kept.registry.get(L)).toMatchObject({ by: 'person', generation: 1 })
  })

  it('what the person paused only the person goes on with; the page is refused and the lend stays paused', () => {
    const refused = walk(
      ...MARKED,
      { kind: 'person-pauses', lend: L },
      { kind: 'page-resumes', lend: L },
    )
    expect(refused.answer).toEqual({ kind: 'cannot', why: 'the-person-paused-it' })
    expect(refused.registry.get(L)).toMatchObject({ kind: 'paused', by: 'person' })
    const gone = walk(
      ...MARKED,
      { kind: 'person-pauses', lend: L },
      { kind: 'person-resumes', lend: L },
    )
    expect(gone.registry.get(L)).toMatchObject({ kind: 'watching', generation: 2 })
  })

  it('what the page paused either of them goes on with', () => {
    for (const who of ['person-resumes', 'page-resumes'] as const) {
      const gone = walk(...MARKED, { kind: 'page-pauses', lend: L }, { kind: who, lend: L })
      expect(gone.answer).toEqual({ kind: 'watching' })
      expect(gone.registry.get(L)).toMatchObject({ kind: 'watching', generation: 2 })
    }
  })

  it('the page pausing or going on with a lend that is not here, or has not started, answers so', () => {
    expect(walk({ kind: 'page-pauses', lend: L }).answer).toEqual({ kind: 'no-such-lend' })
    expect(walk(...CHOOSING, { kind: 'page-pauses', lend: L }).answer).toEqual({
      kind: 'not-started',
    })
    expect(walk(...CHOOSING, { kind: 'page-resumes', lend: L }).answer).toEqual({
      kind: 'not-started',
    })
  })

  it('going on with one that is already watching does nothing', () => {
    const same = walk(...MARKED, { kind: 'person-resumes', lend: L })
    expect(same.answer).toEqual({ kind: 'nothing-happens' })
    expect(same.registry.get(L)).toMatchObject({ kind: 'watching', generation: 0 })
  })
})

describe('the ways a lend ends', () => {
  const ways: readonly [string, ObserveEvent, string][] = [
    ['the person takes it back', { kind: 'person-takes-back', lend: L }, 'person-took-back'],
    ['the page lets it go', { kind: 'page-lets-go', lend: L }, 'page-let-go'],
    ['the target goes', { kind: 'target-gone', lend: L }, 'target-gone'],
  ]

  it.each(ways)('%s: the mark comes down and the reason is kept', (_name, event, why) => {
    const ended = walk(...MARKED, event)
    expect(ended.answer).toEqual({ kind: 'ended', why })
    expect(ended.effects).toEqual([{ kind: 'unmark', lend: L }])
    expect(ended.registry.get(L)).toEqual({ kind: 'ended', why })
  })

  it('every later operation answers the reason it ended of, and the mark does not come down twice', () => {
    const ended = walk(...MARKED, { kind: 'person-takes-back', lend: L })
    for (const event of [
      wants(),
      { kind: 'page-pauses', lend: L } as const,
      { kind: 'page-resumes', lend: L } as const,
      { kind: 'page-lets-go', lend: L } as const,
    ]) {
      const after = stepped(ended.registry, event)
      expect(after.answer).toEqual({ kind: 'ended', why: 'person-took-back' })
      expect(after.effects).toEqual([])
    }
  })

  it('a lend whose mark never went up ends without taking one down', () => {
    expect(walk(...WATCHING, { kind: 'person-takes-back', lend: L }).effects).toEqual([])
    expect(walk(...CHOOSING, { kind: 'person-takes-back', lend: L }).effects).toEqual([])
  })

  it('the permission going and the page going each end every live lend of this page', () => {
    for (const [event, why] of [
      [{ kind: 'permission-gone' } as const, 'no-permission'],
      [{ kind: 'page-gone' } as const, 'page-gone'],
    ] as const) {
      const all = walk(...MARKED, asks(OTHER), event)
      expect(all.registry.get(L)).toEqual({ kind: 'ended', why })
      expect(all.registry.get(OTHER)).toEqual({ kind: 'ended', why })
      expect(all.effects).toEqual([{ kind: 'unmark', lend: L }])
    }
  })

  it('ending them all again does nothing, and keeps the reason each ended of', () => {
    const once = walk(...MARKED, { kind: 'page-gone' })
    const twice = stepped(once.registry, { kind: 'permission-gone' })
    expect(twice.effects).toEqual([])
    expect(twice.registry.get(L)).toEqual({ kind: 'ended', why: 'page-gone' })
  })
})

describe('the state after each step, in full', () => {
  const person = (kind: 'pauses' | 'resumes' | 'takes-back'): ObserveEvent =>
    ({ kind: `person-${kind}`, lend: L }) as ObserveEvent
  const page = (kind: 'pauses' | 'resumes' | 'lets-go'): ObserveEvent =>
    ({ kind: `page-${kind}`, lend: L }) as ObserveEvent
  const PAUSED = { kind: 'paused', generation: 1, marked: true, inflight: false } as const

  it('a pause records who paused; the person taking over a pause of the page raises no generation', () => {
    expect(walk(...MARKED, person('pauses')).registry.get(L)).toEqual({ ...PAUSED, by: 'person' })
    expect(walk(...MARKED, page('pauses')).registry.get(L)).toEqual({ ...PAUSED, by: 'page' })
    const taken = walk(...MARKED, page('pauses'), person('pauses'))
    expect(taken.answer).toEqual({ kind: 'paused' })
    expect(taken.registry.get(L)).toEqual({ ...PAUSED, by: 'person' })
  })

  it('the page pausing what the person paused changes nothing, so the page still cannot go on with it', () => {
    const before = walk(...MARKED, person('pauses'))
    const again = stepped(before.registry, page('pauses'))
    expect(again.answer).toEqual({ kind: 'paused' })
    expect(again.registry).toBe(before.registry)
    expect(stepped(again.registry, page('resumes')).answer).toEqual({
      kind: 'cannot',
      why: 'the-person-paused-it',
    })
    const personAgain = stepped(before.registry, person('pauses'))
    expect(personAgain.answer).toEqual({ kind: 'paused' })
    expect(personAgain.registry).toBe(before.registry)
    const pageAgain = walk(...MARKED, page('pauses'), page('pauses'))
    expect(pageAgain.registry.get(L)).toEqual({ ...PAUSED, by: 'page' })
  })

  it('the person pausing or going on with a lend still being chosen for does nothing to it', () => {
    for (const event of [person('pauses'), person('resumes')]) {
      const before = walk(...CHOOSING)
      const after = stepped(before.registry, event)
      expect(after.answer).toEqual({ kind: 'nothing-happens' })
      expect(after.registry).toBe(before.registry)
    }
  })

  it('a mark drawn while the page has paused is still noted, and the answer says paused', () => {
    const paused = walk(...WATCHING, page('pauses'), drawn())
    expect(paused.answer).toEqual({ kind: 'paused' })
    expect(paused.registry.get(L)).toEqual({ ...PAUSED, by: 'page' })
    expect(walk(...CHOOSING, drawn()).registry.get(L)).toEqual({ kind: 'choosing' })
  })

  it('a paused lend with its mark up takes the mark down when it ends, alone or with all the others', () => {
    for (const end of [person('takes-back'), page('lets-go'), { kind: 'target-gone', lend: L }])
      expect(walk(...MARKED, person('pauses'), end as ObserveEvent).effects).toEqual([
        { kind: 'unmark', lend: L },
      ])
    for (const end of [{ kind: 'permission-gone' }, { kind: 'page-gone' }] as const) {
      const all = walk(
        ...MARKED,
        person('pauses'),
        ...WATCHING.map(e => ({ ...e, lend: OTHER })),
        end,
      )
      expect(all.effects).toEqual([{ kind: 'unmark', lend: L }])
      expect([...all.registry.values()].map(state => state.kind)).toEqual(['ended', 'ended'])
    }
  })

  it('a shot coming back to a lend still being chosen for, or over, leaves it exactly as it was', () => {
    for (const before of [walk(...CHOOSING), walk(...MARKED, person('takes-back'))])
      for (const event of [back(0), { kind: 'shot-failed', lend: L, generation: 0, why: 'x' }]) {
        const after = stepped(before.registry, event as ObserveEvent)
        expect(after.answer).toEqual({ kind: 'nothing-happens' })
        expect(after.effects).toEqual([])
        expect(after.registry).toBe(before.registry)
      }
  })

  it('what only the person does, and the target going, leave a lend that is over with the reason it ended of', () => {
    const ended = walk(...MARKED, page('lets-go'))
    for (const event of [
      person('pauses'),
      person('resumes'),
      person('takes-back'),
      { kind: 'target-gone', lend: L } as const,
    ]) {
      const after = stepped(ended.registry, event)
      expect(after.answer).toEqual({ kind: 'nothing-happens' })
      expect(after.effects).toEqual([])
      expect(after.registry.get(L)).toEqual({ kind: 'ended', why: 'page-let-go' })
    }
  })

  it('the target going while the person still picks ends nothing', () => {
    const before = walk(...CHOOSING)
    const after = stepped(before.registry, { kind: 'target-gone', lend: L })
    expect(after.answer).toEqual({ kind: 'nothing-happens' })
    expect(after.registry).toBe(before.registry)
  })
})

describe('the full table has an answer in every cell', () => {
  const STATES: readonly [string, readonly ObserveEvent[]][] = [
    ['none', []],
    ['choosing', [...CHOOSING]],
    ['watching', [...MARKED]],
    ['paused', [...MARKED, { kind: 'person-pauses', lend: L }]],
    ['ended', [...MARKED, { kind: 'person-takes-back', lend: L }]],
  ]
  const EVENTS: readonly ObserveEvent[] = [
    asks(),
    picks(),
    { kind: 'person-cancels', lend: L },
    wants(),
    back(0),
    { kind: 'shot-failed', lend: L, generation: 0, why: 'minimised' },
    { kind: 'person-pauses', lend: L },
    { kind: 'page-pauses', lend: L },
    { kind: 'person-resumes', lend: L },
    { kind: 'page-resumes', lend: L },
    { kind: 'person-takes-back', lend: L },
    { kind: 'page-lets-go', lend: L },
    { kind: 'target-gone', lend: L },
    { kind: 'permission-gone' },
    { kind: 'page-gone' },
    drawn(),
  ]

  it('fifteen events over five states: eighty answers, each a kind the port declares', () => {
    const kinds = new Set<string>()
    let cells = 0
    for (const [, path] of STATES)
      for (const event of EVENTS) {
        const from = walk(...path).registry
        const step = stepped(from, event)
        expect(step.answer.kind, `${JSON.stringify(event)}`).toBeTypeOf('string')
        kinds.add(step.answer.kind)
        cells += 1
      }
    expect(cells).toBe(80)
    expect([...kinds].sort()).toEqual([
      'cannot',
      'choosing',
      'coming',
      'ended',
      'no-such-lend',
      'not-started',
      'nothing-happens',
      'paused',
      'watching',
    ])
  })
})

describe('the registry maps onto the model ObserveLend', () => {
  // The mapping page's §1: each lend of the registry is one `st`, `by`, `gen` and `marked` of the model.
  const mapped = (state: LendState) => ({
    st: state.kind === 'choosing' ? 'choosing' : state.kind,
    by: state.kind === 'paused' ? state.by : 'nobody',
    gen: 'generation' in state ? state.generation : 0,
    marked: 'marked' in state ? state.marked : false,
  })

  it('every state of a lend is one state of the model, and the model has no state the registry cannot be in', () => {
    const states: LendState[] = [
      { kind: 'choosing' },
      { kind: 'watching', generation: 0, marked: false, inflight: false },
      { kind: 'watching', generation: 2, marked: true, inflight: true },
      { kind: 'paused', by: 'person', generation: 1, marked: true, inflight: false },
      { kind: 'paused', by: 'page', generation: 3, marked: true, inflight: true },
      { kind: 'ended', why: 'page-gone' },
    ]
    expect(states.map(state => mapped(state).st)).toEqual([
      'choosing',
      'watching',
      'watching',
      'paused',
      'paused',
      'ended',
    ])
    expect(new Set(states.map(state => mapped(state).by))).toEqual(
      new Set(['nobody', 'person', 'page']),
    )
  })

  it('MarkOnlyWhileLent: a mark is up only while this lend watches or is paused', () => {
    const walked = walk(
      ...MARKED,
      { kind: 'person-pauses', lend: L },
      { kind: 'person-resumes', lend: L },
      { kind: 'page-lets-go', lend: L },
    )
    for (const [, state] of walked.registry)
      if (mapped(state).marked) expect(['watching', 'paused']).toContain(mapped(state).st)
    expect(mapped(walked.registry.get(L)!)).toEqual({
      st: 'ended',
      by: 'nobody',
      gen: 0,
      marked: false,
    })
  })

  it('the registry refines the model: a lend watches before its mark is up, and takes no shot until it is', () => {
    const before = walk(...WATCHING)
    expect(mapped(before.registry.get(L)!)).toEqual({
      st: 'watching',
      by: 'nobody',
      gen: 0,
      marked: false,
    })
    expect(stepped(before.registry, wants()).effects).toEqual([])
  })
})

describe('DT-75 over random sequences of events', () => {
  // A small deterministic generator: the same sequences on every run, so a failure is a fact and not a roll.
  const dice = (seed: number) => {
    let state = seed
    return () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296
  }

  it('every frame given to the page has its mark up and was taken over watched time alone', () => {
    const next = dice(20261209)
    const lends = [L, OTHER]
    const written: string[] = []
    let given = 0
    let dropped = 0
    let ended = 0
    for (let run = 0; run < 4000; run += 1) {
      let registry = EMPTY
      // What the main process holds while a shot is out, and whether it has drawn each mark.
      const flying: { lend: string; generation: number; clean: boolean }[] = []
      const marked = new Map<string, boolean>()
      const events: string[] = []
      for (let step = 0; step < 48; step += 1) {
        const lend = lends[Math.floor(next() * lends.length)]!
        // A shot only ever comes back for one that went out; now and then it comes back late, at a stale generation.
        const out =
          flying.length > 0 ? flying.splice(Math.floor(next() * flying.length), 1)[0]! : undefined
        const ways: readonly (() => ObserveEvent)[] = [
          () => asks(lend),
          () => picks(lend, next() < 0.15 ? 'gone' : 'there'),
          () => drawn(lend),
          () => wants(lend),
          () => wants(lend),
          () => wants(lend),
          () => ({ kind: 'person-pauses', lend }),
          () => ({ kind: 'page-pauses', lend }),
          () => ({ kind: next() < 0.5 ? 'person-resumes' : 'page-resumes', lend }),
          () => ({ kind: next() < 0.5 ? 'person-takes-back' : 'page-lets-go', lend }),
          () => ({ kind: 'target-gone', lend }),
          () => ({ kind: 'person-cancels', lend }),
          () => (next() < 0.5 ? { kind: 'permission-gone' } : { kind: 'page-gone' }),
          ...(out === undefined
            ? []
            : [
                (): ObserveEvent =>
                  back(next() < 0.1 ? out.generation + 1 : out.generation, out.lend),
                (): ObserveEvent => back(out.generation, out.lend),
                (): ObserveEvent => ({
                  kind: 'shot-failed',
                  lend: out.lend,
                  generation: out.generation,
                  why: 'minimised',
                }),
              ]),
        ]
        // The last three are weighted up so a lend gets through a whole round more often than it is torn down.
        const weights = [3, 4, 4, 6, 6, 6, 4, 4, 5, 1, 1, 1, 1, 6, 6, 2].slice(0, ways.length)
        const total = weights.reduce((sum, weight) => sum + weight, 0)
        let roll = next() * total
        let chosen = 0
        while (roll > weights[chosen]!) roll -= weights[chosen++]!
        const event = ways[chosen]!()
        if (out !== undefined && event.kind !== 'shot-back' && event.kind !== 'shot-failed')
          flying.push(out)
        events.push(event.kind)
        const stepping = stepped(registry, event)
        registry = stepping.registry
        for (const effect of stepping.effects) {
          if (effect.kind === 'mark') marked.set(effect.lend, true)
          if (effect.kind === 'unmark') marked.set(effect.lend, false)
          if (effect.kind === 'take-a-shot')
            flying.push({ lend: effect.lend, generation: effect.generation, clean: true })
          if (effect.kind === 'give-to-page') {
            given += 1
            // DT-75: the mark is up at this moment, and the lend is still watching at the generation it was sent in.
            expect(marked.get(effect.lend), events.join(',')).toBe(true)
            expect(registry.get(effect.lend), events.join(',')).toMatchObject({ kind: 'watching' })
            // And it never left watching between going out and coming back: the model's `clean`.
            expect(out?.clean, events.join(',')).toBe(true)
          }
          if (effect.kind === 'unmark') ended += 1
        }
        if (
          (event.kind === 'shot-back' || event.kind === 'shot-failed') &&
          stepping.effects.length === 0
        )
          dropped += 1
        // A lend that is not watching now taints every shot of its that is still out.
        for (const shot of flying)
          if (registry.get(shot.lend)?.kind !== 'watching') shot.clean = false
      }
      written.push(events.join(','))
    }
    expect(new Set(written).size).toBeGreaterThan(3900)
    expect(given).toBeGreaterThan(250)
    expect(dropped).toBeGreaterThan(100)
    expect(ended).toBeGreaterThan(300)
  })
})

describe('the page points at a place in the target', () => {
  const at = { x: 0.62, y: 0.41 }
  const points = (lend = L): ObserveEvent => ({ kind: 'page-points', lend, at, words: '这个' })

  it('draws the host’s mark there while the target is watched', () => {
    const found = walk(asks(), picks(), drawn(), points())
    expect(found.answer).toEqual({ kind: 'pointed' })
    expect(found.effects).toEqual([{ kind: 'point', lend: L, at, words: '这个' }])
  })

  it('points again at another place without taking the first one back', () => {
    const found = walk(asks(), picks(), drawn(), points(), {
      kind: 'page-points',
      lend: L,
      at: { x: 0.1, y: 0.2 },
      words: '那个',
    })
    expect(found.effects).toEqual([
      { kind: 'point', lend: L, at: { x: 0.1, y: 0.2 }, words: '那个' },
    ])
  })

  it('does not draw on a lend the person paused: they said not to look at it', () => {
    const found = walk(asks(), picks(), drawn(), { kind: 'person-pauses', lend: L }, points())
    expect(found.answer).toEqual({ kind: 'paused' })
    expect(found.effects).toEqual([])
  })

  it('does not draw while the page itself has it paused', () => {
    const found = walk(asks(), picks(), drawn(), { kind: 'page-pauses', lend: L }, points())
    expect(found.answer).toEqual({ kind: 'paused' })
    expect(found.effects).toEqual([])
  })

  it('says it has not started while the person is still choosing', () => {
    const found = walk(asks(), points())
    expect(found.answer).toEqual({ kind: 'not-started' })
    expect(found.effects).toEqual([])
  })

  it('says there is no such lend, and says why a lend that ended did', () => {
    expect(walk(points()).answer).toEqual({ kind: 'no-such-lend' })
    const found = walk(asks(), picks(), drawn(), { kind: 'person-takes-back', lend: L }, points())
    expect(found.answer).toEqual({ kind: 'ended', why: 'person-took-back' })
    expect(found.effects).toEqual([])
  })

  it('points at the lend it was given and at no other', () => {
    const found = walk(
      asks(),
      picks(),
      drawn(),
      { kind: 'page-asks', lend: OTHER, permitted: true },
      { kind: 'person-picks', lend: OTHER, target: 'there' },
      { kind: 'mark-drawn', lend: OTHER },
      points(OTHER),
    )
    expect(found.effects).toEqual([{ kind: 'point', lend: OTHER, at, words: '这个' }])
  })
})
