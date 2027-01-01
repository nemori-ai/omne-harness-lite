import type { Press } from '@omne-harness/im-contract'
import { describe, expect, it } from 'vitest'
import { cardOf, createWorld, PRIVATE, T, THERE, USE, type Broken } from './world.ts'

// The walk of docs/architecture/verification/outside-answer: what may happen, in every order up to a length,
// done to the desk itself; codes and cards keep the rules of whoever owns them, and a test breaks one rule.
type Break = Broken | 'in-public'
type Who = 'U1' | 'U2'
type On = 'c1' | 'c1old' | 'c2'
type Event =
  | Readonly<{ does: 'asks-for-code' | 'code-runs-out' | 'takes-off' | 'renews' | 'in-the-app' }>
  | Readonly<{ does: 'sends-code'; who: Who }>
  | Readonly<{ does: 'presses'; who: Who; on: On; isPrivate: boolean }>

const CODE = 'ACDE3467'
const EVENTS: readonly Event[] = [
  ...(['asks-for-code', 'code-runs-out', 'takes-off', 'renews', 'in-the-app'] as const).map(
    does => ({ does }),
  ),
  ...(['U1', 'U2'] as const).flatMap(who => [
    { does: 'sends-code' as const, who },
    ...(['c1', 'c1old', 'c2'] as const).flatMap(on =>
      [true, false].map(isPrivate => ({ does: 'presses' as const, who, on, isPrivate })),
    ),
  ]),
]

/** Does these one after another to a new desk. null: one of them could not happen there. Else what it came to, and every rule that did not hold. */
async function walked(path: readonly Event[], broken: Break | null) {
  const world = createWorld(broken === 'in-public' ? null : broken)
  const { state, codes, bound, kept, person } = world
  // The one of the application is the first; the person of it is U1, and U2 has it only from over the shoulder.
  const inApp = { card: cardOf({ card: 'c2', options: [] }), decided: null }
  kept.set('c1', { card: cardOf(), decided: null }).set('c2', inApp)
  await person.opens(T, world.on)
  const marks = new Map<On, string>()
  const faults = new Set<string>()
  let isSeen = false
  let asked = 0
  const notes = (): void => {
    for (const { card, revision, mark } of world.cardsKept())
      marks.set(card === 'c2' ? 'c2' : revision === '1' && isRenewed ? 'c1old' : 'c1', mark)
  }
  let isRenewed = false

  async function does(event: Event): Promise<boolean> {
    switch (event.does) {
      case 'asks-for-code':
        if (asked === 2) return false
        asked += 1
        isSeen = false
        codes.set(CODE, { tenant: T, late: false })
        return true
      case 'code-runs-out': {
        const code = codes.get(CODE)
        if (code === undefined || code.late) return false
        code.late = true
        isSeen = true
        return true
      }
      case 'sends-code': {
        if (asked === 0 || (event.who === 'U2' && !isSeen)) return false
        const wasLate = codes.get(CODE)?.late === true
        const before = bound.get(`${THERE}/${event.who}`)
        await world.sends(CODE, T, event.who)
        isSeen = true
        const isBound = bound.get(`${THERE}/${event.who}`) !== undefined
        if (isBound && before === undefined && wasLate) faults.add('late-code')
        if (isBound && event.who === 'U2') faults.add('by-other')
        return true
      }
      case 'takes-off':
        if (bound.size === 0) return false
        bound.clear()
        return true
      case 'renews': {
        const held = kept.get('c1')
        if (isRenewed || held === undefined || held.decided !== null) return false
        isRenewed = true
        kept.set('c1', { card: cardOf({ revision: '2' }), decided: null })
        return true
      }
      case 'in-the-app': {
        const held = kept.get('c1')
        if (held === undefined || held.decided !== null) return false
        held.decided = 'deny'
        return true
      }
      case 'presses': {
        notes()
        const mark = marks.get(event.on)
        if (mark === undefined) return false
        const wasDecided = kept.get(event.on === 'c2' ? 'c2' : 'c1')?.decided !== null
        const count = state.decisions.length
        const place =
          event.isPrivate || broken === 'in-public' ? PRIVATE : { id: 'C1', kind: 'group' }
        const press = { from: event.who, place, on: 'D1:1', value: `${mark}:once` } as Press
        await person.pressed(T, { use: USE }, press)
        if (state.decisions.length === count) return true
        if (!event.isPrivate) faults.add('in-public')
        if (event.on === 'c2') faults.add('unlisted')
        if (event.on === 'c1old') faults.add('old-card')
        if (wasDecided) faults.add('decided-twice')
        if (!bound.has(`${THERE}/${event.who}`)) faults.add('after-taking-off')
        if (event.who === 'U2') faults.add('by-other')
        return true
      }
    }
  }
  for (const event of path) {
    if (!(await does(event))) return null
    await world.changed()
    notes()
  }
  const at = JSON.stringify([
    [...codes],
    [...bound.keys()],
    [...kept.values()].map(({ card, decided }) => [card.revision, decided]),
    world
      .cardsKept()
      .map(({ card, revision, state: now, person: to }) => [card, revision, now, to]),
    [isSeen, asked, state.decisions.length],
  ])
  return { at, faults: [...faults] }
}

async function explored(
  broken: Break | null,
  length: number,
): Promise<Readonly<{ faults: ReadonlySet<string>; states: number; isAll: boolean }>> {
  const seen = new Set<string>()
  const faults = new Set<string>()
  let paths: (readonly Event[])[] = [[]]
  for (let step = 0; step < length; step += 1) {
    const next: (readonly Event[])[] = []
    for (const path of paths)
      for (const event of EVENTS) {
        const came = await walked([...path, event], broken)
        if (came === null) continue
        came.faults.forEach(fault => faults.add(fault))
        if (!seen.has(came.at)) next.push([...path, event])
        seen.add(came.at)
      }
    paths = next
  }
  return { faults, states: seen.size, isAll: paths.length === 0 }
}

describe('a person answers from an account outside', () => {
  it('only the person, in private, for the card that is shown, once, and not after they took the account off', async () => {
    const { faults, states, isAll } = await explored(null, 30)
    expect([...faults]).toEqual([])
    expect([isAll, states > 50]).toEqual([true, true])
  })

  it.each([
    ['late-code', 'late-code', 3],
    ['code-again', 'by-other', 3],
    ['in-public', 'in-public', 3],
    ['bound-once', 'after-taking-off', 4],
    ['any-card', 'unlisted', 3],
    ['old-card', 'old-card', 4],
    ['decides-twice', 'decided-twice', 4],
  ] as const)('is not so where a rule is gone: %s', async (broken, fault, length) => {
    expect([...(await explored(broken, length)).faults]).toContain(fault)
  })
})
