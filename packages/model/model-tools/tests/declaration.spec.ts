import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { deriveDefinition, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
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
  it('is one wrapped declaration with help, the query commands and the two calls', () => {
    const { definition } = author()
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    if (definition.kind !== 'commands') throw new Error('commands')
    expect(definition.encoding).toBe('wrapped')
    const names = ['help', 'providers', 'search', 'inspect', 'chat', 'decide']
    expect(definition.commands.map(item => item.name)).toEqual(names)
    expect(modelsCommandNames).toEqual(names)
    expect(definition.backgroundAllowed).toBe(false)
    expect(definition.commands.filter(item => item.background !== undefined)).toEqual([])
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
      chat: 'call',
      decide: 'call',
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
})
