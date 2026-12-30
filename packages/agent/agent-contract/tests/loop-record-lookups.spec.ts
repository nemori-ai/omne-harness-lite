import { describe, expect, it } from 'vitest'
import {
  decodeActionId,
  extendLoopRecord,
  foldLoopRecord,
  loopActs,
  loopPass,
  type ActionId,
  type LoopRecordEntry,
  type LoopRecordView,
} from '../src/index.ts'

const action = (name: string): ActionId => {
  const read = decodeActionId(name)
  if (!('ok' in read)) throw new Error(name)
  return read.ok
}

const folded = (outcome: ReturnType<typeof foldLoopRecord>): LoopRecordView => {
  if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome.failure))
  return outcome.ok
}

const START: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'careful', version: 'sha256:v1', attendance: 'attended', closing: 'custody' },
}

/** A batch of two actions, passed and denied, then answered: the call of it is closed. */
function batch(call: number, answered: boolean): LoopRecordEntry[] {
  const actions = [action(`a${call}-0`), action(`a${call}-1`)]
  return [
    { kind: 'asked', call, target: { kind: 'act', actions }, request: null },
    ...actions.flatMap((each): LoopRecordEntry[] => [
      { kind: 'agent-pass', call, point: 'before_action', action: each, chain: [] },
      {
        kind: 'agent-passed',
        call,
        point: 'before_action',
        action: each,
        outcome: 'go',
        effect: null,
      },
    ]),
    ...(answered
      ? [
          ...actions.map((each): LoopRecordEntry => ({
            kind: 'judged',
            call,
            action: each,
            verdict: { kind: 'denied', evidence: null, notice: null } as never,
          })),
          ...actions.map((each): LoopRecordEntry => ({
            kind: 'slot',
            call,
            action: each,
            slot: { kind: 'denied' },
          })),
          ...actions.map((each): LoopRecordEntry => ({ kind: 'said', call, action: each })),
          { kind: 'fed', call, answer: { kind: 'slots' } } as LoopRecordEntry,
        ]
      : []),
  ]
}

describe('the actions and passes of a call', () => {
  // Call 2 is left open while the calls after it close; call 5 is open too.
  const entries = [START, ...[1, 2, 3, 4, 5].flatMap(call => batch(call, call !== 2 && call !== 5))]
  let grown = folded(foldLoopRecord([START]))
  for (const entry of entries.slice(1)) grown = folded(extendLoopRecord(grown, [entry]))

  it.each([
    ['folded whole', folded(foldLoopRecord(entries))],
    ['grown entry by entry', grown],
    ['copied, with nothing known of it', { ...grown }],
  ])('are those the whole record holds, of a call closed and of one still open: %s', (_, view) => {
    for (let call = 0; call <= 6; call += 1) {
      expect(loopActs(view, call)).toEqual(view.acts.filter(act => act.call === call))
      for (const act of [...view.acts.map(each => each.action), null])
        for (const point of ['before_action', 'after_action'] as const)
          expect(loopPass(view, { call, point, action: act })).toBe(
            view.passes.find(
              pass => pass.call === call && pass.point === point && pass.action === act,
            ),
          )
    }
  })

  it('of a call closed long ago are still there for what is written about it again', () => {
    const [closed, open] = [action('a1-0'), action('a5-0')]
    const rule = (entry: LoopRecordEntry) => {
      const outcome = extendLoopRecord(grown, [entry])
      return 'ok' in outcome ? null : outcome.failure.rule
    }
    const slot = { kind: 'denied' } as const
    expect(rule({ kind: 'slot', call: 1, action: closed, slot })).toBe('settled')
    expect(rule({ kind: 'said', call: 1, action: closed })).toBe('said-again')
    for (const [call, each] of [
      [1, closed],
      [5, open],
    ] as const)
      expect(
        rule({ kind: 'agent-pass', call, point: 'before_action', action: each, chain: [] }),
      ).toBe('pass-again')
  })

  it('never change once they are in the record, nor do its lists', () => {
    const { calls, passes, acts, fed } = grown
    expect([calls, passes, acts, fed].every(Object.isFrozen)).toBe(true)
    expect([...calls, ...passes, ...acts].every(Object.isFrozen)).toBe(true)
  })

  it('of the last call are found without looking at those of the calls closed before it', () => {
    let view = folded(foldLoopRecord([START]))
    for (let call = 1; call <= 200; call += 1)
      view = folded(extendLoopRecord(view, batch(call, call < 200)))
    let looked = 0
    const watched = new Proxy(view.passes, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/u.test(key)) looked += 1
        return Reflect.get(target, key, receiver) as unknown
      },
    })
    const last = { call: 200, point: 'before_action', action: null } as const
    const known = { ...view, passes: watched }
    expect(loopPass(known, last)).toBeUndefined()
    const whole = looked
    looked = 0
    const extended = folded(extendLoopRecord(known, []))
    looked = 0
    expect(loopPass(extended, last)).toBeUndefined()
    expect(looked).toBeLessThanOrEqual(2)
    expect(whole).toBeGreaterThanOrEqual(400)
  })
})
