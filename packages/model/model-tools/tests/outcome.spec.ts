import { describe, expect, it } from 'vitest'
import { decisionAnswersBlock } from '@omne-harness/model-contract'
import { contentOf, failureText } from '../src/outcome.ts'

const sealed = (block: unknown) => [{ kind: 'sealed', block, trims: [] }] as never

describe('what a failed call tells the agent to do next', () => {
  it.each([
    ['input-rejected', 'material-unavailable', 'its digest to the last character'],
    ['input-over-limit', 'media-over-limit', 'sending fewer does not help'],
    ['stream-lost', 'response-body-lost', 'may be sent again: it is a new call'],
  ])('%s: %s', (cause, diagnostic, told) => {
    const text = failureText({ cause, diagnostic })
    expect(text).toMatch(new RegExp(`^${cause}: ${diagnostic}\\. `, 'u'))
    expect(text).toContain(told)
  })

  it('claims nothing where the cause does not tell', () => {
    for (const cause of ['input-rejected', 'credential', 'upstream-unavailable', 'unknown'])
      expect(failureText({ cause, diagnostic: 'http-400: said why' })).toBe(
        `${cause}: http-400: said why.`,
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
