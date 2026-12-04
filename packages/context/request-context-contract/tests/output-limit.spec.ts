import { expect, it } from 'vitest'
import { assemble, fixture } from './fixtures.js'

// The fixture profile has a 1000-token window and an 80% trigger; this one may answer 500 tokens.
async function parametersAt(amount: string, parameters: readonly unknown[] = []) {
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
    meter: { ...f.ports.meter, measure: async () => ({ ok: f.budget(amount) }) },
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
