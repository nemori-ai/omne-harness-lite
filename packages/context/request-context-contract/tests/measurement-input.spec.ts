import { expect, it } from 'vitest'
import type * as M from '@omne-harness/model-contract'
import {
  createAssemblyFixture,
  createScriptedInputMeter,
  createScriptedPreparationResources,
  fixtureBudget,
  countingBasis,
} from '@omne-harness/request-context-contract/testing'
import { measureCandidate } from '../src/measurement.js'
import { buildModelInput } from '../src/model-input.js'
import { adoption } from './fixtures.js'

it('hands the meter the assembled input itself, frozen, not a copy of it', async () => {
  const f = createAssemblyFixture()
  const selection = f.sources.values().model
  const assembled = buildModelInput(selection, {
    system: [],
    messages: [],
    tools: [],
    toolChoice: 'auto',
    source: adoption,
  })
  const seen: M.AssembledModelInput[] = []
  const preparation = createScriptedPreparationResources<string>({
    meter: createScriptedInputMeter(countingBasis, measured => {
      seen.push(measured.assembled)
      return { ok: fixtureBudget() }
    }),
  })
  const measured = await measureCandidate(
    { access: f.call.access, preparation },
    selection,
    {},
    assembled,
  )
  expect(measured).toMatchObject({ kind: 'complete' })
  expect(seen).toHaveLength(1)
  expect(seen[0]).toBe(assembled)
  expect(Object.isFrozen(assembled)).toBe(true)
  expect(Object.isFrozen(assembled.parameters)).toBe(true)
})
