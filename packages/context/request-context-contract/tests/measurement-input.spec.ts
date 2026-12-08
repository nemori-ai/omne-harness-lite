import { expect, it, vi } from 'vitest'
import { judgeModelMessage } from '@omne-harness/model-contract/provider'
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

it('hands the meter the content of the assembled input, frozen, its own arrays and nothing of the chain', async () => {
  const f = createAssemblyFixture()
  const selection = f.sources.values().model
  const assembled = buildModelInput(selection, {
    followUp: 'expected',
    change: 'none',
    continues: null,
    system: [],
    messages: [],
    tools: [],
    toolChoice: 'auto',
    source: adoption,
  })
  const seen: M.AssembledContent[] = []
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
  const content = seen[0] as M.AssembledContent
  expect(Object.keys(content).sort()).toEqual(
    ['messages', 'parameters', 'representation', 'source', 'system', 'toolChoice', 'tools'].sort(),
  )
  for (const key of ['system', 'messages', 'tools', 'parameters'] as const)
    expect(content[key]).toBe(assembled[key])
  expect(Object.isFrozen(content)).toBe(true)
  expect(Object.isFrozen(assembled)).toBe(true)
  expect(Object.isFrozen(assembled.parameters)).toBe(true)
})

it('freezes what is not frozen yet and stops at a judged message, whatever the history holds', async () => {
  const f = createAssemblyFixture()
  const selection = f.sources.values().model
  const said = (id: string) => {
    const done = judgeModelMessage({
      id: `msg_${id.padEnd(22, '0')}`,
      role: 'user',
      blocks: [{ kind: 'text', id, visibility: { toHuman: true, toModel: true }, text: 'hi' }],
    })
    if (!('ok' in done)) throw new Error('fixture message')
    return done.ok
  }
  const history = Array.from({ length: 50 }, (_, at) => said(`m${at}`))
  const assembled = buildModelInput(selection, {
    followUp: 'expected',
    change: 'none',
    continues: null,
    system: [],
    messages: history,
    tools: [],
    toolChoice: 'auto',
    source: adoption,
  })
  expect(assembled.messages[0]).toBe(history[0])
  const preparation = createScriptedPreparationResources<string>({
    meter: createScriptedInputMeter(countingBasis, () => ({ ok: fixtureBudget() })),
  })
  const values = vi.spyOn(Object, 'values')
  await measureCandidate({ access: f.call.access, preparation }, selection, {}, assembled)
  const walked = values.mock.calls.filter(([of]) => history.includes(of as never))
  values.mockRestore()
  expect(walked).toHaveLength(0)
  expect(Object.isFrozen(assembled.messages)).toBe(true)
})

it('freezes an input that holds a null somewhere inside it', async () => {
  const f = createAssemblyFixture()
  const selection = f.sources.values().model
  const assembled = {
    ...buildModelInput(selection, {
      followUp: 'expected',
      change: 'none',
      continues: null,
      system: [],
      messages: [],
      tools: [],
      toolChoice: 'auto',
      source: adoption,
    }),
    parameters: [{ kind: 'stop', value: null }],
  } as never as M.AssembledModelInput
  const preparation = createScriptedPreparationResources<string>({
    meter: createScriptedInputMeter(countingBasis, () => ({ ok: fixtureBudget() })),
  })
  const measured = await measureCandidate(
    { access: f.call.access, preparation },
    selection,
    {},
    assembled,
  )
  expect(measured).toMatchObject({ kind: 'complete' })
  expect(Object.isFrozen(assembled.parameters[0])).toBe(true)
})
