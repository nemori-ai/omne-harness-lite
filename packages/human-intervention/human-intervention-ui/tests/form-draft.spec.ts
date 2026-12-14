import { describe, expect, it } from 'vitest'
import {
  EMPTY_FORM,
  filledOf,
  formGaps,
  keptOf,
  secretNames,
  withoutSecrets,
  type FormDraft,
  type FormQuestion,
} from '../src/model/form-draft.ts'
import { formItem } from './fixtures/cards.ts'

const questionOf = (extra: object = {}): FormQuestion => {
  const question = formItem('card-4', extra).card.question
  if (question.kind !== 'form') throw new Error('fixture')
  return question
}
const QUESTION = questionOf()
const SECRET = 'secret-of-the-shop'
const draft = (values: FormDraft['values'], extra: Partial<FormDraft> = {}): FormDraft => ({
  ...EMPTY_FORM,
  values,
  ...extra,
})
const FULL = draft({
  account: { kind: 'text', text: 'ada' },
  password: { kind: 'text', text: SECRET },
  plan: { kind: 'choice', id: 'v2' },
  extras: { kind: 'choices', ids: ['v2', 'v1'] },
  count: { kind: 'number', decimal: '2.50' },
  gift: { kind: 'boolean', value: false },
})

describe('what a form draft is worth', () => {
  it('sends every filled field in card order, with the names of the secret fields and the mark of remembering', () => {
    expect(filledOf(QUESTION, FULL)).toEqual({
      fields: [
        { name: 'account', value: { kind: 'text', text: 'ada' } },
        { name: 'password', value: { kind: 'text', text: SECRET } },
        { name: 'plan', value: { kind: 'choice', id: 'v2' } },
        { name: 'extras', value: { kind: 'choices', ids: ['v2', 'v1'] } },
        { name: 'count', value: { kind: 'number', decimal: '2.50' } },
        { name: 'gift', value: { kind: 'boolean', value: false } },
      ],
      secretFields: ['password'],
      remember: false,
    })
  })

  it.each([
    [
      'an empty text',
      { account: { kind: 'text', text: 'ada' }, password: { kind: 'text', text: '' } },
    ],
    [
      'no choice among several',
      { account: { kind: 'text', text: 'ada' }, extras: { kind: 'choices', ids: [] } },
    ],
    [
      'an empty number',
      { account: { kind: 'text', text: 'ada' }, count: { kind: 'number', decimal: '' } },
    ],
    ['a field marked empty', { account: { kind: 'text', text: 'ada' }, plan: { kind: 'empty' } }],
  ] as const)('leaves out %s', (_name, values) => {
    expect(filledOf(QUESTION, draft(values))?.fields).toEqual([
      { name: 'account', value: { kind: 'text', text: 'ada' } },
    ])
  })

  it.each([
    ['nothing is filled', {}, [{ field: 'account', reason: 'required' }]],
    [
      'the required field is empty',
      { plan: { kind: 'choice', id: 'v1' } },
      [{ field: 'account', reason: 'required' }],
    ],
    [
      'the required field holds an empty text',
      { account: { kind: 'text', text: '' } },
      [{ field: 'account', reason: 'required' }],
    ],
    [
      'a number is not a decimal',
      { account: { kind: 'text', text: 'ada' }, count: { kind: 'number', decimal: '1e3' } },
      [{ field: 'count', reason: 'not-a-number' }],
    ],
    [
      'a number has a letter before its digits',
      { account: { kind: 'text', text: 'ada' }, count: { kind: 'number', decimal: 'x1' } },
      [{ field: 'count', reason: 'not-a-number' }],
    ],
    [
      'a number has a leading zero',
      { account: { kind: 'text', text: 'ada' }, count: { kind: 'number', decimal: '01' } },
      [{ field: 'count', reason: 'not-a-number' }],
    ],
    [
      'a number is longer than 64 characters',
      {
        account: { kind: 'text', text: 'ada' },
        count: { kind: 'number', decimal: '1'.repeat(65) },
      },
      [{ field: 'count', reason: 'not-a-number' }],
    ],
  ] as const)('is nothing to send when %s', (_name, values, gaps) => {
    expect(filledOf(QUESTION, draft(values))).toBeNull()
    expect(formGaps(QUESTION, draft(values))).toEqual(gaps)
  })

  it('a required field of several choices with none chosen, and a required number left empty, are gaps', () => {
    const required = questionOf({
      fields: QUESTION.fields.map(field =>
        field.name === 'extras' || field.name === 'count' ? { ...field, required: true } : field,
      ),
    })
    const emptied = draft({
      account: { kind: 'text', text: 'ada' },
      extras: { kind: 'choices', ids: [] },
      count: { kind: 'number', decimal: '' },
    })
    expect(formGaps(required, emptied)).toEqual([
      { field: 'extras', reason: 'required' },
      { field: 'count', reason: 'required' },
    ])
    expect(filledOf(required, emptied)).toBeNull()
  })

  it('takes a negative decimal and a number of 64 characters', () => {
    for (const decimal of ['-0.5', '1'.repeat(64)])
      expect(
        formGaps(
          QUESTION,
          draft({ account: { kind: 'text', text: 'a' }, count: { kind: 'number', decimal } }),
        ),
      ).toEqual([])
  })

  it('a form with no required field and nothing filled is still nothing to send', () => {
    const optional = questionOf({ fields: QUESTION.fields.slice(1) })
    expect(formGaps(optional, EMPTY_FORM)).toEqual([])
    expect(filledOf(optional, EMPTY_FORM)).toBeNull()
  })
})

describe('the secret fields of a form', () => {
  it('are those the card marks and those the person marks, in card order; the card marks cannot be taken away', () => {
    expect(secretNames(QUESTION, EMPTY_FORM)).toEqual(['password'])
    expect(secretNames(QUESTION, draft({}, { secret: ['gift', 'account'] }))).toEqual([
      'account',
      'password',
      'gift',
    ])
    expect(secretNames(QUESTION, draft({}, { secret: ['unknown'] }))).toEqual(['password'])
  })

  it('what is kept of a sent form has a mark in place of each secret value and every plain value as it was', () => {
    const filled = filledOf(QUESTION, { ...FULL, secret: ['count'], remember: true })
    if (filled === null) throw new Error('filled')
    const kept = keptOf(filled)
    expect(kept).toEqual({
      fields: [
        { name: 'account', value: { kind: 'text', text: 'ada' } },
        { name: 'password', value: { kind: 'secret' } },
        { name: 'plan', value: { kind: 'choice', id: 'v2' } },
        { name: 'extras', value: { kind: 'choices', ids: ['v2', 'v1'] } },
        { name: 'count', value: { kind: 'secret' } },
        { name: 'gift', value: { kind: 'boolean', value: false } },
      ],
      secretFields: ['password', 'count'],
      remember: true,
    })
    expect(JSON.stringify(kept)).not.toContain(SECRET)
  })

  it('a draft without its secret values keeps the plain ones, the marks of the person and the mark of remembering', () => {
    const cleared = withoutSecrets(QUESTION, { ...FULL, secret: ['count'], remember: true })
    expect(cleared).toEqual({
      values: {
        account: { kind: 'text', text: 'ada' },
        plan: { kind: 'choice', id: 'v2' },
        extras: { kind: 'choices', ids: ['v2', 'v1'] },
        gift: { kind: 'boolean', value: false },
      },
      secret: ['count'],
      remember: true,
    })
  })
})
