import type { CallAccountReport } from '@omne-harness/model-contract/provider'
import { decimalProduct, decimalSum } from './chat-completions/decimal.ts'

/** The prices per token from a prompt of `fromPrompt` tokens up, in the unit of the price. */
export type TokenPriceTier = Readonly<{
  fromPrompt: string
  input: string
  cacheRead: string
  cacheWrite: string
  output: string
}>

/** A published price list of a model by the token, its tiers from the smallest prompt up. */
export type TokenPrice = Readonly<{
  unit: string
  tiers: readonly TokenPriceTier[]
  evidence: string
}>

export type TokenCounts = Readonly<{
  input: string | null
  cacheRead: string | null
  cacheWrite: string | null
  output: string | null
}>

/** The provisional cost of a reply at the published prices, or null when a count or the unit is missing. */
export function tokenEstimate(
  price: TokenPrice | undefined,
  counts: TokenCounts,
  costUnit: string,
): CallAccountReport['cost'] | null {
  const { input, cacheRead, cacheWrite, output } = counts
  if (price === undefined || price.unit !== costUnit) return null
  if (input === null || cacheRead === null || cacheWrite === null || output === null) return null
  const prompt = BigInt(input) + BigInt(cacheRead) + BigInt(cacheWrite)
  const tier = price.tiers.findLast(item => BigInt(item.fromPrompt) <= prompt)
  if (tier === undefined) return null
  const lexeme = decimalSum([
    decimalProduct(input, tier.input),
    decimalProduct(cacheRead, tier.cacheRead),
    decimalProduct(cacheWrite, tier.cacheWrite),
    decimalProduct(output, tier.output),
  ])
  return [{ state: 'provisional', lexeme, unit: costUnit, source: 'billable' }]
}
