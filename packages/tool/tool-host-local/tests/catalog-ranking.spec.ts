import { describe, expect, it } from 'vitest'
import { buildCorpus } from '@omne-harness/text-search'
import { catalogDigest, createCatalogRanking } from '../src/catalog-ranking.ts'

const config = { k1: 1.2, b: 0.75, maxCachedCorpora: 2 }
const docs = [
  { name: 'alpha', fields: ['apple'] },
  { name: 'bravo', fields: ['pear pear pear'] },
  { name: 'charlie', fields: ['apple pear'] },
]
describe('catalog index', () => {
  it('uses positive IDF and deduplicated query tokens', () => {
    const rank = createCatalogRanking(config)
    expect(rank(docs, 'apple pear').names).toEqual(['charlie', 'bravo', 'alpha'])
    expect(rank(docs, 'apple apple pear').names).toEqual(rank(docs, 'apple pear').names)
    expect(
      rank(
        [
          { name: 'z', fields: ['词'] },
          { name: 'a', fields: ['词'] },
        ],
        '词',
      ).names,
    ).toEqual(['a', 'z'])
  })
  it('reuses only unchanged text structures and evicts the least recently used corpus', () => {
    let builds = 0
    const rank = createCatalogRanking(config, documents => {
      builds++
      return buildCorpus(documents)
    })
    rank(docs, 'apple')
    rank(docs, 'pear')
    expect(builds).toBe(1)
    const other = [{ name: 'other', fields: ['pear'] }]
    rank(other, 'pear')
    rank(docs, 'apple')
    rank([{ name: 'third', fields: ['apple'] }], 'apple')
    expect(builds).toBe(3)
    rank(other, 'pear')
    expect(builds).toBe(4)
    rank([{ name: 'other', fields: ['changed'] }], 'changed')
    expect(builds).toBe(5)
  })
  it('rejects invalid scoring and capacity configuration', () => {
    for (const options of [
      { k1: 0 },
      { k1: Infinity },
      { b: -1 },
      { b: 1.1 },
      { b: NaN },
      { maxCachedCorpora: 0 },
      { maxCachedCorpora: 1.5 },
      { maxCachedCorpora: Number.MAX_SAFE_INTEGER + 1 },
    ])
      expect(() => createCatalogRanking({ ...config, ...options })).toThrow(TypeError)
    expect(createCatalogRanking({ ...config, maxCachedCorpora: 1 })(docs, 'apple').names).toEqual([
      'alpha',
      'charlie',
    ])
  })
})

describe('catalog digest', () => {
  it('is canonical across key order and types', () => {
    expect(catalogDigest({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(
      catalogDigest({ a: [{ c: 3, d: 2 }], b: 1 }),
    )
    expect(catalogDigest({ b: 1, a: 2 })).toMatch(/^[0-9a-f]{64}$/u)
    for (const value of [null, 'text', 7, true, ['a', 1], { '2': 'b', '10': 'a' }])
      expect(catalogDigest(value)).toHaveLength(64)
  })

  it('does not cache a mutable object and keeps the digest of a frozen one', () => {
    const mutable = { b: 1, a: 2 }
    const before = catalogDigest(mutable)
    mutable.a = 3
    expect(catalogDigest(mutable)).not.toBe(before)
    const frozen = Object.freeze({ b: 1, a: 2 })
    expect(catalogDigest(frozen)).toBe(catalogDigest({ a: 2, b: 1 }))
    expect(catalogDigest(frozen)).toBe(catalogDigest(Object.freeze({ b: 1, a: 2 })))
  })
})
