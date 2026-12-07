import { isDeepStrictEqual } from 'node:util'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ExecutionRevision, LoopData } from '@omne-harness/agent-contract'
import { graphDecider, type GraphDecider, type LoopFolded } from '../src/engine/graph-decider.ts'
import { OFFICIAL_GRAPH } from '../src/official-loop/graph.ts'

const BUDGET = { transitions: 50 }
const official = () => graphDecider(OFFICIAL_GRAPH, BUDGET, 'attended')
const conversing = {
  get: (call: number): LoopData =>
    call % 2 === 1 ? { progression: 'continue' } : { ok: true, text: 'x', actions: [] },
}
const at = (read: number) => `revision-${read}` as ExecutionRevision
const readOf = (read: number, fed: number) => ({
  revision: at(read),
  fed: Array.from({ length: fed }, (_, index) => index + 1),
  calls: [],
})

type Deciding = Pick<GraphDecider, 'wake' | 'standing'>

// After each read a drive wakes its decider on, what the decider stands at is what a decider started afresh folds of that read.
function agrees(living: Deciding, reads: readonly number[]): boolean {
  let fed = 0
  return reads.every((more, index) => {
    fed += more
    const read = readOf(index + 1, fed)
    living.wake(read, conversing)
    const afresh = official()
    afresh.wake(read, conversing)
    const [stood, fresh] = [living.standing(), afresh.standing()]
    if (stood === null || fresh === null || stood.revision !== read.revision) return false
    return isDeepStrictEqual(
      [stood.root, stood.detached, stood.exits],
      [fresh.root, fresh.detached, fresh.exits],
    )
  })
}

describe('where a decider stands, with the revision of the read it folded (AG-56)', () => {
  it('stands nowhere before the first read is folded', () => {
    expect(official().standing()).toBeNull()
  })

  it('stands where the record of the read folds, under the revision of that read', () => {
    const decider = official()
    decider.wake(readOf(7, 1), conversing)
    expect(decider.standing()).toEqual({
      revision: at(7),
      root: { node: 'model', call: 2, walked: expect.any(Array), shares: null },
      detached: [],
      exits: expect.arrayContaining([{ node: 'take', exit: 'taken', to: 'model', times: 1 }]),
    })
    decider.wake(readOf(9, 1), conversing)
    expect(decider.standing()).toMatchObject({ revision: at(9), root: { node: 'model', call: 2 } })
  })

  it('counts the ways walked as the standing it would end on counts them, at every read (C406)', () => {
    const decider = official()
    for (const fed of [1, 2, 5, 8]) {
      decider.wake(readOf(fed, fed), conversing)
      expect(decider.standing()!.exits).toEqual(
        official().standingAfter(readOf(fed, fed), conversing).exits,
      )
    }
    expect(decider.standing()!.exits).toContainEqual({
      node: 'take',
      exit: 'taken',
      to: 'model',
      times: 4,
    })
  })

  it('folds on across any reads to the standing and the revision a decider started afresh has of the last one', () => {
    fc.assert(
      fc.property(fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 16 }), reads => {
        expect(agrees(official(), reads)).toBe(true)
      }),
      { seed: 20261207, numRuns: 200 },
    )
  })

  it('negative control: a decider that names the revision of a read it has not folded does not agree', () => {
    const inner = official()
    let folded: LoopFolded = readOf(0, 0)
    const early: Deciding = {
      wake(read, answers) {
        const woke = inner.wake({ ...folded, revision: read.revision }, answers)
        folded = read
        return woke
      },
      standing: () => inner.standing(),
    }
    expect(agrees(early, [1, 1])).toBe(false)
  })

  it('negative control: a decider that answers the standing it kept from an earlier read does not agree', () => {
    const inner = official()
    let kept: ReturnType<Deciding['standing']> = null
    const stale: Deciding = {
      wake: (read, answers) => inner.wake(read, answers),
      standing: () => (kept ??= inner.standing()),
    }
    expect(agrees(stale, [1, 1])).toBe(false)
  })

  it('tells whoever watches once after every wake, also one that folded only in part or threw', () => {
    let woken = 0
    const decider = graphDecider(OFFICIAL_GRAPH, BUDGET, 'attended', () => (woken += 1))
    decider.wake(readOf(1, 1), conversing)
    expect(woken).toBe(1)
    decider.wake({ revision: at(2), fed: [1, 5], calls: [] }, conversing)
    expect(woken).toBe(2)
    expect(() => decider.wake(readOf(3, 2), new Map())).toThrow()
    expect(woken).toBe(3)
  })

  it('stands nowhere once a read was folded only in part: the record answers a call the graph never asked', () => {
    const decider = official()
    decider.wake(readOf(1, 1), conversing)
    expect(decider.standing()).not.toBeNull()
    const woke = decider.wake({ revision: at(2), fed: [1, 5], calls: [] }, conversing)
    expect(woke).toMatchObject({ kind: 'diverged', call: 5 })
    expect(decider.standing()).toBeNull()
  })

  it('stands nowhere once a wake threw part way: the record feeds a call with no answer', () => {
    const decider = official()
    const first = new Map<number, LoopData>([[1, { progression: 'continue' }]])
    decider.wake(readOf(1, 1), first)
    expect(() => decider.wake(readOf(2, 2), first)).toThrow('feeds call 2 with no answer')
    expect(decider.standing()).toBeNull()
  })
})
