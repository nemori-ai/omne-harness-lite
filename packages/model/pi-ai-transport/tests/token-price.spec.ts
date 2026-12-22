import { describe, expect, it } from 'vitest'
import { decimalProduct, decimalSum } from '../src/chat-completions/decimal.ts'
import { tokenEstimate, type TokenPrice } from '../src/token-price.ts'

// The public OpenRouter prices of two OpenAI models, read 2026-12-21; the totals are what OpenRouter
// billed for four real replies (pi-ai-openai tests/fixtures/observations/cache-write-omitted.json).
const ASTRA: TokenPrice = {
  unit: 'usd',
  tiers: [
    {
      fromPrompt: '0',
      input: '0.000008',
      cacheRead: '0.0000004',
      cacheWrite: '0.00001',
      output: '0.00004',
    },
    {
      fromPrompt: '272000',
      input: '0.000016',
      cacheRead: '0.0000008',
      cacheWrite: '0.00002',
      output: '0.00006',
    },
  ],
  evidence: 'test',
}
const SOL: TokenPrice = {
  unit: 'usd',
  tiers: [
    {
      fromPrompt: '0',
      input: '0.000002',
      cacheRead: '0.0000001',
      cacheWrite: '0.0000025',
      output: '0.00001',
    },
    {
      fromPrompt: '272000',
      input: '0.000004',
      cacheRead: '0.0000002',
      cacheWrite: '0.000005',
      output: '0.000015',
    },
  ],
  evidence: 'test',
}
const counts = (input: string, cacheRead: string, cacheWrite: string, output: string) => ({
  input,
  cacheRead,
  cacheWrite,
  output,
})
const provisional = (lexeme: string) => [
  { state: 'provisional', lexeme, unit: 'usd', source: 'billable' },
]

describe('the estimate of a reply at published prices', () => {
  it('gives what the gateway billed for real replies, the long prompts at the upper tier', () => {
    expect(tokenEstimate(ASTRA, counts('639', '0', '0', '1147'), 'usd')).toEqual(
      provisional('0.050992'),
    )
    expect(tokenEstimate(ASTRA, counts('800', '0', '0', '1634'), 'usd')).toEqual(
      provisional('0.07176'),
    )
    expect(tokenEstimate(SOL, counts('428', '463836', '0', '363'), 'usd')).toEqual(
      provisional('0.0999242'),
    )
    expect(tokenEstimate(SOL, counts('712', '476141', '0', '57'), 'usd')).toEqual(
      provisional('0.0989312'),
    )
  })

  it('prices a cache write at its own rate, and the tier by the whole prompt', () => {
    expect(tokenEstimate(SOL, counts('100', '0', '1000', '0'), 'usd')).toEqual(
      provisional('0.0027'),
    )
    expect(tokenEstimate(SOL, counts('0', '271999', '1', '0'), 'usd')).toEqual(
      provisional('0.0544048'),
    )
  })

  it('estimates nothing without a price, in another unit, or with a count unknown', () => {
    expect(tokenEstimate(undefined, counts('1', '0', '0', '1'), 'usd')).toBeNull()
    expect(tokenEstimate(SOL, counts('1', '0', '0', '1'), 'openrouter-credit')).toBeNull()
    expect(
      tokenEstimate(SOL, { ...counts('1', '0', '0', '1'), cacheWrite: null }, 'usd'),
    ).toBeNull()
  })

  it('multiplies and adds decimals exactly', () => {
    expect(decimalProduct('0.7462', '0.246')).toBe('0.1835652')
    expect(decimalProduct('4', '0.25')).toBe('1')
    expect(decimalSum(['0.1', '0.2'])).toBe('0.3')
    expect(decimalSum(['0', '0'])).toBe('0')
  })
})
