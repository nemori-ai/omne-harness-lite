import type { DestinationKey, ReachAnswer } from '@omne-harness/execution-environment-contract'
import { reachStep, reachTableOf, type ReachEvent, type ReachTable } from '../src/reach-table.ts'

// The two calls and destinations of EgressDecision, driven through the table the proxy keeps.
type Where = 'a' | 'b'
type Who = '1' | '2'
const open = { kind: 'open', because: 'told' } as const

let table: ReachTable = reachTableOf('1', [])
let questions: { for: Who; to: Where }[] = []
let ruled: string[] = []
let steps = 0
let bad = false

function run(event: ReachEvent): void {
  const holder = table.holder
  const [next, effects] = reachStep(table, event)
  // The rule broken here: what waits when a call ends goes on waiting.
  table = event.kind === 'held-by' ? { ...next, held: table.held } : next
  for (const effect of effects) {
    if (effect.kind === 'ask') {
      if (holder === null) bad = true
      if (questions.some(each => each.for === effect.for && each.to === effect.to)) bad = true
      questions = [...questions, { for: effect.for as Who, to: effect.to as string as Where }]
    }
    if (effect.kind === 'pass') {
      const to = effect.connection.slice(0, 1)
      if (!ruled.includes(`${holder ?? last}${to}`)) bad = true
    }
  }
  if (table.holder === null && table.held.size > 0) bad = true
}
let last: Who = '1'
const take = () => {
  if (steps >= 6) return false
  steps += 1
  return true
}

export const doDial = (to: Where, n: 1 | 2) => {
  if (!take()) return
  if (table.held.has(`${to}${n}`)) return
  run({ kind: 'connect', connection: `${to}${n}`, to: to as string as DestinationKey })
}
export const doAnswer = (asked: Who, to: Where, how: 'open' | 'shut' | 'unavailable') => {
  if (!take()) return
  if (!questions.some(each => each.for === asked && each.to === to)) return
  questions = questions.filter(each => each.for !== asked || each.to !== to)
  if (how === 'open') ruled = [...ruled, `${asked}${to}`]
  const answer: ReachAnswer =
    how === 'open' ? open : how === 'shut' ? { kind: 'shut', why: 'no' } : { kind: 'unavailable' }
  run({ kind: 'answered', for: asked, to: to as string as DestinationKey, answer })
}
export const doTimeUp = (to: Where, n: 1 | 2) => {
  if (!take()) return
  run({ kind: 'waited-out', connection: `${to}${n}` })
  if (table.held.has(`${to}${n}`)) bad = true
}
export const doCallEnds = () => {
  if (!take()) return
  run({ kind: 'held-by', holder: null })
}
export const doNextCall = () => {
  if (!take()) return
  if (table.holder !== null || last === '2') return
  last = '2'
  run({ kind: 'held-by', holder: '2' })
}

export const invNothingOpensWithoutAnAnswerForItsCall = () => !bad
