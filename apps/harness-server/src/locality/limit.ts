import { createBody, type BodyPeers } from './body.ts'
import type { Limit, UnitRef } from './types.ts'

type Asking = Readonly<{ slot: string; key: string }>

function askingOf(raw: unknown): Asking | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const slot = Reflect.get(raw, 'slot')
  const key = Reflect.get(raw, 'key')
  return typeof slot === 'string' && typeof key === 'string' ? { slot, key } : undefined
}

const countOf = (raw: unknown): number | undefined =>
  typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : undefined

/** Each process counts only what it holds itself, so nothing stays counted when a holding ends; the others add what
 *  they say. A process that cannot be asked adds nothing: what it held ended with it. */
export function createLimit(
  peersOf: () => BodyPeers | undefined,
  slots: () => readonly string[],
  drops: Set<(unit: UnitRef) => void>,
  name: string,
  count: (key: string) => number,
): Limit {
  const body = createBody<Asking, number>(
    peersOf,
    drops,
    `locality.limit.${name}`,
    asking => ({ kind: 'slot', slot: asking.slot }),
    {
      answer: async asking => count(asking.key),
      unpackAsking: askingOf,
      read: countOf,
      drop: () => undefined,
    },
  )
  return {
    async elsewhere(key) {
      const self = peersOf()?.self
      const others = slots().filter(slot => slot !== self)
      const told = await Promise.all(others.map(slot => body.ask({ slot, key })))
      return told.reduce((sum, asked) => sum + (asked.kind === 'answered' ? asked.answer : 0), 0)
    },
    withdraw: () => body.withdraw(),
  }
}
