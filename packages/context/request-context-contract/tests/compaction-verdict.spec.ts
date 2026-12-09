import { describe, expect, it } from 'vitest'
import {
  compactionVerdictOf,
  type CompactionQuestion,
  type PrefixChange,
} from '../src/compaction-verdict.ts'
import { assemble, fixture } from './fixtures.ts'

const DUE: PrefixChange = { alive: true, sharePercent: 40 }
const asked = (over: Partial<CompactionQuestion> = {}): CompactionQuestion => ({
  entered: false,
  overBudget: false,
  requested: false,
  prefixChange: null,
  reloadPercent: 40,
  ...over,
})
const compact = (source: string) => ({ kind: 'compact', source })
const NONE = { kind: 'none' }

// Table C-2 of the design: one preparation judges once whether to compact. The first row that holds decides.
describe('whether a preparation compacts, and for which source', () => {
  it('row 1: after it went through a compaction it judges none again; still over the budget, it cannot fit', () => {
    expect(compactionVerdictOf(asked({ entered: true }))).toEqual(NONE)
    expect(compactionVerdictOf(asked({ entered: true, overBudget: true }))).toEqual({
      kind: 'cannot-fit',
    })
    // A request and a prefix that must change count as consumed by that compaction.
    expect(
      compactionVerdictOf(asked({ entered: true, requested: true, prefixChange: DUE })),
    ).toEqual(NONE)
  })

  it('row 2: over the trigger line or a hard limit it compacts for the budget, whatever else holds', () => {
    expect(compactionVerdictOf(asked({ overBudget: true }))).toEqual(compact('budget'))
    expect(
      compactionVerdictOf(asked({ overBudget: true, requested: true, prefixChange: DUE })),
    ).toEqual(compact('budget'))
  })

  it('row 3: a request nothing has consumed compacts as requested, before a prefix that must change is looked at', () => {
    expect(compactionVerdictOf(asked({ requested: true }))).toEqual(compact('requested'))
    expect(compactionVerdictOf(asked({ requested: true, prefixChange: DUE }))).toEqual(
      compact('requested'),
    )
  })

  it('row 4: a prefix that must change compacts first while the entry lives and the share is at the line or above', () => {
    expect(compactionVerdictOf(asked({ prefixChange: DUE }))).toEqual(
      compact('before-prefix-change'),
    )
    expect(
      compactionVerdictOf(asked({ prefixChange: { alive: true, sharePercent: 85.5 } })),
    ).toEqual(compact('before-prefix-change'))
    expect(compactionVerdictOf(asked({ prefixChange: DUE, reloadPercent: 25 }))).toEqual(
      compact('before-prefix-change'),
    )
  })

  it('row 4 does not hold under the line, once the entry expired, where one of the three cannot be told, or with no line configured', () => {
    const not: Partial<CompactionQuestion>[] = [
      { prefixChange: { alive: true, sharePercent: 39.9 } },
      { prefixChange: { alive: false, sharePercent: 90 } },
      { prefixChange: { alive: null, sharePercent: 90 } },
      { prefixChange: { alive: true, sharePercent: null } },
      { prefixChange: DUE, reloadPercent: null },
      { prefixChange: DUE, reloadPercent: 41 },
    ]
    for (const each of not)
      expect(compactionVerdictOf(asked(each)), JSON.stringify(each)).toEqual(NONE)
  })

  it('row 5: nothing of the above, no compaction', () => {
    expect(compactionVerdictOf(asked())).toEqual(NONE)
    expect(compactionVerdictOf(asked({ reloadPercent: null }))).toEqual(NONE)
  })
})

describe('an assembly that is to compact says what for', () => {
  // The meter of the fixture reports 900 of 1000 for the whole request and 1 for its fixed part.
  const over = () => {
    const f = fixture()
    let calls = 0
    const measure = async () => ({ ok: f.budget((calls += 1) % 2 ? '900' : '1') })
    return { ...f, ports: { ...f.ports, meter: { ...f.ports.meter, measure } } }
  }

  it('the budget, where the request is over the trigger line', async () => {
    const f = over()
    expect(await assemble(f.input, f.ports, f.policies)).toMatchObject({
      kind: 'needs-compaction',
      calledFor: 'budget',
    })
    const asked = { ...f.input, compactionRequested: true as const }
    expect(await assemble(asked, over().ports, f.policies)).toMatchObject({
      kind: 'needs-compaction',
      calledFor: 'budget',
    })
  })

  it('the request of the session, where one is held and the request fits', async () => {
    const f = fixture()
    const asked = { ...f.input, compactionRequested: true as const }
    const result = await assemble(asked, f.ports, f.policies)
    expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    expect(result.candidate.verdict.kind).toBe('fits')
    expect(result.goals).toEqual([{ metric: 'input-tokens', relation: 'at-most', limit: '800' }])
  })

  it('nothing again once this preparation went through a compaction: the request held counts as consumed', async () => {
    const f = fixture()
    const entered = {
      ...f.input,
      compactionRequested: true as const,
      previous: { candidate: f.input.identity.candidate, enteredCompaction: true },
    }
    expect((await assemble(entered, f.ports, f.policies)).kind).toBe('candidate-before-extension')
    expect((await assemble(f.input, fixture().ports, f.policies)).kind).toBe(
      'candidate-before-extension',
    )
  })
})
