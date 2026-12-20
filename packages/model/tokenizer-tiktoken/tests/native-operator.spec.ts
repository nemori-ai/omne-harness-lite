import { Tiktoken } from 'js-tiktoken/lite'
import { expect, it } from 'vitest'
import { loadNativeTokenizerBinding, type NativeTokenizerBinding } from '../src/native-operator.ts'
import { createOrdinaryCounter, createRanksOrdinaryCounter } from '../src/ordinary-counter.ts'
import { o200kRanks } from './support/resources.ts'
import { seeded } from './support/differential.ts'

it('native Rust tokenizer operator agrees token-for-token with js-tiktoken 1.0.21 and TypeScript fallback on o200k corpus', () => {
  const binding = loadNativeTokenizerBinding()
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    expect(binding).not.toBeNull()
  }
  if (binding === null) return

  const oracle = new Tiktoken({
    pat_str: o200kRanks.patStr,
    bpe_ranks: o200kRanks.bpeRanks,
    special_tokens: o200kRanks.specialTokens,
  })
  const tsCounter = createOrdinaryCounter(oracle, null)
  const nativeCounter = createRanksOrdinaryCounter(o200kRanks, () => oracle, binding)
  const fallbackCounter = createRanksOrdinaryCounter(o200kRanks, () => oracle, null)

  const rand = seeded(0x2491_b9e0)
  const pieces = [
    'const x = { a: 1, b: "hello", c: [true, false, null] };\n',
    'The quick brown fox jumps over the lazy dog! 1234567890 ',
    '你好，世界！这是一个冷启动与热点机制优化的测试。😀🎉🚀 ',
    '    \t\t\n\r\n  ',
    '<|endoftext|> ordinary text with special spelling <|endofprompt|>',
  ]
  const distinct = new Set<string>()
  for (let index = 0; index < 120; index += 1) {
    const length = 1 + (rand() % 8)
    let sample = ''
    for (let step = 0; step < length; step += 1) {
      sample += pieces[rand() % pieces.length]
      sample += String(rand() % 10_000)
    }
    distinct.add(sample)
    const expected = oracle.encode(sample, [], []).length
    expect(nativeCounter(sample)).toBe(expected)
    expect(tsCounter(sample)).toBe(expected)
    expect(fallbackCounter(sample)).toBe(expected)
  }
  console.log('tokenizer-tiktoken distinct random samples:', distinct.size)
  expect(distinct.size).toBeGreaterThan(100)
})

it('falls back to TypeScript when native binary is missing or incompatible, and propagates counting errors', () => {
  expect(
    loadNativeTokenizerBinding(() => {
      throw new Error('ENOENT')
    }, '/missing/addon.node'),
  ).toBeNull()

  expect(loadNativeTokenizerBinding(() => null, '/fake/addon.node')).toBeNull()
  expect(loadNativeTokenizerBinding(() => undefined, '/fake/addon.node')).toBeNull()
  expect(loadNativeTokenizerBinding(() => ({}), '/fake/addon.node')).toBeNull()
  expect(
    loadNativeTokenizerBinding(() => ({ operatorsVersion: () => 'wrong/0' }), '/fake/addon.node'),
  ).toBeNull()
  expect(
    loadNativeTokenizerBinding(
      () => ({
        operatorsVersion: () => 'omne-native-operators/1',
        NativeTokenizerOperator: function MissingStatic() {},
      }),
      '/fake/addon.node',
    ),
  ).toBeNull()

  let fallbackInitialized = 0
  const fallback = createRanksOrdinaryCounter(
    { patStr: '[a-z]+', bpeRanks: '! 0 YQ== Yg== YWI=', specialTokens: {} },
    () => {
      fallbackInitialized += 1
      return new Tiktoken({
        pat_str: '[a-z]+',
        bpe_ranks: '! 0 YQ== Yg== YWI=',
        special_tokens: {},
      })
    },
    null,
  )
  expect(fallbackInitialized).toBe(0)
  expect(fallback('abab')).toBe(2)
  expect(fallbackInitialized).toBe(1)

  const throwingBinding: NativeTokenizerBinding = {
    operatorsVersion: () => 'omne-native-operators/1',
    NativeTokenizerOperator: Object.assign(
      function Unused() {
        throw new Error('unused')
      } as unknown as NativeTokenizerBinding['NativeTokenizerOperator'],
      {
        fromBpeRanks: () => ({
          countPiece: () => {
            throw new Error('native bpe count fault')
          },
          countPieces: () => {
            throw new Error('native bpe batch fault')
          },
          countOrdinaryText: () => {
            throw new Error('native bpe text fault')
          },
        }),
      },
    ),
  }
  const throwingCounter = createRanksOrdinaryCounter(
    { patStr: '[a-z]+', bpeRanks: '! 0 YQ==', specialTokens: {} },
    () => new Tiktoken({ pat_str: '[a-z]+', bpe_ranks: '! 0 YQ==', special_tokens: {} }),
    throwingBinding,
  )
  expect(() => throwingCounter('aaa')).toThrow('native bpe text fault')
  const batchReuse = Object.assign(
    (piece: Readonly<{ text: string; calculate: () => number }>) => piece.calculate(),
    {
      peek: () => undefined,
      store: () => {},
    },
  )
  expect(() => throwingCounter('aaa bbb', batchReuse)).toThrow('native bpe batch fault')
  expect(() => throwingCounter('aaa', piece => piece.calculate())).toThrow('native bpe count fault')
})
