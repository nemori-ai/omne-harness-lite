import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  callFailureText,
  deriveDefinition,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  createModelsAuthor,
  modelsCommandNames,
  modelsContract,
  modelsParameterCodec,
  modelsToolModule,
} from '../src/index.ts'

const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 4096,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 1024,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function author() {
  const created = createModelsAuthor(json({ resultMaxBytes: 65_536 }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const read = readToolRegistration(created.ok)
  if (read?.kind !== 'commands') throw new Error('commands')
  const definition = deriveDefinition(
    { asset: { name: 'Models', adoption: modelsToolModule.executor }, requiredCapabilities: [] },
    created.ok.facts,
  )
  return { created: created.ok, definition }
}

describe('the Models declaration', () => {
  it('is one wrapped declaration with help, the query commands and the calls', () => {
    const { definition } = author()
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    if (definition.kind !== 'commands') throw new Error('commands')
    expect(definition.encoding).toBe('wrapped')
    const calls = ['generate', 'chat', 'decide', 'embed', 'rerank']
    const names = ['help', 'providers', 'search', 'inspect', ...calls]
    expect(definition.commands.map(item => item.name)).toEqual(names)
    expect(modelsCommandNames).toEqual(names)
    expect(definition.backgroundAllowed).toBe(true)
    expect(
      definition.commands.flatMap(item =>
        item.background === undefined ? [] : [[item.name, item.background]],
      ),
    ).toEqual([
      ['generate', { unless: [], start: 'launch' }],
      ['chat', { unless: [] }],
      ['decide', { unless: [] }],
      ['embed', { unless: [] }],
      ['rerank', { unless: [] }],
    ])
  })

  it('lets a chat and a decide ask for the background, and says how long they wait in front', () => {
    const { definition } = author()
    for (const [name, params] of [
      ['chat', { model: 'm', prompt: 'hi', run_in_background: true }],
      ['decide', { model: 'm', ask: { state: 's', questions: {} }, run_in_background: true }],
    ] as const) {
      const text = JSON.stringify(params)
      expect(
        modelsParameterCodec(name).parse({ original: text, effective: text, complete: true }),
      ).toEqual({ ok: { command: name, params } })
    }
    const { settings } = definition.declarations
    expect(settings?.items.map(item => item.path)).toEqual([
      ['batchFirst'],
      ['batchWaitMs'],
      ['backgroundAfterMs'],
    ])
    expect(settings?.defaults).toEqual(
      json({ batchFirst: false, batchWaitMs: 600_000, backgroundAfterMs: 60_000 }),
    )
  })

  it('renders the result of generate: blocks for the person, the receipt value for a program', () => {
    const { definition, created } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    const generate = definition.commands.find(item => item.name === 'generate')
    expect(generate?.returns).toMatchObject({
      kind: 'structured',
      value: { kind: 'tool-result', contract: { name: 'generate-result-json' } },
      program: { kind: 'json', schema: { id: '@omne-harness/model-tools/program/generate' } },
    })
    // Its images are shown to the person only: what the model perceives stays text.
    expect(created.facts.declarations.outputModalities).toEqual(['text'])
  })

  it('reads through the read gate, which allows by default, and calls through the call gate, which asks', () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    expect(definition.gates).toEqual([
      expect.objectContaining({ id: 'read', default: 'auto' }),
      expect.objectContaining({ id: 'call', default: 'ask' }),
    ])
    expect(
      Object.fromEntries(
        definition.commands.map(item => [
          item.name,
          item.release !== undefined && 'gate' in item.release ? item.release.gate : null,
        ]),
      ),
    ).toEqual({
      help: 'read',
      providers: 'read',
      search: 'read',
      inspect: 'read',
      generate: 'call',
      chat: 'call',
      decide: 'call',
      embed: 'call',
      rerank: 'call',
    })
  })

  it('refuses a construction other than resultMaxBytes', () => {
    expect(createModelsAuthor(json({ resultMaxBytes: 10 }))).toHaveProperty('failure')
    expect(createModelsAuthor(json({ resultMaxBytes: 100, extra: 1 }))).toHaveProperty('failure')
  })

  it('spells out the ask of decide: one material and named questions of three types', () => {
    const schema = JSON.stringify(modelsContract('decide').schema)
    for (const said of [
      '"noul"',
      '"choice"',
      '"score"',
      'The material to judge',
      'Each question by a name',
    ])
      expect(schema).toContain(said)
    const codec = modelsParameterCodec('decide')
    const parse = (ask: unknown) => {
      const text = JSON.stringify({ model: 'm', ask })
      return codec.parse({ original: text, effective: text, complete: true })
    }
    const asked = { state: 'Seven is prime.', questions: { holds: { type: 'noul' } } }
    expect(parse(asked)).toMatchObject({ ok: { command: 'decide', params: { ask: asked } } })
    expect(parse({ state: 'Seven is prime.' })).toMatchObject({ failure: { kind: 'invalid' } })
    expect(parse({ state: 'x', questions: { q: { type: 'guess' } } })).toMatchObject({
      failure: { kind: 'invalid' },
    })
  })

  it('takes a content reference, or a list of them, as the value of a generate parameter', () => {
    const codec = modelsParameterCodec('generate')
    const parse = (parameters: unknown) => {
      const text = JSON.stringify({ model: 'lab/edit', parameters })
      return codec.parse({ original: text, effective: text, complete: true })
    }
    const image = {
      storage: 'media',
      key: 'objects/aa/bike.png',
      mediaType: 'image/png',
      bytes: '1523492',
      digest: `sha256:${'a'.repeat(64)}`,
    }
    expect(parse({ prompt: 'paint it', images: [image, image] })).toMatchObject({
      ok: { command: 'generate', params: { parameters: { images: [image, image] } } },
    })
    expect(parse({ prompt: 'move', firstFrame: image })).toMatchObject({
      ok: { params: { parameters: { firstFrame: image } } },
    })
    expect(parse({ prompt: 'x', images: [] })).toMatchObject({ failure: { kind: 'invalid' } })
    expect(parse({ prompt: 'x', images: Array.from({ length: 65 }, () => image) })).toMatchObject({
      failure: { kind: 'invalid' },
    })
    expect(
      parse({ prompt: 'x', images: { ...image, url: 'https://example.com/x.png' } }),
    ).toMatchObject({
      failure: { kind: 'invalid' },
    })
  })

  it('reads one modality written alone as a list of one, and still refuses one it does not know', () => {
    const codec = modelsParameterCodec('search')
    const parse = (params: unknown) => {
      const text = JSON.stringify(params)
      return codec.parse({ original: text, effective: text, complete: true })
    }
    expect(parse({ kind: 'generation', output: 'image' })).toEqual({
      ok: { command: 'search', params: { kind: 'generation', output: ['image'] } },
    })
    expect(parse({ input: ['text', 'image'] })).toEqual({
      ok: { command: 'search', params: { input: ['text', 'image'] } },
    })
    expect(parse({ output: 'pictures' })).toMatchObject({ failure: { kind: 'invalid' } })
  })

  const image = {
    storage: 'media',
    key: 'k1',
    mediaType: 'image/png',
    bytes: '15',
    digest: `sha256:${'a'.repeat(64)}`,
  }
  const { digest: _digest, ...torn } = image
  it.each([
    [
      'chat',
      { model: 7, promt: 'hi', media: [{ ...image, bytes: 12 }], reasoningEffort: 'ultra' },
      'Models chat did not run: 5 things to correct. model: it takes text in quotes; you gave 7. prompt: it is missing; it takes text in quotes. media[0].bytes: it takes text in quotes; you gave 12. reasoningEffort: it takes one of "low", "medium", "high", "xhigh", "max"; you gave "ultra". promt: there is no such field here; leave it out.',
    ],
    [
      'generate',
      { model: 'lab/m', parameters: { prompt: 'x', images: [image, torn], firstFrame: torn } },
      'Models generate did not run: 2 things to correct. parameters.images[1].digest: it is missing; it takes text in quotes. parameters.firstFrame.digest: it is missing; it takes text in quotes.',
    ],
    [
      'decide',
      { model: 'lab/d', ask: { state: 'x', questions: { q: { type: 'guess' } } } },
      `Models decide did not run: one thing to correct. ask.questions.q.type: Invalid discriminator value. Expected 'noul' | 'choice' | 'score'; you gave "guess".`,
    ],
  ] as const)('%s lists every fault of its arguments at once', (name, params, told) => {
    const text = JSON.stringify(params)
    const read = modelsParameterCodec(name).parse({
      original: text,
      effective: text,
      complete: true,
    })
    const problems = 'failure' in read ? read.failure.problems : undefined
    if (problems === undefined) throw new Error('problems')
    expect(callFailureText(`Models ${name}`, { kind: 'invalid', problems })).toBe(told)
  })
})
