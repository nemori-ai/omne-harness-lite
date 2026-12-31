import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { createSchemaProvider, validate } from '@omne-harness/schema-provider'
import { DecisionRequestSchema, DecisionResponseSchema } from '@omne-harness/human-intervention'
import { hitlBackgroundWait, hitlDecisionWait } from '../src/index.ts'

const provider = createSchemaProvider({
  maxSnapshots: 4,
  maxConstructDepth: 16,
  maxConstructNodes: 512,
  failureBackoffMs: 0,
  maxAttempts: 1,
})
const limits = {
  maxBytes: 1_048_576,
  maxDepth: 8,
  maxItems: 32_768,
  maxMembers: 16,
  maxStringLength: 8192,
  maxNumberLength: 32,
}
const judge = async (which: 'request' | 'response', value: unknown) =>
  (
    await validate(
      provider,
      hitlDecisionWait[which].ref,
      readJsonText(JSON.stringify(value), limits),
    )
  ).kind

const option = (id: string) => ({ id, label: `选 ${id}`, description: `选项 ${id}。` })
const card = (kind: string, extra: object = {}) => ({
  cardId: 'c1',
  kind,
  title: '怎么继续？',
  description: '请选择。',
  options: [option('a'), option('b')],
  declineConsequence: '跳过此题，不作答。',
  ...extra,
})

const field = (name: string, extra: object = {}) => ({
  name,
  label: `字段 ${name}`,
  description: '',
  kind: 'text',
  values: [],
  required: false,
  secret: false,
  ...extra,
})
const form = (extra: object = {}) => ({
  cardId: 'f1',
  kind: 'form',
  title: '请填这张表',
  description: '要这几样。',
  declineConsequence: '不填这张表。',
  fields: [field('account')],
  destination: null,
  remember: false,
  options: [],
  ...extra,
})
const formAnswer = (fields: readonly object[], extra: object = {}) => ({
  answers: [{ cardId: 'f1', kind: 'form', fields, remember: false, ...extra }],
})
const page = { label: '网页', value: 'https://example.com/login' }
const detailed = (detail: object) => ({ questions: [card('question', { detail })] })

describe('the wait contract of a decision a tool waits for', () => {
  it('is an ask wait that never expires', () => {
    expect(hitlDecisionWait.kind).toBe('ask')
    expect(hitlDecisionWait.expiry).toBe('forbidden')
    expect(hitlDecisionWait.adoption.owner).toBe('@omne-harness/human-intervention-tool')
  })

  it('is waited for in the foreground, unless the tool takes the one that says it waits in the background', () => {
    expect(hitlDecisionWait.background).toBeUndefined()
    expect(hitlBackgroundWait).toMatchObject({
      kind: 'ask',
      expiry: 'forbidden',
      background: 'waits',
    })
    expect(hitlBackgroundWait.adoption.name).not.toBe(hitlDecisionWait.adoption.name)
    expect(hitlBackgroundWait.request.identity).toEqual(hitlDecisionWait.request.identity)
    expect(hitlBackgroundWait.response.identity).toEqual(hitlDecisionWait.response.identity)
  })

  it.each([
    ['an inquiry card', { questions: [card('question')] }],
    ['an approval card', { questions: [card('approval')] }],
    ['an extension card', { questions: [card('extension')] }],
    [
      'an option with an effect',
      { questions: [card('approval', { options: [{ ...option('a'), effectRef: 'g' }] })] },
    ],
    ['an extra field', { questions: [card('question', { x: 1 })] }],
    ['no card', { questions: [] }],
    ['a form card', { questions: [form()] }],
    [
      'a form card with a secret field, a destination and another way out',
      {
        questions: [
          form({
            fields: [field('password', { secret: true, required: true })],
            destination: { kind: 'browser-origin', origin: 'https://example.com' },
            options: [option('a')],
          }),
        ],
      },
    ],
    [
      'a form card with a choice field',
      {
        questions: [
          form({
            fields: [field('plan', { kind: 'choices', values: [{ id: 'v1', label: '甲' }] })],
          }),
        ],
      },
    ],
    ['an inquiry card with a detail', detailed({ state: 'given', rows: [page] })],
    [
      'an inquiry card with a typed detail and a list row',
      detailed({
        state: 'given',
        rows: [page, { label: '标签', value: ['登录', '首页'] }],
        typed: { kind: 'browser-tab', value: '{"tab":"t1"}' },
      }),
    ],
    ['a detail with no row', detailed({ state: 'given', rows: [] })],
    ['a detail that says it cannot be given', detailed({ state: 'unavailable' })],
    ['a detail with an extra member', detailed({ state: 'given', rows: [page], x: 1 })],
    [
      'a detail row with a long label',
      detailed({ state: 'given', rows: [{ label: 'x'.repeat(41), value: 'v' }] }),
    ],
    ['a form card that offers to remember', { questions: [form({ remember: true })] }],
    ['a form card without the remember mark', { questions: [{ ...form(), remember: undefined }] }],
    ['a form card with no field', { questions: [form({ fields: [] })] }],
    [
      'a form card with thirty-three fields',
      { questions: [form({ fields: Array.from({ length: 33 }, (_, i) => field(`f${i}`)) })] },
    ],
    [
      'a form field of another kind',
      { questions: [form({ fields: [field('a', { kind: 'date' })] })] },
    ],
    ['a form field named with a capital', { questions: [form({ fields: [field('Account')] })] }],
    [
      'a form field with an extra member',
      { questions: [form({ fields: [field('a', { x: 1 })] })] },
    ],
    [
      'a destination of another kind with an origin',
      { questions: [form({ destination: { kind: 'file', origin: 'https://example.com' } })] },
    ],
    [
      'a destination of another kind',
      { questions: [form({ destination: { kind: 'file', path: '/x' } })] },
    ],
    [
      'a form option with a role',
      { questions: [form({ options: [{ ...option('a'), role: 'approve' }] })] },
    ],
  ])('judges %s the same in the JSON Schema and the decision schema', async (_name, value) => {
    const valid = DecisionRequestSchema.safeParse(value).success
    expect(await judge('request', value)).toBe(valid ? 'valid' : 'invalid')
  })

  it.each([
    [
      'three kinds',
      {
        answers: [
          { cardId: 'a', kind: 'selection', optionId: 'x' },
          { cardId: 'b', kind: 'text', text: 't' },
          { cardId: 'c', kind: 'no-answer' },
        ],
      },
    ],
    ['a decline', { answers: [{ cardId: 'a', kind: 'decline' }] }],
    ['an empty batch', { answers: [] }],
    ['an extra field', { answers: [{ cardId: 'a', kind: 'no-answer', x: 1 }] }],
    [
      'a form answer of every kind of value',
      formAnswer([
        { name: 'a', value: { kind: 'text', text: 't' } },
        { name: 'b', value: { kind: 'number', decimal: '-0.5' } },
        { name: 'c', value: { kind: 'boolean', value: true } },
        { name: 'd', value: { kind: 'choice', id: 'v1' } },
        { name: 'e', value: { kind: 'choices', ids: ['v1', 'v2'] } },
        { name: 'f', value: { kind: 'secret', reference: 'secret-ref:keeper:Ym9keQ' } },
        { name: 'g', value: { kind: 'empty' } },
      ]),
    ],
    ['a form answer with no field', formAnswer([])],
    ['a secret value with no token', formAnswer([{ name: 'p', value: { kind: 'secret' } }])],
    [
      'a number that is not a decimal',
      formAnswer([{ name: 'n', value: { kind: 'number', decimal: '1e3' } }]),
    ],
    [
      'a number with a leading zero',
      formAnswer([{ name: 'n', value: { kind: 'number', decimal: '01' } }]),
    ],
    [
      'a boolean given as text',
      formAnswer([{ name: 'b', value: { kind: 'boolean', value: 'yes' } }]),
    ],
    [
      'a field value of another kind',
      formAnswer([{ name: 'a', value: { kind: 'date', day: '1' } }]),
    ],
    ['a form answer with the list of secret fields', formAnswer([], { secretFields: [] })],
    ['a form answer that says the person ticked remember', formAnswer([], { remember: true })],
    ['a form answer without the remember mark', formAnswer([], { remember: undefined })],
    [
      'a form answer with thirty-three fields',
      formAnswer(
        Array.from({ length: 33 }, (_, i) => ({ name: `f${i}`, value: { kind: 'empty' } })),
      ),
    ],
  ])('judges the response %s the same in both', async (_name, value) => {
    const valid = DecisionResponseSchema.safeParse(value).success
    expect(await judge('response', value)).toBe(valid ? 'valid' : 'invalid')
  })

  it('names the request and the response by their own identities', () => {
    const { request, response } = hitlDecisionWait
    expect(request.identity.id).not.toBe(response.identity.id)
    for (const identity of [request.identity, response.identity])
      expect(identity.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('fits one request into one human-intervention command', () => {
    expect(hitlDecisionWait.request.maxBytes).toBeLessThan(262_144)
  })
})
