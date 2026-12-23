import { describe, expect, it } from 'vitest'
import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import {
  attachModels,
  modelsExecutor,
  type ModelsArguments,
  type ModelsCallSource,
} from '../src/index.ts'
import { createWorld, resolved } from './world.ts'

const LLM_DEFINITION = {
  input: ['text', 'image'],
  context: {
    window: { provided: '200000' },
    input: null,
    output: { provided: '32000' },
    compactionTriggerPercent: '80',
  },
  limits: [{ metric: 'image-bytes', provided: '5242880' }],
  parameters: [{ kind: 'temperature', value: 1 }],
  reasoningEfforts: ['low', 'high'],
}

function run(source: ModelsCallSource | undefined, args: ModelsArguments) {
  const context = { signal: new AbortController().signal } as ToolExecutionContext
  if (source !== undefined)
    attachModels(
      {
        context,
        limits: {},
        finish: async () => ({ ok: undefined }),
      } as unknown as ToolExecutionScope,
      source,
    )
  return modelsExecutor.execute(args, null, context)
}

const valueOf = (text: string) =>
  JSON.parse(text.slice(text.indexOf('\n') + 1)) as Record<string, unknown>

describe('Models search reads the model list a person reads', () => {
  it('gives each model its provider and the facts of the model list, without the reason of a model turned off', async () => {
    const world = createWorld()
    world.state.profiles = [
      resolved('llm', 'a/usable', { defaultReasoningEffort: 'high' }, LLM_DEFINITION),
      resolved('llm', 'a/off', { selectable: false, reasons: ['not-enabled'] }),
      resolved('llm', 'a/keyless', { credential: 'missing' }),
      resolved('decisions', 'a/judge'),
    ]
    const said = await run(world.source(), { command: 'search', params: { kind: 'llm' } })
    expect(said.text.split('\n')[0]).toBe('done Models search')
    expect(valueOf(said.text)).toEqual({
      models: [
        {
          model: 'a/usable',
          provider: 'openrouter',
          kind: 'llm',
          input: ['text', 'image'],
          output: ['text'],
          usable: true,
          enabled: true,
          key: 'available',
          reasoningEfforts: ['low', 'high'],
          defaultReasoningEffort: 'high',
        },
        {
          model: 'a/off',
          provider: 'openrouter',
          kind: 'llm',
          input: ['text'],
          output: ['text'],
          usable: false,
          enabled: false,
          key: 'available',
          reasoningEfforts: [],
        },
        {
          model: 'a/keyless',
          provider: 'openrouter',
          kind: 'llm',
          input: ['text'],
          output: ['text'],
          usable: true,
          enabled: true,
          key: 'missing',
          reasoningEfforts: [],
        },
      ],
      supply: { llm: { state: 'ready' } },
    })
    expect(said).not.toHaveProperty('data')
  })

  it('lists every kind when none is asked, and narrows by the modalities a model takes and gives', async () => {
    const world = createWorld()
    world.state.profiles = [
      resolved('llm', 'a/usable', {}, LLM_DEFINITION),
      resolved('decisions', 'a/judge'),
    ]
    const every = valueOf((await run(world.source(), { command: 'search', params: {} })).text)
    expect((every.models as { model: string }[]).map(item => item.model)).toEqual([
      'a/usable',
      'a/judge',
    ])
    expect(Object.keys(every.supply as object)).toEqual(['llm', 'decisions', 'live', 'generation'])
    const seeing = valueOf(
      (await run(world.source(), { command: 'search', params: { input: ['image'] } })).text,
    )
    expect((seeing.models as { model: string }[]).map(item => item.model)).toEqual(['a/usable'])
  })

  it('gives a program the value its text shows', async () => {
    const world = createWorld()
    world.state.profiles = [resolved('decisions', 'a/judge')]
    const said = await run(world.source(true), { command: 'search', params: { kind: 'decisions' } })
    expect(said.data).toEqual(valueOf(said.text))
  })
})

describe('Models providers and inspect', () => {
  it('counts the models each provider has on, by kind, with whether its key can be used', async () => {
    const world = createWorld()
    world.state.profiles = [
      resolved('llm', 'a/one'),
      resolved('llm', 'a/two', { selectable: false, reasons: ['not-enabled'] }),
      resolved('decisions', 'a/judge'),
    ]
    expect(valueOf((await run(world.source(), { command: 'providers', params: {} })).text)).toEqual(
      {
        providers: [
          {
            provider: 'openrouter',
            key: 'available',
            kinds: { llm: { on: 1, all: 2 }, decisions: { on: 1, all: 1 } },
          },
        ],
      },
    )
  })

  it('gives the facts a choice needs and not where the profile comes from', async () => {
    const world = createWorld()
    world.state.profiles = [
      resolved('llm', 'a/usable', { defaultReasoningEffort: 'high' }, LLM_DEFINITION),
    ]
    const said = await run(world.source(), { command: 'inspect', params: { model: 'a/usable' } })
    expect(valueOf(said.text)).toEqual({
      models: [
        {
          model: 'a/usable',
          provider: 'openrouter',
          kind: 'llm',
          input: ['text', 'image'],
          output: ['text'],
          usable: true,
          enabled: true,
          key: 'available',
          defaultReasoningEffort: 'high',
          usage: 'token',
          price: 'not known before a call; its cost is recorded after it',
          window: '200000',
          maxOutput: '32000',
          limits: [{ metric: 'image-bytes', max: '5242880' }],
          parameters: ['temperature'],
          reasoningEfforts: ['low', 'high'],
        },
      ],
    })
    expect(said.text).not.toMatch(/revision|adoption|factory|scope/u)
  })

  it('gives the facts of a generation model: what it makes, how many, and the parameters it takes', async () => {
    const world = createWorld()
    const parameters = [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
      { name: 'quality', required: false, value: { kind: 'choice', values: ['low', 'high'] } },
    ]
    world.state.profiles = [
      resolved('generation', 'a/draw', {}, { output: ['image'], maxProducts: '4', parameters }),
    ]
    const found = valueOf(
      (await run(world.source(), { command: 'search', params: { kind: 'generation' } })).text,
    )
    expect((found.models as { model: string; kind: string }[]).map(each => each.kind)).toEqual([
      'generation',
    ])
    const said = await run(world.source(), {
      command: 'inspect',
      params: { model: 'a/draw', kind: 'generation' },
    })
    expect(valueOf(said.text)).toEqual({
      models: [
        {
          model: 'a/draw',
          provider: 'openrouter',
          kind: 'generation',
          input: ['text'],
          output: ['image'],
          usable: true,
          enabled: true,
          key: 'available',
          usage: 'upstream',
          price: 'not known before a call; its cost is recorded after it',
          products: 'image',
          maxProducts: '4',
          parameters: [
            { name: 'prompt', required: true, kind: 'text', maxLength: '32000' },
            { name: 'quality', required: false, kind: 'choice', values: ['low', 'high'] },
          ],
        },
      ],
    })
  })

  it('says no model has that name when none resolves', async () => {
    const world = createWorld()
    await expect(
      run(world.source(), { command: 'inspect', params: { model: 'nobody', kind: 'llm' } }),
    ).rejects.toThrow(
      'no model is named nobody among the llm models. Use search to list the models.',
    )
  })
})

describe('Models answers a failure with its reason', () => {
  it.each([
    [
      'a refusal of Model',
      (world: ReturnType<typeof createWorld>) =>
        (world.state.failure = { kind: 'denied', action: 'list' }),
      'you may not read the model list of this tenant.',
    ],
    [
      'an unavailable Model',
      (world: ReturnType<typeof createWorld>) =>
        (world.state.failure = { kind: 'unavailable', dependency: 'model', diagnostic: 'down' }),
      'the model list cannot be read now. Try again later.',
    ],
    [
      'a Model that throws',
      (world: ReturnType<typeof createWorld>) => (world.state.throws = true),
      'the model list cannot be read now. Try again later.',
    ],
    [
      'an absent profile service',
      (world: ReturnType<typeof createWorld>) => (world.state.present = false),
      'the model list cannot be read now. Try again later.',
    ],
  ])('%s', async (_name, arrange, reason) => {
    const world = createWorld()
    arrange(world)
    await expect(run(world.source(), { command: 'search', params: {} })).rejects.toThrow(reason)
  })

  it('a call with nothing attached cannot reach the models', async () => {
    await expect(run(undefined, { command: 'providers', params: {} })).rejects.toThrow(
      'the models of this tenant cannot be reached from this call now. Try again later.',
    )
  })
})
