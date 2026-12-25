import { describe, expect, it } from 'vitest'
import { decisionAnswersBlock } from '@omne-harness/model-contract'
import { contentOf, lateText } from '../src/outcome.ts'

const sealed = (block: unknown) => [{ kind: 'sealed', block, trims: [] }] as never

describe('what a session reads of a call that ended after it stopped waiting', () => {
  it('is why it failed and what it cost, by the reason the settlement keeps', () => {
    const fault = { cause: 'output-unavailable', diagnostic: 'storage-budget', made: true }
    const settlement = { termination: { kind: 'failed', fault } } as never
    expect(lateText('tc_1', 'generate', settlement, undefined)).toBe(
      'The Models generate of call tc_1 ended after the call stopped waiting for it. Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and the storage of this tenant is full (tell the person). It is charged. Do not send it again for the result.',
    )
  })
})

describe('what a call gave, as the text its wait answers', () => {
  it('is the answers of a decide as JSON, and unreadable when the parts are no answers', () => {
    const answers = { go: { type: 'noul', noul: true } } as never
    const given = contentOf('decide', sealed(decisionAnswersBlock(answers)))
    expect(JSON.parse(given ?? 'null')).toEqual(answers)
    expect(contentOf('decide', sealed({ kind: 'text', text: 'not answers' }))).toBeUndefined()
  })

  it('is the products of a generate as JSON, without an account', () => {
    const ref = { storage: 's', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'd' }
    expect(contentOf('generate', sealed({ kind: 'image', ref }))).toBe(
      JSON.stringify({ products: [{ kind: 'image', ref }] }),
    )
  })
})
