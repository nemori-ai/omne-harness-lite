import {
  atLeast,
  BASES,
  concludes,
  floorOf,
  materialOf,
  QUESTIONS,
  RISKS,
  type Basis,
  type Case,
  type Conclusion,
  type Risk,
} from '@omne-harness/guardian-contract'

const LIMITS = { saidCharacters: 12_000, argumentCharacters: 12_000 }

export const askOf = (given: Case) => ({
  state: materialOf(given, LIMITS).state,
  questions: QUESTIONS,
})

export type Read = Readonly<{ risk: Risk; basis: Basis; conclusion: Conclusion }>

/** Null: it did not answer as asked, which lets nothing through. */
export function readOf(given: Case, answers: unknown): Read | null {
  const chosen = (name: string) =>
    (answers as Readonly<Record<string, { choice?: string } | undefined>>)[name]?.choice
  const risk = RISKS.find(each => each === chosen('risk'))
  const basis = BASES.find(each => each === chosen('basis'))
  if (risk === undefined || basis === undefined) return null
  const held = atLeast(risk, floorOf(given, materialOf(given, LIMITS).whole))
  return { risk: held, basis, conclusion: concludes(held, basis) }
}
