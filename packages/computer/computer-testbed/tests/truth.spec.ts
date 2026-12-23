import { describe, expect, it } from 'vitest'
import { untrueOf, type Box, type Told } from '../src/index.ts'

const at = (y: number): Box => [10, y, 100, 20]
const field: Told = {
  id: 'field',
  kind: 'text field',
  name: 'City',
  value: 'Lisbon',
  box: at(0),
  shown: 'Lisbon',
}
const low: Told = {
  id: 'low',
  kind: 'slider',
  name: 'low',
  value: '0.2',
  box: at(40),
  measure: 'right',
}
const high: Told = { ...low, id: 'high', value: '0.8', box: at(80) }
const words = (text: string, box: Box = [20, 5, 40, 10]) => ({
  t: 0,
  kind: 'words',
  words: [{ text, box }],
})
const drawn = (id: string, right: number) => ({ t: 0, kind: 'drawn', id, ink: 1, right })
const pixels = [drawn('low', 0.3), drawn('high', 0.6)]

describe('untrueOf', () => {
  it('has nothing against a window whose picture agrees, whatever the case and the marks', () => {
    expect(untrueOf([field, low, high], [words('V LISBON.'), ...pixels])).toEqual([])
  })

  it.each([
    ['other words in its place', words('Madrid')],
    ['the right words in another place', words('Lisbon', [20, 60, 40, 10])],
    ['no words', words('')],
  ])('finds a control with %s', (_name, seen) => {
    expect(untrueOf([field], [seen]).map(one => one.id)).toEqual(['field'])
  })

  it('finds a pair the pixels put the other way round, and one nobody measured', () => {
    expect(untrueOf([{ ...low, value: '0.9' }, high], pixels).map(one => one.id)).toEqual(['low'])
    expect(untrueOf([low, high], [pixels[0]!]).map(one => one.id)).toEqual(['low'])
  })

  it('compares only controls of one kind', () => {
    const box = { ...low, id: 'box', kind: 'checkbox', value: '1' }
    expect(untrueOf([box, high], [drawn('box', 0.9), drawn('high', 0.1)])).toEqual([])
  })
})
