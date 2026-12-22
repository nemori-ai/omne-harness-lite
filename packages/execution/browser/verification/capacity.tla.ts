import { idleReclaimable, reclaimableIds, type CapacityTab } from '../src/capacity.ts'

type Scope = 'a' | 'b'
type Slot = {
  used: boolean
  scope: Scope
  holder: 'agent' | 'person'
  touched: number
  waiting: 0 | 1
}
const LIMIT = 2
const IDLE_MS = 10

const empty = (): Slot => ({ used: false, scope: 'a', holder: 'agent', touched: 0, waiting: 0 })
let slots: Slot[] = [empty(), empty()]
let released: Scope[] = []
let now = 0
let bad = false
let steps = 0

const take = () => {
  if (steps >= 5) return false
  steps += 1
  return true
}

function tabsOf(): CapacityTab[] {
  return slots.flatMap((slot, index) =>
    slot.used
      ? [
          {
            id: String(index),
            scope: slot.scope,
            holder: slot.holder,
            touched: slot.touched,
            waiting: slot.waiting,
          },
        ]
      : [],
  )
}

function reclaim(ids: readonly string[]): void {
  for (const id of ids) {
    const index = Number(id)
    const slot = slots[index]
    if (slot === undefined || !slot.used) continue
    const tab: CapacityTab = {
      id,
      scope: slot.scope,
      holder: slot.holder,
      touched: slot.touched,
      waiting: slot.waiting,
    }
    if (!idleReclaimable(tab, now, IDLE_MS)) bad = true
    if (slot.holder === 'person' || slot.waiting > 0) bad = true
    slots = slots.map((each, at) => (at === index ? empty() : each))
  }
}

function check(): void {
  if (slots.filter(slot => slot.used).length > LIMIT) bad = true
  for (const slot of slots) if (slot.used && released.includes(slot.scope)) bad = true
}

export const doOpen = (scope: Scope) => {
  if (!take()) return
  if (released.includes(scope)) return
  if (tabsOf().length >= LIMIT) reclaim(reclaimableIds(tabsOf(), now, IDLE_MS))
  if (tabsOf().length >= LIMIT) return
  const free = slots.findIndex(slot => !slot.used)
  if (free < 0) return
  slots = slots.map((slot, at) =>
    at === free ? { used: true, scope, holder: 'agent', touched: now, waiting: 0 } : slot,
  )
  check()
}

export const doClose = (scope: Scope, index: 0 | 1) => {
  if (!take()) return
  const slot = slots[index]
  if (slot === undefined || !slot.used) return
  if (slot.scope !== scope) return
  slots = slots.map((each, at) => (at === index ? empty() : each))
  check()
}

export const doRelease = (scope: Scope) => {
  if (!take()) return
  if (!released.includes(scope)) released = [...released, scope]
  slots = slots.map(slot => (slot.used && slot.scope === scope ? empty() : slot))
  check()
}

export const doGive = (index: 0 | 1) => {
  if (!take()) return
  const slot = slots[index]
  if (slot === undefined || !slot.used) return
  slots = slots.map((each, at) => (at === index ? { ...each, holder: 'person' } : each))
  check()
}

export const doTakeBack = (index: 0 | 1) => {
  if (!take()) return
  const slot = slots[index]
  if (slot === undefined || !slot.used) return
  slots = slots.map((each, at) => (at === index ? { ...each, holder: 'agent' } : each))
  check()
}

export const doWait = (index: 0 | 1, busy: 0 | 1) => {
  if (!take()) return
  const slot = slots[index]
  if (slot === undefined || !slot.used) return
  slots = slots.map((each, at) => (at === index ? { ...each, waiting: busy } : each))
  check()
}

export const doIdle = (advance: 0 | 1) => {
  if (!take()) return
  now += advance * IDLE_MS
  reclaim(reclaimableIds(tabsOf(), now, IDLE_MS))
  check()
}

export const invCapacityIsolationAndReclaim = () =>
  !bad &&
  slots.filter(slot => slot.used).length <= LIMIT &&
  slots.every(slot => !slot.used || !released.includes(slot.scope))
