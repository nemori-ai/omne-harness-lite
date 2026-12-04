import { expect, it } from 'vitest'
import { assemble, fixture } from './fixtures.js'

// The fixture profile has a 1000-token window and an 80% trigger; this one may answer 500 tokens.
async function parametersAt(
  amount: string,
  parameters: readonly unknown[] = [],
  others: (
    base: ReturnType<ReturnType<typeof fixture>['budget']>['checks'][number],
  ) => readonly unknown[] = () => [],
) {
  const f = fixture()
  const profile = f.input.selection.profile
  const context = { ...profile.definition.context, output: { provided: '500', upstream: [] } }
  const input = {
    ...f.input,
    selection: {
      ...f.input.selection,
      profile: { ...profile, definition: { ...profile.definition, context } },
      parameters,
    },
  } as typeof f.input
  const ports = {
    ...f.ports,
    meter: {
      ...f.ports.meter,
      measure: async () => {
        const budget = f.budget(amount)
        const checks = [...others(budget.checks[0]!), ...budget.checks] as typeof budget.checks
        return { ok: { ...budget, checks } }
      },
    },
  }
  const result = await assemble(input, ports, f.policies)
  if (result.kind !== 'candidate-before-extension') throw new Error(result.kind)
  return result.candidate.assembled.parameters
}

it('sends a request that fits with its largest output with the parameters unchanged', async () => {
  expect(await parametersAt('500')).toEqual([])
})

it('carries the output limit the input leaves in the window once input and output exceed it', async () => {
  expect(await parametersAt('600')).toEqual([{ kind: 'max-output-tokens', value: '400' }])
})

it('keeps a smaller output limit the selection already applied', async () => {
  const applied = { kind: 'max-output-tokens', value: '300' }
  const source = fixture().input.selection.profile.adoption
  const parameters = [{ supplier: source, applied, origin: { kind: 'default', source } }]
  expect(await parametersAt('600', parameters)).toEqual([applied])
})

it('reads the input of the whole request: the largest input estimate, not other metrics or subjects', async () => {
  const measured = (amount: string) => ({
    kind: 'exact',
    amount,
    method: fixture().input.selection.profile.adoption,
  })
  const others = (base: Record<string, unknown>) => [
    { ...base, measurement: measured('500') },
    { ...base, metric: 'request-bytes', measurement: measured('990') },
    { ...base, subject: 'fixed-part', measurement: measured('790') },
  ]
  expect(await parametersAt('600', [], others as never)).toEqual([
    { kind: 'max-output-tokens', value: '400' },
  ])
})
