import type { CapacityTab } from '../src/capacity.ts'

const LIMIT = 2
const IDLE_MS = 10

let tabs: CapacityTab[] = []
let now = 0
let nextId = 1
let bad = false
let steps = 0

const take = () => {
  if (steps >= 8) return false
  steps += 1
  return true
}

function check(): void {
  if (tabs.length > LIMIT) bad = true
}

// The broken reclaim: it closes the oldest tab at capacity without asking who holds it.
export const doOpen = (scope: 'a' | 'b') => {
  if (!take()) return
  if (tabs.length >= LIMIT) {
    const oldest = tabs[0]
    if (oldest !== undefined) {
      if (oldest.holder === 'person' || oldest.waiting > 0) bad = true
      tabs = tabs.filter(tab => tab.id !== oldest.id)
    }
  }
  tabs = [...tabs, { id: `t${String(nextId)}`, scope, holder: 'agent', touched: now, waiting: 0 }]
  nextId += 1
  check()
}

export const doGive = (index: 0 | 1 | 2) => {
  if (!take()) return
  const tab = tabs[index]
  if (tab === undefined) return
  tabs = tabs.map(each => (each.id === tab.id ? { ...each, holder: 'person' } : each))
}

export const doIdle = (advance: 0 | 1 | 2) => {
  if (!take()) return
  now += advance * IDLE_MS
}

export const invNegativeControlReclaimsPersonHeldTab = () => !bad
