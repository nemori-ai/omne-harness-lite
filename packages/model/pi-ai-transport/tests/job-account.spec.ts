import { describe, expect, it } from 'vitest'
import { accountOf } from '../src/job-route.ts'

const FAL = { place: 'fal', costUnit: 'usd' }
const SECONDS = { header: 'x-fal-billable-units', unit: 'seconds' }
const costOf = (...args: Parameters<typeof accountOf>) => {
  const [fact] = accountOf(...args)
  return fact?.kind === 'account' ? fact.value.cost : null
}

describe('the account of a followed job', () => {
  it('estimates units times the listed price of the same unit and currency, exactly, as provisional', () => {
    const price = { lexeme: '0.246', unit: 'seconds', currency: 'USD' }
    expect(costOf(FAL, SECONDS, '0.7462', null, price)).toEqual([
      { state: 'provisional', lexeme: '0.1835652', unit: 'usd', source: 'billable' },
    ])
    expect(costOf(FAL, SECONDS, '4', null, { ...price, lexeme: '0.25' })).toEqual([
      { state: 'provisional', lexeme: '1', unit: 'usd', source: 'billable' },
    ])
  })

  it('estimates nothing for another unit, another currency, no units or no price, and says unknown', () => {
    const unknown = [{ state: 'unknown', unit: 'usd', source: 'billable' }]
    const price = { lexeme: '0.15', unit: 'audios', currency: 'USD' }
    expect(costOf(FAL, { ...SECONDS, unit: 'tracks' }, '1', null, price)).toEqual(unknown)
    expect(costOf(FAL, SECONDS, '1', null, { ...price, unit: 'seconds', currency: 'EUR' })).toEqual(
      unknown,
    )
    expect(costOf(FAL, SECONDS, null, null, { ...price, unit: 'seconds' })).toEqual(unknown)
    expect(costOf(FAL, SECONDS, '1', null, null)).toEqual(unknown)
  })

  it('keeps a reported cost as billed and asks no estimate beside it', () => {
    const price = { lexeme: '9', unit: 'seconds', currency: 'USD' }
    expect(costOf(FAL, SECONDS, '1', 0.12, price)).toEqual([
      { state: 'known', lexeme: '0.12', unit: 'usd', source: 'billable' },
    ])
  })
})
