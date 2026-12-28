import { handedOffEnough, handoffsSoFar } from '../src/handoff-count.ts'
import { keptChanges } from '../src/kept-declarations.ts'
import { nextSession, segmentOf } from '../src/segment.ts'
import type { DeclarationChange, WorkSnapshot } from '../src/values.ts'

/** A work thread at the limit of its handoffs. Whether the limit is lifted is read when a compaction is prepared and again before the person is told; a person may set it, and the process may die, between any two of these. */
type Thread = Pick<WorkSnapshot, 'segment' | 'limitTold' | 'changes'>
type Work = 'idle' | 'free' | 'held' | 'landed' | 'tells'
const ITEM = 'setting:["session","handoffs","unlimited"]'
const HANDOFF_LIMIT = 5
const LAST = HANDOFF_LIMIT + 2

let thread: Thread = { segment: { ordinal: HANDOFF_LIMIT, from: '1' as never } }
let tenant: 'off' | 'on' | 'held-off' = 'off'
let work: Work = 'idle'
/** Beside the source: what was set last for the thread, and what a person is owed a word about. */
let own: 'on' | 'off' | 'nothing' = 'nothing'
let owed = false
let times = 0
let faults: string[] = []
const fault = (what: string) => {
  if (!faults.includes(what)) faults = [...faults, what]
}

const set = (): boolean | undefined => {
  const last = thread.changes?.at(-1)
  return last?.kind === 'declaration' && last.value?.kind === 'boolean'
    ? last.value.value
    : undefined
}
const lifted = (): boolean => tenant !== 'held-off' && (set() ?? tenant === 'on')
const VALUE = {
  on: { kind: 'boolean', value: true },
  off: { kind: 'boolean', value: false },
  nothing: null,
} as const

export const doPersonSets = (to: 'on' | 'off' | 'nothing') => {
  const basis = { owner: 'login', record: 'l', revision: '1', digest: 'd' }
  const change = { kind: 'declaration', item: ITEM, value: VALUE[to], basis } as DeclarationChange
  thread = { ...thread, changes: keptChanges([...(thread.changes ?? []), change]) }
  own = to
  if (lifted()) owed = false
}
export const doTenantSets = (to: 'off' | 'on' | 'held-off') => {
  tenant = to
  if (lifted()) owed = false
}
export const doPrepares = () => {
  if (work === 'idle') work = handedOffEnough(thread, HANDOFF_LIMIT) && !lifted() ? 'held' : 'free'
}
export const doHandsOff = () => {
  if (work !== 'free' || segmentOf(thread) > LAST) return
  const { segment, limitTold } = nextSession(thread as WorkSnapshot, {
    ordinal: segmentOf(thread) + 1,
    from: '1' as never,
  })
  thread = { ...thread, segment: segment!, limitTold: limitTold as never }
  if (thread.limitTold !== undefined) fault('the next session was told before it began')
  owed = false
  times = 0
  work = 'idle'
}
export const doCompactsInPlace = () => {
  if (work !== 'held') return
  if (handoffsSoFar(thread) < HANDOFF_LIMIT) fault('held back before the limit')
  owed = thread.limitTold !== true && !lifted()
  work = 'landed'
}
/** The sixth session is full: the Run fails, and the next one asks again whether the limit is lifted. */
export const doStops = () => {
  if (work !== 'held') return
  if (handoffsSoFar(thread) < HANDOFF_LIMIT) fault('stopped before the limit')
  work = 'idle'
}
export const doReadsAgain = () => {
  if (work !== 'landed') return
  const says = thread.limitTold !== true && handedOffEnough(thread, HANDOFF_LIMIT) && !lifted()
  work = says ? 'tells' : 'idle'
}
export const doTells = () => {
  if (work !== 'tells') return
  thread = { ...thread, limitTold: true }
  times += 1
  owed = false
  work = 'idle'
}
/** The work goes on from its log; what was owed is owed again by the next compaction. */
export const doDies = () => {
  if (work === 'idle') return
  owed = false
  work = 'idle'
}

export const invNothingWentWrong = () => faults.length === 0
export const invToldOnceInASession = () =>
  times <= 1 && (times === 1) === (thread.limitTold === true)
export const invToldOnlyAtTheLimit = () =>
  thread.limitTold !== true || handedOffEnough(thread, HANDOFF_LIMIT)
/** Held back, not lifted since, and the compaction went through to its end: the person was told. */
export const invNobodyIsLeftUntold = () => work !== 'idle' || !owed
export const invTheLastWordHolds = () => set() === (own === 'nothing' ? undefined : own === 'on')
export const invOnlyTheLastWordIsKept = () => (thread.changes ?? []).length <= 1
