import { describe, expect, it } from 'vitest'
import { Credit } from '../src/seat-credit.ts'

const STAY = 1_000
const START = 50_000

describe('what may be spent on seats that came back', () => {
  it('is a round of the slots at the start, then names when the next one may be spent', () => {
    const credit = new Credit(STAY, () => 4)
    expect([1, 2, 3, 4].map(() => credit.spend(START))).toEqual([true, true, true, true])
    expect(credit.spend(START)).toBe(START + STAY / 4)
  })

  it('comes back evenly, one seat in each share of the least stay, and a refusal costs nothing', () => {
    const credit = new Credit(STAY, () => 4)
    for (let spent = 0; spent < 4; spent += 1) credit.spend(START)
    expect(credit.spend(START + 100)).toBe(START + 250)
    expect(credit.spend(START + 250)).toBe(true)
    expect(credit.spend(START + 250)).toBe(START + 500)
  })

  it('never comes to more than one round, however long nothing was spent', () => {
    const credit = new Credit(STAY, () => 2)
    credit.spend(START)
    const later = START + 100 * STAY
    expect([1, 2].map(() => credit.spend(later))).toEqual([true, true])
    expect(credit.spend(later)).toBe(later + STAY / 2)
  })
})
