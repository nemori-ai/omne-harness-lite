import type { Kept } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/locality/index.ts'
import { standingAcross, standingOnSlots } from '../../../src/rows/plugin-server/standing.ts'

const V1 = 'a'.repeat(64)
const V2 = 'b'.repeat(64)
const loaded = (version = V1): Kept => ({ kind: 'loaded', version })
const STOPPED: Kept = { kind: 'held', version: V1, reason: 'its calls failed 3 times in a row' }
const FAILED: Kept = { kind: 'failed', version: V1, reason: 'boom' }
const states = (...entries: (readonly [string, Kept])[]) => new Map(entries)
type Told = Readonly<{ states: readonly (readonly [string, Kept])[] }>

describe('how the server stands with the plugins of a tenant, over every worker', () => {
  it('is not in effect where one worker stopped the version or could not load it', () => {
    expect(
      standingAcross(states(['tidy', loaded()]), [states(), states(['tidy', STOPPED])]),
    ).toEqual(states(['tidy', STOPPED]))
    expect(standingAcross(states(['tidy', loaded()]), [states(['tidy', FAILED])])).toEqual(
      states(['tidy', FAILED]),
    )
  })

  it('keeps what this worker says when the others have it in effect, are on another version, or are still loading', () => {
    const here = states(['tidy', loaded()], ['notes', { kind: 'waiting', version: V1, lacks: [] }])
    expect(
      standingAcross(here, [
        states(['tidy', loaded()]),
        states(['tidy', { kind: 'held', version: V2 }]),
        states(['tidy', { kind: 'loading', version: V1, next: 'keep' }], ['notes', STOPPED]),
      ]),
    ).toEqual(here)
  })

  it('has an optional point there only where every worker with the version loaded put its member', () => {
    const with_ = (present: readonly string[], version = V1): Kept => ({
      kind: 'loaded',
      version,
      present,
    })
    expect(
      standingAcross(states(['life', with_(['a.pieces', 'b.cards'])]), [
        states(['life', with_(['b.cards'])]),
        states(['life', with_([], V2)]),
        states(['life', { kind: 'loading', version: V1, next: 'keep' }]),
      ]),
    ).toEqual(states(['life', with_(['b.cards'])]))
    expect(standingAcross(states(['life', with_(['a.pieces'])]), [states()])).toEqual(
      states(['life', with_(['a.pieces'])]),
    )
  })

  it('has an optional member set aside where any worker with the version loaded set it aside, each once', () => {
    const aside = { point: 'a.pieces', key: 'weather', id: '', reason: 'it misfits' }
    const loaded = (set: readonly (typeof aside)[]): Kept => ({
      kind: 'loaded',
      version: V1,
      present: ['a.pieces'],
      ...(set.length > 0 && { aside: set }),
    })
    expect(
      standingAcross(states(['life', loaded([])]), [
        states(['life', loaded([aside])]),
        states(['life', loaded([aside])]),
      ]),
    ).toEqual(states(['life', loaded([aside])]))
    expect(standingAcross(states(['life', loaded([])]), [states(['life', loaded([])])])).toEqual(
      states(['life', loaded([])]),
    )
  })

  it('asks every other worker and none twice; one that cannot be asked leaves it unread, never in effect', async () => {
    const asked: string[] = []
    const ask = (answers: Readonly<Record<string, Asked<Told>>>) => async (slot: string) => {
      asked.push(slot)
      return answers[slot] ?? { kind: 'absent' }
    }
    const here = states(['tidy', loaded()])
    const slots = ['worker-1', 'worker-2', 'worker-3']
    const stopped: Asked<Told> = { kind: 'answered', answer: { states: [['tidy', STOPPED]] } }
    expect(await standingOnSlots(here, slots, 'worker-1', ask({ 'worker-3': stopped }))).toEqual(
      states(['tidy', STOPPED]),
    )
    expect(asked).toEqual(['worker-2', 'worker-3'])
    for (const lost of [
      { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
    ] as const)
      expect(await standingOnSlots(here, slots, 'worker-1', ask({ 'worker-2': lost }))).toBe(
        undefined,
      )
    expect(await standingOnSlots(here, slots, 'worker-1', ask({}))).toEqual(here)
  })
})
