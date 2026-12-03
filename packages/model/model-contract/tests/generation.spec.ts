import { describe, expect, it } from 'vitest'
import {
  GENERATION_REPRESENTATION,
  profileProblems,
  type GenerationModelRequest,
  type ModelProfileDefinition,
} from '../src/index.ts'
import {
  judgeFixedModelRequest,
  requestHead,
  requestRepresentation,
} from '../src/provider/index.ts'
import { request } from './scripted-support.ts'

const adoption = { owner: 'tests', name: 'profile', revision: '1', digest: '0'.repeat(64) }
const supplier = { adoption, provider: 'openrouter', model: 'lab/image' } as never

const IMAGE: ModelProfileDefinition<'generation'> = {
  kind: 'generation',
  suppliers: [supplier],
  fallback: false,
  input: ['text'],
  output: ['image'],
  retryPolicy: adoption,
  maxProducts: '4',
  parameters: [
    { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
    { name: 'count', required: false, value: { kind: 'integer', min: '1', max: '4' } },
    { name: 'quality', required: false, value: { kind: 'choice', values: ['low', 'high'] } },
  ],
}

describe('a generation profile', () => {
  it('passes the checks as declared', () => {
    expect(profileProblems(IMAGE)).toEqual([])
  })

  it.each([
    ['two outputs', { output: ['image', 'voice'] }, ['output']],
    ['a text output', { output: ['text'] }, ['output']],
    ['no text input', { input: ['image'] }, ['input']],
    ['no products', { maxProducts: '0' }, ['maxProducts']],
    [
      'a parameter declared twice',
      { parameters: [...IMAGE.parameters, IMAGE.parameters[0]] },
      ['parameters.3'],
    ],
    [
      'a range upside down',
      {
        parameters: [
          { name: 'seed', required: false, value: { kind: 'integer', min: '9', max: '1' } },
        ],
      },
      ['parameters.0'],
    ],
    [
      'a choice repeated',
      {
        parameters: [
          { name: 'voice', required: false, value: { kind: 'choice', values: ['a', 'a'] } },
        ],
      },
      ['parameters.0'],
    ],
    [
      'a text of no length',
      { parameters: [{ name: 'text', required: true, value: { kind: 'text', maxLength: '0' } }] },
      ['parameters.0'],
    ],
  ])('names the field for %s', (_case, change, fields) => {
    expect(profileProblems({ ...IMAGE, ...change } as never)).toEqual(fields)
  })
})

describe('a generation request', () => {
  const { profile, suppliers, fallback, retryPolicy, source } = request
  const fixed: GenerationModelRequest = {
    kind: 'generation',
    profile,
    suppliers,
    fallback,
    retryPolicy,
    source,
    parameters: [
      { name: 'count', value: '2' },
      { name: 'prompt', value: 'a red square' },
    ],
    deadline: '2026-12-03T03:00:00.000Z',
  }

  it('is kept as written, has its own representation, and its head leaves the parameters out', () => {
    expect(judgeFixedModelRequest(fixed)).toEqual({ ok: fixed })
    expect(requestRepresentation(fixed)).toEqual(GENERATION_REPRESENTATION)
    const { parameters: _parameters, ...head } = fixed
    expect(requestHead(fixed)).toEqual(head)
  })

  it.each([
    ['parameters out of order', { parameters: [...fixed.parameters].reverse() }, 'parameters'],
    [
      'a name off the vocabulary',
      { parameters: [{ name: 'style', value: 'x' }] },
      'parameters/0/name',
    ],
    ['a number for a value', { parameters: [{ name: 'count', value: 2 }] }, 'parameters/0/value'],
    ['no deadline', { deadline: '' }, 'deadline'],
    ['a deadline that is no instant', { deadline: 'soon' }, 'deadline'],
  ])('refuses %s', (_case, change, field) => {
    const judged = judgeFixedModelRequest({ ...fixed, ...change })
    expect(judged).toMatchObject({ failure: { field: `/${field}` } })
  })
})
