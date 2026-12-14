import { describe, expect, it } from 'vitest'
import {
  DecisionRequestSchema,
  DecisionResponseSchema,
  RegisterRequestSchema,
  decisionRequestDocument,
  decisionResponseDocument,
} from '../src/index.ts'

const option = (id: string) => ({ id, label: `选 ${id}`, description: `选项 ${id}。` })
const card = (kind: string, cardId = 'card-1', options = [option('a'), option('b')]) => ({
  cardId,
  kind,
  title: '怎么继续？',
  description: '请选择。',
  options,
  declineConsequence: '跳过此题，不作答。',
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
  cardId: 'form-1',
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
const site = { kind: 'browser-origin', origin: 'https://example.com' }
const taken = (questions: readonly object[]) =>
  DecisionRequestSchema.safeParse({ questions }).success

describe('the request of a decision a tool waits for', () => {
  it('carries inquiry cards', () => {
    const parsed = DecisionRequestSchema.safeParse({
      questions: [card('question'), card('question', 'card-2')],
    })
    expect(parsed.success).toBe(true)
  })

  it('refuses the card kinds a tool does not raise', () => {
    for (const kind of ['extension', 'approval', 'admission', 'release'])
      expect(DecisionRequestSchema.safeParse({ questions: [card(kind)] }).success).toBe(false)
  })

  it('refuses an option that names an effect, a repeated option and an extra field', () => {
    const effect = { ...option('a'), effectRef: 'grant' }
    expect(
      DecisionRequestSchema.safeParse({ questions: [card('question', 'c', [effect])] }).success,
    ).toBe(false)
    expect(
      DecisionRequestSchema.safeParse({
        questions: [card('question', 'c', [option('a'), option('a')])],
      }).success,
    ).toBe(false)
    expect(DecisionRequestSchema.safeParse({ questions: [card('question')], x: 1 }).success).toBe(
      false,
    )
  })

  it('holds between one and sixty-four cards', () => {
    const cards = (n: number) => Array.from({ length: n }, (_, i) => card('question', `c${i}`))
    expect(DecisionRequestSchema.safeParse({ questions: cards(0) }).success).toBe(false)
    expect(DecisionRequestSchema.safeParse({ questions: cards(64) }).success).toBe(true)
    expect(DecisionRequestSchema.safeParse({ questions: cards(65) }).success).toBe(false)
  })

  it('carries a form card: fields, where its secret values go, and other ways out', () => {
    expect(taken([form()])).toBe(true)
    expect(taken([form({ options: [option('a')] })])).toBe(true)
    expect(
      taken([form({ fields: [field('password', { secret: true })], destination: site })]),
    ).toBe(true)
    const choice = { kind: 'choice', values: [{ id: 'v1', label: '甲' }] }
    expect(taken([form({ fields: [field('plan', choice)] })])).toBe(true)
  })

  it.each([
    ['offers to remember', form({ remember: true })],
    ['has a secret field and no destination', form({ fields: [field('p', { secret: true })] })],
    ['repeats a field name', form({ fields: [field('a'), field('a')] })],
    [
      'gives values to a text field',
      form({ fields: [field('a', { values: [{ id: 'v', label: 'x' }] })] }),
    ],
    ['gives a choice field no value', form({ fields: [field('a', { kind: 'choice' })] })],
    ['has a field of another kind', form({ fields: [field('a', { kind: 'date' })] })],
    ['names a field with a capital', form({ fields: [field('Account')] })],
    ['gives an option a role', form({ options: [{ ...option('a'), role: 'approve' }] })],
    ['has no field', form({ fields: [] })],
  ])('refuses a form card that %s', (_name, card) => {
    expect(taken([card])).toBe(false)
  })

  it('holds at most thirty-two fields in a form card', () => {
    const fields = (n: number) => Array.from({ length: n }, (_, i) => field(`f${i}`))
    expect(taken([form({ fields: fields(32) })])).toBe(true)
    expect(taken([form({ fields: fields(33) })])).toBe(false)
  })

  it('registers as the questions of a human-intervention request unchanged', () => {
    const request = DecisionRequestSchema.parse({ questions: [card('question'), form()] })
    const register = RegisterRequestSchema.safeParse({
      protocol: 'hitl/1',
      operation: { tenantRef: 't', actorRef: 'a', operationId: 'o' },
      preparationRef: 'p',
      origin: {
        kind: 'tool',
        originRef: 'call',
        wait: { owner: 'tool', waitId: 'w', incarnation: '1', destination: 'hitl' },
        positionRef: 'w',
        adoptionRef: 'bridge',
        toolCallRef: 'call',
      },
      questions: request.questions,
      displayContext: 'Ask',
    })
    expect(register.success).toBe(true)
  })
})

describe('the response a tool reads back', () => {
  it('answers each card by selection, text or no answer', () => {
    const parsed = DecisionResponseSchema.safeParse({
      answers: [
        { cardId: 'a', kind: 'selection', optionId: 'x' },
        { cardId: 'b', kind: 'text', text: '原话' },
        { cardId: 'c', kind: 'no-answer' },
      ],
    })
    expect(parsed.success).toBe(true)
  })

  it('answers a form card field by field: a value, a token in place of a secret value, or nothing', () => {
    const values = [
      { kind: 'text', text: '原话' },
      { kind: 'number', decimal: '-12.50' },
      { kind: 'boolean', value: false },
      { kind: 'choice', id: 'v1' },
      { kind: 'choices', ids: ['v1', 'v2'] },
      { kind: 'secret', reference: 'secret-ref:keeper:Ym9keQ' },
      { kind: 'empty' },
    ]
    const fields = values.map((value, at) => ({ name: `f${at}`, value }))
    expect(
      DecisionResponseSchema.safeParse({ answers: [{ cardId: 'f', kind: 'form', fields }] })
        .success,
    ).toBe(true)
  })

  it.each([
    ['a secret value with no token', { fields: [{ name: 'p', value: { kind: 'secret' } }] }],
    [
      'a secret value with an empty token',
      { fields: [{ name: 'p', value: { kind: 'secret', reference: '' } }] },
    ],
    [
      'a number that is not a decimal',
      { fields: [{ name: 'n', value: { kind: 'number', decimal: '1e3' } }] },
    ],
    ['the list of secret fields', { fields: [], secretFields: [] }],
    ['the remember mark', { fields: [], remember: false }],
    [
      'thirty-three fields',
      {
        fields: Array.from({ length: 33 }, (_, i) => ({ name: `f${i}`, value: { kind: 'empty' } })),
      },
    ],
  ])('refuses a form answer with %s', (_name, extra) => {
    expect(
      DecisionResponseSchema.safeParse({ answers: [{ cardId: 'f', kind: 'form', ...extra }] })
        .success,
    ).toBe(false)
  })

  it('refuses a decline, an empty batch and an extra field', () => {
    expect(
      DecisionResponseSchema.safeParse({ answers: [{ cardId: 'a', kind: 'decline' }] }).success,
    ).toBe(false)
    expect(DecisionResponseSchema.safeParse({ answers: [] }).success).toBe(false)
    expect(
      DecisionResponseSchema.safeParse({
        answers: [{ cardId: 'a', kind: 'no-answer', x: 1 }],
      }).success,
    ).toBe(false)
  })
})

describe('the JSON Schema documents of the decision contract', () => {
  it('name the same card kinds and answer kinds as the schemas', () => {
    const cards = decisionRequestDocument.properties.questions.items.oneOf
    expect(cards.map(item => item.properties.kind.const)).toEqual(['question', 'form'])
    const answers = decisionResponseDocument.properties.answers.items.oneOf
    expect(answers.map(item => item.properties.kind.const)).toEqual([
      'selection',
      'text',
      'no-answer',
      'form',
    ])
  })
  it('bound the texts as the schemas do', () => {
    const card = decisionRequestDocument.properties.questions.items.oneOf[0].properties
    expect(card.cardId).toEqual({ type: 'string', minLength: 1, maxLength: 256 })
    expect(card.description).toEqual({ type: 'string', minLength: 1, maxLength: 4096 })
    const text = decisionResponseDocument.properties.answers.items.oneOf[1].properties
    expect(text.text).toEqual({ type: 'string', minLength: 1, maxLength: 8192 })
  })
})
