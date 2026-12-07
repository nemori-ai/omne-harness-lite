import { describe, expect, it } from 'vitest'
import { decisionAnswersBlock } from '@omne-harness/model-contract'
import { contentOf } from '../src/outcome.ts'

const sealed = (block: unknown) => [{ kind: 'sealed', block, trims: [] }] as never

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
