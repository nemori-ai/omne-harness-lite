import { describe, expect, it } from 'vitest'
import {
  DecisionRequestSchema,
  DecisionResponseSchema,
  QuestionSchema,
  decisionRequestDocument,
  decisionResponseDocument,
} from '../src/index.ts'

const option = (id: string) => ({ id, label: `选 ${id}`, description: `选项 ${id}。` })
const question = (extra: object = {}) => ({
  cardId: 'card-a',
  kind: 'question',
  title: '这一页要你来操作',
  description: '登录页要人机校验。',
  declineConsequence: '不交回，这一步不做。',
  options: [option('back'), option('cannot')],
  ...extra,
})
const page = { label: '网页', value: 'https://example.com/login' }
const detail = {
  state: 'given',
  rows: [page],
  typed: { kind: 'browser-tab', value: '{"tab":"t1"}' },
}

describe('an inquiry card can carry a detail of the shape a release detail has', () => {
  it('takes rows with an optional typed value, on the card and in a tool request', () => {
    expect(QuestionSchema.safeParse(question({ detail })).success).toBe(true)
    expect(
      QuestionSchema.safeParse(question({ detail: { state: 'given', rows: [page] } })).success,
    ).toBe(true)
    expect(DecisionRequestSchema.safeParse({ questions: [question({ detail })] }).success).toBe(
      true,
    )
  })

  it('refuses a detail without rows, one that says it cannot be given, and one over its bytes', () => {
    const big = { ...detail, typed: { kind: 'browser-tab', value: 'x'.repeat(16_385) } }
    for (const refused of [{ state: 'given', rows: [] }, { state: 'unavailable' }, big]) {
      expect(QuestionSchema.safeParse(question({ detail: refused })).success).toBe(false)
      expect(
        DecisionRequestSchema.safeParse({ questions: [question({ detail: refused })] }).success,
      ).toBe(false)
    }
  })

  it('names the detail in the request document without requiring it', () => {
    const card = decisionRequestDocument.properties.questions.items.oneOf[0]
    expect(card.required).not.toContain('detail')
    expect(card.properties).toHaveProperty('detail')
  })
})

const release = {
  cardId: 'card-a',
  kind: 'release',
  title: '要在 example.com 上点「登录」，放行吗？',
  description: '要在页面上动作。',
  declineConsequence: '这一次调用不执行。',
  target: { tool: 'Browser', command: 'act', preview: 'click 登录' },
  arguments: { text: '{"command":"act"}', truncated: false, digest: 'd1' },
  origin: { session: 'ses_a', agent: 'exe_a' },
  gateTitle: '在页面上动作',
  options: [
    {
      id: 'allow-once',
      label: '本次放行',
      description: '只执行这一次',
      offered: true,
      lasting: false,
    },
  ],
}

describe('a release card keeps the release target its judgement used', () => {
  it('takes the key of the target', () => {
    expect(
      QuestionSchema.safeParse({ ...release, boundTarget: 'https://example.com' }).success,
    ).toBe(true)
    expect(QuestionSchema.safeParse(release).success).toBe(true)
  })

  it('refuses an empty key and one longer than a release target can be', () => {
    for (const boundTarget of ['', 'x'.repeat(2049)])
      expect(QuestionSchema.safeParse({ ...release, boundTarget }).success).toBe(false)
  })
})

const form = (remember: boolean) => ({
  cardId: 'form-1',
  kind: 'form',
  title: '登录 example.com',
  description: '要这个网站的账号。',
  declineConsequence: '不登录。',
  fields: [
    {
      name: 'user',
      label: '用户名',
      description: '',
      kind: 'text',
      values: [],
      required: true,
      secret: false,
    },
  ],
  destination: { kind: 'browser-origin', origin: 'https://example.com' },
  remember,
  options: [],
})

describe('a tool form card may offer to remember, and its answer says whether the person ticked it', () => {
  it('takes a form card that offers it and one that does not', () => {
    for (const remember of [true, false])
      expect(DecisionRequestSchema.safeParse({ questions: [form(remember)] }).success).toBe(true)
    const card = decisionRequestDocument.properties.questions.items.oneOf[1]
    expect(card.properties.remember).toEqual({ type: 'boolean' })
  })

  it('needs the tick on every form answer', () => {
    const answer = (extra: object) => ({
      answers: [{ cardId: 'form-1', kind: 'form', fields: [], ...extra }],
    })
    expect(DecisionResponseSchema.safeParse(answer({ remember: true })).success).toBe(true)
    expect(DecisionResponseSchema.safeParse(answer({ remember: false })).success).toBe(true)
    expect(DecisionResponseSchema.safeParse(answer({})).success).toBe(false)
    const form = decisionResponseDocument.properties.answers.items.oneOf[3]
    expect(form.required).toContain('remember')
    expect(form.properties).toHaveProperty('remember', { type: 'boolean' })
  })
})
