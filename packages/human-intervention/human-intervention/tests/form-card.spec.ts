import { describe, expect, it } from 'vitest'
import {
  CardSchema,
  FormSecretRefSchema,
  QuestionSchema,
  ReplySchema,
  SubmitFormSchema,
  SubmitReplySchema,
  decideReply,
  decodeFormSecretRef,
  encodeFormSecretRef,
  planForm,
} from '../src/index.ts'

const SECRET = 'correct-horse-form-secret'
const field = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  label: name,
  description: '',
  kind: 'text',
  values: [],
  required: false,
  secret: false,
  ...extra,
})
const formQuestion = (extra: Record<string, unknown> = {}) => ({
  cardId: 'card-a',
  kind: 'form',
  title: '登录 example.com',
  description: '填写账号。',
  declineConsequence: '这次不登录。',
  fields: [
    field('username', { required: true }),
    field('password', { required: true, secret: true }),
    field('plan', {
      kind: 'choice',
      values: [
        { id: 'free', label: '免费' },
        { id: 'pro', label: '专业' },
      ],
    }),
    field('seats', { kind: 'number' }),
    field('newsletter', { kind: 'boolean' }),
    field('topics', {
      kind: 'choices',
      values: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
    }),
  ],
  destination: { kind: 'browser-origin', origin: 'https://example.com' },
  remember: true,
  options: [{ id: 'skip', label: '这次不登录', description: '不登录，继续别的。' }],
  ...extra,
})
const card = (extra: Record<string, unknown> = {}) =>
  CardSchema.parse({
    kind: 'pending',
    ref: { request: { tenantRef: 'tenant-a', requestId: 'request-a' }, cardId: 'card-a' },
    revision: '0',
    question: formQuestion(extra),
  })
const answers = (changes: Record<string, unknown> = {}) =>
  Object.entries({
    username: { kind: 'text', text: 'zhangsan' },
    password: { kind: 'secret' },
    plan: { kind: 'choice', id: 'pro' },
    seats: { kind: 'number', decimal: '3' },
    newsletter: { kind: 'boolean', value: true },
    topics: { kind: 'choices', ids: ['a', 'b'] },
    ...changes,
  })
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ({ name, value }))
const formReply = (extra: Record<string, unknown> = {}) => ({
  kind: 'form',
  fields: answers(),
  secretFields: ['password'],
  remember: false,
  ...extra,
})
const submission = (reply: unknown) =>
  SubmitReplySchema.parse({
    protocol: 'hitl/1',
    operation: { tenantRef: 'tenant-a', actorRef: 'human-a', operationId: 'answer-a' },
    cardRef: card().ref,
    expectedRevision: '0',
    reply,
  })
const decide = (reply: unknown, extra: Record<string, unknown> = {}) =>
  decideReply({ card: card(extra), command: submission(reply), wait: 'live' })

describe('form card registration', () => {
  const refused: readonly (readonly [string, Record<string, unknown>])[] = [
    ['no field', { fields: [] }],
    ['a repeated field name', { fields: [field('a'), field('a')] }],
    ['a field name that is not a lower-case identifier', { fields: [field('User Name')] }],
    [
      'more than thirty-two fields',
      { fields: Array.from({ length: 33 }, (_, index) => field(`f${index}`)) },
    ],
    ['a secret field without a destination', { destination: null }],
    ['a choice without values', { fields: [field('plan', { kind: 'choice' })] }],
    [
      'one field of a wrong shape among sound ones',
      { fields: [field('name'), field('plan', { kind: 'choice' })] },
    ],
    [
      'values on a field that is not a choice',
      { fields: [field('name', { values: [{ id: 'x', label: 'X' }] })] },
    ],
    [
      'repeated value identities',
      {
        fields: [
          field('plan', {
            kind: 'choice',
            values: [
              { id: 'x', label: 'X' },
              { id: 'x', label: 'Y' },
            ],
          }),
        ],
      },
    ],
    ['an unknown destination kind', { destination: { kind: 'file', path: '/tmp/x' } }],
    [
      'more than sixty-four values',
      {
        fields: [
          field('plan', {
            kind: 'choice',
            values: Array.from({ length: 65 }, (_, index) => ({ id: `v${index}`, label: 'V' })),
          }),
        ],
      },
    ],
    ['a description past its bound', { fields: [field('a', { description: 'x'.repeat(1025) })] }],
    ['a field name past sixty-four characters', { fields: [field(`a${'b'.repeat(64)}`)] }],
    ['an empty destination origin', { destination: { kind: 'browser-origin', origin: '' } }],
  ]
  it('accepts the longest field name, description and list of values', () => {
    const widest = formQuestion({
      fields: [
        field(`a${'b'.repeat(63)}`, {
          description: 'x'.repeat(1024),
          kind: 'choices',
          values: Array.from({ length: 64 }, (_, index) => ({ id: `v${index}`, label: 'V' })),
        }),
      ],
      destination: null,
    })
    expect(QuestionSchema.safeParse(widest).success).toBe(true)
  })
  it('accepts a form with fields, a destination, a remember choice and other ways out', () => {
    expect(QuestionSchema.parse(formQuestion())).toMatchObject({ kind: 'form', remember: true })
  })
  it('accepts a form without secrets, destination or other ways out', () => {
    const plain = formQuestion({
      fields: [field('city')],
      destination: null,
      remember: false,
      options: [],
    })
    expect(QuestionSchema.safeParse(plain).success).toBe(true)
  })
  it.each(refused)('refuses %s', (_name, change) => {
    expect(QuestionSchema.safeParse(formQuestion(change)).success).toBe(false)
  })
})

describe('form reply decisions', () => {
  it('accepts a complete form reply whose secret field carries only a mark', () => {
    expect(decide(formReply())).toMatchObject({ kind: 'ready', reply: { kind: 'form' } })
  })
  it('accepts empty optional fields and fields the reply leaves out', () => {
    const reply = formReply({
      fields: answers({ plan: { kind: 'empty' }, seats: undefined, topics: undefined }),
    })
    expect(decide(reply)).toMatchObject({ kind: 'ready' })
  })
  it('lets the person encrypt more fields than the issuer marked', () => {
    const reply = formReply({
      fields: answers({ username: { kind: 'secret' } }),
      secretFields: ['password', 'username'],
    })
    expect(decide(reply)).toMatchObject({ kind: 'ready' })
  })
  const refused: readonly (readonly [string, string, Record<string, unknown>])[] = [
    [
      'a field the card does not have',
      'unknown-field',
      { fields: [...answers(), { name: 'x', value: { kind: 'empty' } }] },
    ],
    ['a field answered twice', 'unknown-field', { fields: [...answers(), ...answers()] }],
    [
      'a required field left empty',
      'missing-required',
      { fields: answers({ username: { kind: 'empty' } }) },
    ],
    ['a required field left out', 'missing-required', { fields: answers({ username: undefined }) }],
    [
      'a required secret left empty',
      'missing-required',
      { fields: answers({ password: { kind: 'empty' } }) },
    ],
    [
      'a value of another kind',
      'wrong-kind',
      { fields: answers({ seats: { kind: 'text', text: '3' } }) },
    ],
    [
      'a choice outside the values',
      'wrong-kind',
      { fields: answers({ plan: { kind: 'choice', id: 'gold' } }) },
    ],
    [
      'choices outside the values',
      'wrong-kind',
      { fields: answers({ topics: { kind: 'choices', ids: ['a', 'z'] } }) },
    ],
    [
      'a repeated choice',
      'wrong-kind',
      { fields: answers({ topics: { kind: 'choices', ids: ['a', 'a'] } }) },
    ],
    [
      'a secret mark on a field that is not secret',
      'wrong-kind',
      { fields: answers({ username: { kind: 'secret' } }) },
    ],
    ['the issuer mark removed', 'secret-removed', { secretFields: [] }],
    [
      'a plain value in a secret field',
      'secret-in-plain',
      { fields: answers({ password: { kind: 'text', text: SECRET } }) },
    ],
    ['a secret field the card does not have', 'unknown-field', { secretFields: ['password', 'x'] }],
  ]
  it.each(refused)('refuses %s', (_name, reason, change) => {
    expect(decide(formReply(change))).toEqual({ kind: 'invalid-input', reason })
  })
  it('refuses remembering when the issuer did not offer it', () => {
    expect(decide(formReply({ remember: true }), { remember: false })).toEqual({
      kind: 'invalid-input',
      reason: 'remember-not-offered',
    })
  })
  it('takes the remember choice when the issuer offered it, and a reply without it either way', () => {
    expect(decide(formReply({ remember: true }))).toMatchObject({ kind: 'ready' })
    expect(decide(formReply(), { remember: false })).toMatchObject({ kind: 'ready' })
  })
  it('refuses a form reply to a card that is not a form', () => {
    const question = CardSchema.parse({
      kind: 'pending',
      ref: card().ref,
      revision: '0',
      question: {
        cardId: 'card-a',
        kind: 'question',
        title: '怎么继续？',
        description: '请选择。',
        options: [{ id: 'next', label: '继续', description: '继续。' }],
        declineConsequence: '不作答。',
      },
    })
    expect(decideReply({ card: question, command: submission(formReply()), wait: 'live' })).toEqual(
      { kind: 'invalid-input', reason: 'not-a-form' },
    )
  })
  it('still takes free text, another way out and a decline on a form card', () => {
    expect(decide({ kind: 'text', text: '我自己在页面上登录' })).toMatchObject({ kind: 'ready' })
    expect(decide({ kind: 'selection', optionId: 'skip' })).toMatchObject({ kind: 'ready' })
    expect(decide({ kind: 'decline' })).toMatchObject({ kind: 'ready' })
    expect(decide({ kind: 'selection', optionId: 'invented' })).toEqual({
      kind: 'invalid-input',
      reason: 'unknown-option',
    })
  })
  it('treats a required list of choices with nothing chosen as left empty', () => {
    const required = {
      fields: [
        field('topics', {
          kind: 'choices',
          required: true,
          values: [{ id: 'a', label: 'A' }],
        }),
      ],
      destination: null,
    }
    const reply = {
      kind: 'form',
      fields: [{ name: 'topics', value: { kind: 'choices', ids: [] } }],
      secretFields: [],
      remember: false,
    }
    expect(decide(reply, required)).toEqual({ kind: 'invalid-input', reason: 'missing-required' })
    expect(
      decide(reply, { ...required, fields: [{ ...required.fields[0], required: false }] }),
    ).toMatchObject({ kind: 'ready' })
  })
  it.each([
    ['a leading zero', '03'],
    ['an exponent', '1e3'],
    ['a bare sign', '-'],
    ['a trailing point', '3.'],
    ['a leading point', '.5'],
    ['text around it', ' 3 '],
    ['more than sixty-four characters', '1'.repeat(65)],
  ])('reads %s as no decimal number', (_name, decimal) => {
    const reply = formReply({ fields: answers({ seats: { kind: 'number', decimal } }) })
    expect(ReplySchema.safeParse(reply).success).toBe(false)
  })
  it.each(['0', '-12', '3.50', '0.001', '1'.repeat(64)])(
    'reads %s as a decimal number',
    decimal => {
      const reply = formReply({ fields: answers({ seats: { kind: 'number', decimal } }) })
      expect(decide(reply)).toMatchObject({ kind: 'ready' })
    },
  )
  it('bounds what one reply can carry', () => {
    const many = Array.from({ length: 33 }, (_, index) => `f${index}`)
    expect(
      ReplySchema.safeParse(
        formReply({ fields: many.map(name => ({ name, value: { kind: 'empty' } })) }),
      ).success,
    ).toBe(false)
    expect(ReplySchema.safeParse(formReply({ secretFields: many })).success).toBe(false)
    expect(
      ReplySchema.safeParse(
        formReply({
          fields: answers({
            topics: { kind: 'choices', ids: Array.from({ length: 65 }, (_, i) => `v${i}`) },
          }),
        }),
      ).success,
    ).toBe(false)
  })
  it('has no place for a secret value in a form reply', () => {
    const smuggled = formReply({
      fields: answers({ password: { kind: 'secret', value: SECRET } }),
    })
    expect(ReplySchema.safeParse(smuggled).success).toBe(false)
  })
})

describe('splitting a form submission', () => {
  const inputs = (changes: Record<string, unknown> = {}) =>
    answers({ password: { kind: 'text', text: SECRET }, ...changes })
  const submit = (extra: Record<string, unknown> = {}) =>
    SubmitFormSchema.parse({
      protocol: 'hitl/1',
      operation: { tenantRef: 'tenant-a', actorRef: 'human-a', operationId: 'answer-a' },
      cardRef: card().ref,
      expectedRevision: '0',
      fields: inputs(),
      secretFields: ['password'],
      remember: false,
      ...extra,
    })
  it('moves secret values out of the reply and keeps plain values in it', () => {
    const plan = planForm(card().question, submit())
    expect(plan).toMatchObject({
      kind: 'planned',
      secrets: [{ field: 'password', text: SECRET }],
    })
    if (plan.kind !== 'planned') throw new Error('Expected a planned submission')
    expect(JSON.stringify(plan.reply)).not.toContain(SECRET)
    expect(decide(plan.reply)).toMatchObject({ kind: 'ready' })
  })
  it('turns every kind of value the person encrypted into text for the custody', () => {
    const plan = planForm(
      card().question,
      submit({ secretFields: ['password', 'seats', 'newsletter', 'plan', 'topics'] }),
    )
    expect(plan).toMatchObject({
      kind: 'planned',
      secrets: [
        { field: 'password', text: SECRET },
        { field: 'plan', text: 'pro' },
        { field: 'seats', text: '3' },
        { field: 'newsletter', text: 'true' },
        { field: 'topics', text: '["a","b"]' },
      ],
    })
  })
  it('keeps no secret for a secret field the person left empty', () => {
    const optional = card({
      fields: [field('token', { secret: true })],
    }).question
    const plan = planForm(
      optional,
      submit({ fields: [{ name: 'token', value: { kind: 'empty' } }], secretFields: ['token'] }),
    )
    expect(plan).toMatchObject({
      kind: 'planned',
      secrets: [],
      reply: { fields: [{ name: 'token', value: { kind: 'empty' } }] },
    })
    expect(planForm(optional, submit({ fields: [], secretFields: ['token'] }))).toMatchObject({
      kind: 'planned',
      secrets: [],
      reply: { fields: [] },
    })
  })
  it.each([
    ['of another kind than its field', { seats: { kind: 'text', text: '3' } }, 'seats'],
    [
      'that picks a choice the card does not offer',
      { plan: { kind: 'choice', id: 'gold' } },
      'plan',
    ],
  ])('refuses a secret value %s', (_name, change, name) => {
    const plan = planForm(
      card().question,
      submit({ fields: inputs(change), secretFields: ['password', name] }),
    )
    expect(plan).toEqual({ kind: 'invalid-input', reason: 'wrong-kind' })
  })
  it('refuses a submission that drops the issuer mark', () => {
    expect(planForm(card().question, submit({ secretFields: [] }))).toEqual({
      kind: 'invalid-input',
      reason: 'secret-removed',
    })
  })
  it('refuses a submission to a card that is not a form', () => {
    const question = QuestionSchema.parse({
      cardId: 'card-a',
      kind: 'question',
      title: '怎么继续？',
      description: '请选择。',
      options: [{ id: 'next', label: '继续', description: '继续。' }],
      declineConsequence: '不作答。',
    })
    expect(planForm(question, submit())).toEqual({ kind: 'invalid-input', reason: 'not-a-form' })
  })
  it('accepts no secret mark in what a person submits', () => {
    expect(
      SubmitFormSchema.safeParse({ ...submit(), fields: inputs({ password: { kind: 'secret' } }) })
        .success,
    ).toBe(false)
  })
})

describe('the reference to one secret field of one submission', () => {
  const ref = {
    card: { request: { tenantRef: 'tenant-a', requestId: 'request-a' }, cardId: 'card-a' },
    field: 'password',
    submission: 'answer-a',
  }
  it('encodes to text of the base64url alphabet and decodes to the same reference', () => {
    const body = encodeFormSecretRef(FormSecretRefSchema.parse(ref))
    expect(body).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeFormSecretRef(body)).toEqual(ref)
  })
  it('keeps two submissions of the same field apart', () => {
    const other = FormSecretRefSchema.parse({ ...ref, submission: 'answer-b' })
    expect(encodeFormSecretRef(other)).not.toBe(encodeFormSecretRef(FormSecretRefSchema.parse(ref)))
  })
  it.each([
    ['text that is not base64url JSON', 'not json'],
    ['JSON that is not a list', Buffer.from('null').toString('base64url')],
    ['a list of another length', Buffer.from('["a","b"]').toString('base64url')],
    [
      'a member after the five of a reference',
      Buffer.from('["tenant-a","request-a","card-a","password","answer-a","x"]').toString(
        'base64url',
      ),
    ],
    ['a member that is not text', Buffer.from('["t","r","c","password",1]').toString('base64url')],
    [
      'a field name that is not an identifier',
      Buffer.from('["t","r","c","Pass Word","o"]').toString('base64url'),
    ],
  ])('does not decode %s', (_name, body) => {
    expect(decodeFormSecretRef(body)).toBeUndefined()
  })
})
