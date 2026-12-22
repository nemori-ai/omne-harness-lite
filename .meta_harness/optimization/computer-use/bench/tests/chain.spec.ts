import { describe, expect, it } from 'vitest'
import { breakOf, budgetOf, causeOf, LINKS, type Link, type Run, type Step } from '../src/chain.ts'

const sound = Object.fromEntries(LINKS.map(link => [link, 'held'])) as Record<Link, 'held'>
const step = (links: Step['links'], more: Partial<Step> = {}): Step => ({
  id: 's1',
  cell: 'native / field / fill',
  links,
  ...more,
})
const failed = (...steps: Step[]): Run => ({ task: 't', passed: false, steps })

describe('planted breaks', () => {
  it.each(LINKS)('blames %s and nothing behind it', link => {
    const behind = LINKS.slice(LINKS.indexOf(link))
    const links = {
      ...sound,
      ...Object.fromEntries(behind.map(one => [one, 'broken' as const])),
    }
    expect(causeOf(failed(step(links)))).toMatchObject({ kind: 'link', link })
  })

  it.each(LINKS)('says there is no evidence at %s instead of blaming a later link', link => {
    const { [link]: _, ...known } = { ...sound, judged: 'broken' as const }
    expect(breakOf(step(known))).toEqual({ kind: 'no-evidence', link })
  })
})

describe('the main cause of a run', () => {
  it('passes over a loss that a later step made good', () => {
    const run = failed(
      step({ ...sound, chosen: 'broken' }, { recoveredBy: 's2' }),
      step({ ...sound, received: 'broken' }, { id: 's2' }),
    )
    expect(causeOf(run)).toMatchObject({ kind: 'link', link: 'received', step: 's2' })
  })

  it('refuses a recovery that no later step made, so a real loss is never called planning', () => {
    const lost = { ...sound, received: 'broken' as const }
    const [first, second] = [step(lost), step(lost, { id: 's2' })]
    for (const steps of [
      [{ ...first, recoveredBy: 'gone' }],
      [{ ...first, recoveredBy: 's1' }],
      [step(sound), { ...second, recoveredBy: 's1' }],
      [
        { ...first, recoveredBy: 's2' },
        { ...second, recoveredBy: 's1' },
      ],
    ])
      expect(() => causeOf(failed(...steps))).toThrow('not made good by a later step')
    expect(() => causeOf(failed(first, first))).toThrow('share an id')
  })

  it('does not call a run without a single step a bad plan', () => {
    expect(causeOf(failed())).toEqual({ kind: 'no-evidence', link: 'present', step: '' })
  })

  it('calls it planning only when every step was sound', () => {
    expect(causeOf(failed(step(sound)))).toEqual({ kind: 'planning' })
  })

  it('sets a broken rig, task or check apart before looking at any step', () => {
    const run = { ...failed(step({ ...sound, sent: 'broken' })), fault: 'check' as const }
    expect(causeOf(run)).toEqual({ kind: 'fault', fault: 'check' })
  })
})

it('puts every run in exactly one place', () => {
  const runs: Run[] = [
    { task: 'a', passed: true, steps: [] },
    { task: 'b', passed: false, fault: 'rig', steps: [] },
    failed(step(sound)),
    failed(step({ ...sound, sent: 'broken' })),
    failed(step({ ...sound, sent: 'broken' })),
    failed(step({ present: 'held' })),
    failed(step({ ...sound, chosen: 'broken' }, { recoveredBy: 's2' }), step(sound, { id: 's2' })),
  ]
  const budget = budgetOf(runs)
  expect(budget).toEqual({
    runs: 7,
    passed: 1,
    planning: 2,
    faults: { rig: 1 },
    links: { sent: 2 },
    noEvidence: { observed: 1 },
    cells: { 'native / field / fill / sent': 2 },
    recovered: { chosen: 1 },
  })
  const parts = [budget.faults, budget.links, budget.noEvidence].flatMap(part =>
    Object.values(part),
  )
  expect(budget.passed + budget.planning + parts.reduce((sum, n) => sum + n, 0)).toBe(budget.runs)
})
