import { describe, expect, it } from 'vitest'
import { replyBudgetOf } from '../src/reply-budget.ts'
import { fixedRequest, testRecord, TEST_WINDOW } from './support/chat-record.ts'

const record = testRecord()

describe('the reply buffer budget of an llm request', () => {
  it('takes the output limit the request carries explicitly, eight bytes a token', () => {
    const request = fixedRequest(record, {
      parameters: [{ kind: 'max-output-tokens', value: '1000' }],
    })
    expect(replyBudgetOf(request)).toEqual({ outputTokens: 1000, bufferBytes: 8000 })
  })

  it('takes the output limit of the profile the request was prepared with when it carries none', () => {
    const request = fixedRequest(record, { contextWindow: { ...TEST_WINDOW, output: '524288' } })
    expect(replyBudgetOf(request)).toEqual({ outputTokens: 524288, bufferBytes: 4194304 })
  })

  it('answers that there is no budget when the request has neither', () => {
    expect(replyBudgetOf(fixedRequest(record, { contextWindow: null }))).toBeNull()
  })
})
