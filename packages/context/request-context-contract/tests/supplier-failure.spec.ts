import { describe, expect, it } from 'vitest'
import { adoption, assemble, fixture, type Ports } from './fixtures.js'

const failures = {
  invalid: { kind: 'invalid', field: '/messages/1/blocks/0', reason: 'orphan-tool-call' },
  unsupported: { kind: 'unsupported', field: 'image', adapter: adoption },
  denied: { kind: 'denied', action: 'plan' },
  unavailable: { kind: 'unavailable', dependency: 'supplier', diagnostic: 'down' },
} as const
const kinds = ['invalid', 'unsupported', 'denied', 'unavailable'] as const

const answers = (step: 'preparation' | 'meter') => ({
  invalid: {
    kind: 'invalid',
    field: `${step}./messages/1/blocks/0`,
    reason: 'refused-by-model',
    model: failures.invalid,
  },
  unsupported: {
    kind: 'invalid',
    field: `${step}.image`,
    reason: 'refused-by-model',
    model: failures.unsupported,
  },
  denied: { kind: 'denied', action: 'assemble', diagnostic: `Model ${step} refused plan` },
  unavailable: { kind: 'unavailable', owner: step },
})

describe('a failure of a supplier keeps its kind', () => {
  it.each(kinds)('the rules answer %s', async kind => {
    const f = fixture()
    const result = await assemble(
      f.input,
      { ...f.ports, plan: () => ({ failure: failures[kind] }) },
      f.policies,
    )
    expect(result).toEqual(expect.objectContaining(answers('preparation')[kind]))
  })

  it.each(kinds)('the meter answers %s', async kind => {
    const f = fixture()
    const meter = { ...f.ports.meter, measure: async () => ({ failure: failures[kind] }) }
    const result = await assemble(f.input, { ...f.ports, meter }, f.policies)
    expect(result).toEqual(expect.objectContaining(answers('meter')[kind]))
  })
})

describe('a preparation that asks nothing', () => {
  type Planned = Parameters<NonNullable<Ports['plan']>>[0]
  const planning = (seen: Planned[]) =>
    ((value: Planned) => {
      seen.push(value)
      return {
        ok: {
          parameters: [],
          representation: {
            kind: 'materialized' as const,
            adoption: value.assembled.representation,
            tokenInput: { kind: 'null' as const },
            media: [],
            requestBytes: '103',
          },
        },
      }
    }) satisfies NonNullable<Ports['plan']>
  const declared = (seen: readonly Planned[]) =>
    seen.map(value => [value.assembled.messages.length > 0, value.unfinished ?? false])

  it('has its candidate planned as unfinished: no request is made of it as it ends', async () => {
    const f = fixture()
    const seen: Planned[] = []
    await assemble(
      { ...f.input, asksNothing: true },
      { ...f.ports, plan: planning(seen) },
      f.policies,
    )
    expect(declared(seen)).toContainEqual([true, true])
    expect(declared(seen).filter(([whole]) => whole)).toEqual([[true, true]])
  })

  it('is the only one: the candidate of a request to send is planned as a request', async () => {
    const f = fixture()
    const seen: Planned[] = []
    await assemble(f.input, { ...f.ports, plan: planning(seen) }, f.policies)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.map(value => value.unfinished ?? false)).toEqual(seen.map(() => false))
  })
})
