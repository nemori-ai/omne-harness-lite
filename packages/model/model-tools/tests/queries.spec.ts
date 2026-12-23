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
          parameters: {
            prompt: 'required, text, up to 32000 characters',
            quality: 'one of low, high',
          },
          guide:
            'there is no usage guide for this model: what is declared here is all that is known of it.',
        },
      ],
    })
  })

  it('gives the card of a guided model: the tasks to copy, each note with its basis, and what is not known', async () => {
    const world = createWorld()
    const at = 'https://a.example/video'
    const read = (says: string) => ({ says, basis: { kind: 'documented', on: '2026-12-24', at } })
    const tried = (says: string) => ({ says, basis: { kind: 'measured', on: '2026-12-05' } })
    const image = { kind: 'media', modality: 'image', max: '3', maxBytes: '9', mediaTypes: [] }
    const guide = {
      tasks: [
        { task: 'text-to-video', parameters: { prompt: 'rain' } },
        { task: 'references-to-video', parameters: { prompt: 'the boat of Image 1', images: 1 } },
      ],
      media: { images: [read('Named Image 1 in the prompt.')] },
      leftOut: [],
      prompt: [read('Shots by time.')],
      pitfalls: [],
      cost: [tried('4 seconds cost 0.4 USD.')],
      notMeasured: [read('images: no call has tried them.')],
      notFound: ['How long a prompt may be.'],
    }
    world.state.profiles = [
      resolved('generation', 'a/film', { guide } as never, {
        output: ['video'],
        maxProducts: '1',
        parameters: [
          { name: 'prompt', required: true, value: { kind: 'text', maxLength: '99' } },
          { name: 'firstFrame', required: false, value: { ...image, max: '1' } },
          { name: 'images', required: false, value: image },
        ],
        rules: [{ kind: 'apart', one: ['firstFrame'], other: ['images'] }],
      }),
    ]
    const ask = async (args: ModelsArguments) =>
      (valueOf((await run(world.source(), args)).text).models as Record<string, unknown>[])[0]
    expect(await ask({ command: 'search', params: { kind: 'generation' } })).toMatchObject({
      tasks: ['text-to-video', 'references-to-video'],
    })
    const card = await ask({ command: 'inspect', params: { model: 'a/film' } })
    expect(card).toMatchObject({
      parameters: {
        prompt: 'required, text, up to 99 characters',
        firstFrame: 'one picture, any type',
        images: 'up to 3 pictures, any type',
      },
      rules: ['firstFrame cannot be given together with images'],
      tasks: [
        { task: 'text-to-video', parameters: { prompt: 'rain' } },
        {
          task: 'references-to-video',
          parameters: { prompt: 'the boat of Image 1', images: ['<images reference 1>'] },
        },
      ],
      media: { images: ['Named Image 1 in the prompt. [1]'] },
      prompt: ['Shots by time. [1]'],
      cost: ['4 seconds cost 0.4 USD. (measured 2026-12-05)'],
      notMeasured: ['images: no call has tried them. [1]'],
      notFound: ['How long a prompt may be.'],
      sources: [`[1] ${at} (read 2026-12-24)`],
    })
    for (const absent of ['price', 'guide', 'leftOut', 'pitfalls'])
      expect(card).not.toHaveProperty(absent)
  })

  const VOICES = Array.from({ length: 250 }, (_, index) => `voice-${String(index)}`)
  const speaker = () => {
    const world = createWorld()
    const parameters = [
      { name: 'text', required: true, value: { kind: 'text', maxLength: '100' } },
      { name: 'voice', required: false, value: { kind: 'choice', values: VOICES } },
    ]
    world.state.profiles = [
      resolved('generation', 'a/speak', {}, { output: ['voice'], parameters }),
    ]
    return world
  }

  it('gives a long list of values by its start and its length, and the rest page by page', async () => {
    const world = speaker()
    const inspect = async (params: Record<string, unknown>) =>
      valueOf(
        (
          await run(world.source(), {
            command: 'inspect',
            params: { model: 'a/speak', kind: 'generation', ...params },
          } as never)
        ).text,
      )
    const card = (await inspect({})).models as { parameters: Record<string, string> }[]
    expect(card[0]?.parameters['voice']).toBe(
      `one of 250 values: ${VOICES.slice(0, 12).join(', ')}; for the rest inspect with values: "voice" and after: "voice-11"`,
    )
    const read: unknown[] = []
    for (let after: string | undefined; ;) {
      const page = await inspect({ values: 'voice', ...(after === undefined ? {} : { after }) })
      expect(page).toMatchObject({ model: 'a/speak', parameter: 'voice', of: 250 })
      read.push(...(page.values as unknown[]))
      if (page.next === undefined) break
      after = page.next as string
    }
    expect(read).toEqual(VOICES)
    expect(await inspect({ values: 'voice', after: 'voice-3', limit: 2 })).toMatchObject({
      values: ['voice-4', 'voice-5'],
      next: 'voice-5',
    })
  })

  it('refuses a page of a parameter that has no list, and one after a value it does not have', async () => {
    const world = speaker()
    const ask = (params: Record<string, unknown>) =>
      run(world.source(), {
        command: 'inspect',
        params: { model: 'a/speak', ...params },
      } as never)
    await expect(ask({ values: 'text' })).rejects.toThrow(
      'a/speak has no list of values for text; it has one for voice.',
    )
    await expect(ask({ values: 'voice', after: 'nobody' })).rejects.toThrow(
      'voice of a/speak has no value nobody to go on after.',
    )
    await expect(ask({ after: 'voice-1' })).rejects.toThrow('after and limit go with values')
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
