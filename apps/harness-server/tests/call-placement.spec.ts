import { describe, expect, it } from 'vitest'
import type { ToolPlacement } from '@omne-harness/tool-contract'
import { placeCall, type PlacementRule, type SlotStanding } from '../src/call-placement.ts'

const RESOURCES = ['mcp-endpoint', 'plugin-tool', 'workspace-mount'] as const
const EXECUTIONS = ['pure', 'pty', 'host-files'] as const

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const some = <T>(next: () => number, from: readonly T[]): T[] => from.filter(() => next() < 0.5)
const one = <T>(next: () => number, from: readonly T[]): T =>
  from[Math.floor(next() * from.length)] as T

type Case = Readonly<{
  rule: PlacementRule
  needs: ToolPlacement | undefined
  own: SlotStanding
  others: readonly SlotStanding[]
}>

function standing(next: () => number, slot: string): SlotStanding {
  return {
    slot,
    queued: Math.floor(next() * 6),
    capacity: 1 + Math.floor(next() * 5),
    resources: some(next, RESOURCES),
    executions: some(next, EXECUTIONS),
  }
}

function caseOf(next: () => number): Case {
  return {
    rule: { enabled: next() < 0.8, queueBound: Math.floor(next() * 4) },
    needs:
      next() < 0.2
        ? undefined
        : { resources: some(next, RESOURCES), execution: one(next, EXECUTIONS) },
    own: standing(next, 'local'),
    others: Array.from({ length: Math.floor(next() * 4) }, (_, index) =>
      standing(next, `local-${String(index + 2)}`),
    ),
  }
}

const fits = (slot: SlotStanding, needs: ToolPlacement): boolean =>
  slot.executions.includes(needs.execution) &&
  needs.resources.every(resource => slot.resources.includes(resource))

const CASES = 20_000

describe('where a call runs', () => {
  it('keeps to these rules over random standings', () => {
    const next = random(2003)
    const distinct = new Set<string>()
    let elsewhere = 0
    for (let index = 0; index < CASES; index += 1) {
      const input = caseOf(next)
      distinct.add(JSON.stringify(input))
      const chosen = placeCall(input)
      expect(placeCall(input)).toBe(chosen)
      const { rule, needs, own, others } = input
      if (!rule.enabled || needs === undefined || own.queued <= rule.queueBound) {
        expect(chosen).toBe(own.slot)
        continue
      }
      const eligible = others.filter(
        other => other.queued < other.capacity && other.queued < own.queued && fits(other, needs),
      )
      if (eligible.length === 0) {
        expect(chosen).toBe(own.slot)
        continue
      }
      elsewhere += 1
      const least = Math.min(...eligible.map(other => other.queued))
      const first = eligible
        .filter(other => other.queued === least)
        .map(other => other.slot)
        .sort()[0]
      expect(chosen).toBe(first)
    }
    console.info(
      `call placement: ${String(distinct.size)} distinct cases, ${String(elsewhere)} placed elsewhere`,
    )
    expect(distinct.size).toBeGreaterThan(CASES * 0.9)
    expect(elsewhere).toBeGreaterThan(200)
  })

  const own: SlotStanding = {
    slot: 'local',
    queued: 5,
    capacity: 8,
    resources: [],
    executions: ['pure'],
  }
  const free: SlotStanding = { ...own, slot: 'local-2', queued: 0 }
  const needs: ToolPlacement = { resources: [], execution: 'pure' }
  const rule: PlacementRule = { enabled: true, queueBound: 2 }

  it('stays on its own slot while placing is off, whatever the queues are', () => {
    expect(placeCall({ rule: { ...rule, enabled: false }, needs, own, others: [free] })).toBe(
      'local',
    )
  })

  it('stays on its own slot for a tool that declared nothing', () => {
    expect(placeCall({ rule, needs: undefined, own, others: [free] })).toBe('local')
  })

  it('stays on its own slot while its queue is at the bound, and leaves once it is over', () => {
    expect(placeCall({ rule, needs, own: { ...own, queued: 2 }, others: [free] })).toBe('local')
    expect(placeCall({ rule, needs, own: { ...own, queued: 3 }, others: [free] })).toBe('local-2')
  })

  it('does not go to a slot that lacks what the tool needs, is full, or is no less full', () => {
    const mount: ToolPlacement = { resources: ['workspace-mount'], execution: 'pure' }
    expect(placeCall({ rule, needs: mount, own, others: [free] })).toBe('local')
    expect(placeCall({ rule, needs: { ...needs, execution: 'pty' }, own, others: [free] })).toBe(
      'local',
    )
    expect(placeCall({ rule, needs, own, others: [{ ...free, queued: 1, capacity: 1 }] })).toBe(
      'local',
    )
    expect(placeCall({ rule, needs, own, others: [{ ...free, queued: 5 }] })).toBe('local')
  })
})
