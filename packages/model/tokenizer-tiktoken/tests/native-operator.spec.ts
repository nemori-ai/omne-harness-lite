import { Tiktoken } from 'js-tiktoken/lite'
import { expect, it } from 'vitest'
import { loadNativeTokenizerBinding, type NativeTokenizerBinding } from '../src/native-operator.ts'
import { createWorkerCacheContext, NativePieceCachePort } from '../src/native-piece-cache.ts'
import { limits } from './support/executor.ts'
import { PieceCache } from '../src/piece-cache.ts'
import { createWorkerTokenizer } from '../src/tokenizer.ts'
import { createOrdinaryCounter, createRanksOrdinaryCounter } from '../src/ordinary-counter.ts'
import { o200kRanks, o200kResources } from './support/resources.ts'
import type { TokenizationSegment } from '@omne-harness/model-contract/provider'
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

it('matches the pure TypeScript piece cache over a distinct >= 200 multi-lease random sequence', () => {
  const binding = loadNativeTokenizerBinding()
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    expect(binding).not.toBeNull()
  }
  if (binding === null || binding.NativePieceCache === undefined) return
  const resources = o200kResources()
  const limits = {
    maxCacheBytes: 2600,
    maxCacheEntries: 64,
    maxLeaseCacheBytes: 1200,
    maxLeaseCacheEntries: 16,
    maxPieceBytes: 600,
  }
  const nativeRaw = new binding.NativePieceCache(
    limits.maxCacheBytes,
    limits.maxCacheEntries,
    limits.maxLeaseCacheBytes,
    limits.maxLeaseCacheEntries,
    limits.maxPieceBytes,
  )
  const nativePort = new NativePieceCachePort(nativeRaw)
  const tsCache = new PieceCache({ ...limits } as never)
  const native = createWorkerTokenizer(resources, { binding, nativeCache: nativeRaw })
  const typescript = createWorkerTokenizer(resources, { binding: null })
  if ('failure' in native || 'failure' in typescript) throw new Error('tokenizer creation failed')
  const rand = seeded(0x2491_cace)
  const pieces = [
    'const x = 1;\n',
    'hello world ',
    '  \t\n',
    '你好，世界',
    '😀🎉🚀',
    'a'.repeat(180),
    'bbb',
    'ccc',
  ]
  const specials = Object.keys(resources.specialTokens)
  const cancelCell = new Int32Array(new SharedArrayBuffer(4))
  const cancelBytes = new Uint8Array(cancelCell.buffer)
  const cancelled = () => {
    if (Atomics.load(cancelCell, 0) !== 0) throw new Error('tokenizer count cancelled')
  }
  const operationLease = new Set<number>()
  const distinctInputs = new Set<string>()
  let cleared = 0
  let cancelledSteps = 0
  for (let step = 0; step < 220; step += 1) {
    const lease = rand() % 8
    operationLease.add(lease)
    if (step > 0 && step % 41 === 0) {
      Atomics.store(cancelCell, 0, 1)
      expect(() =>
        native.ok.count(
          [{ kind: 'text', text: 'cancelled step' }],
          lease,
          nativePort,
          cancelled,
          cancelBytes,
        ),
      ).toThrow('tokenizer count cancelled')
      expect(() =>
        typescript.ok.count(
          [{ kind: 'text', text: 'cancelled step' }],
          lease,
          tsCache,
          cancelled,
          cancelBytes,
        ),
      ).toThrow('tokenizer count cancelled')
      Atomics.store(cancelCell, 0, 0)
      cancelledSteps += 1
      expect(nativePort.snapshot(), `cancel stats step=${String(step)}`).toEqual(tsCache.snapshot())
    }
    if (step > 0 && step % 13 === 0) {
      nativePort.clear(lease)
      tsCache.clear(lease)
      cleared += 1
    }
    const segments: TokenizationSegment[] = []
    const parts = 1 + (rand() % 3)
    let text = ''
    for (let part = 0; part < parts; part += 1) {
      text += pieces[rand() % pieces.length]
      if (rand() % 5 === 0) {
        if (text !== '') segments.push({ kind: 'text', text })
        text = ''
        segments.push({ kind: 'special-token', name: specials[rand() % specials.length]! })
      }
    }
    if (text !== '' || segments.length === 0) segments.push({ kind: 'text', text })
    segments.push({ kind: 'text', text: ` unique-${String(step)}` })
    const input = segments
    distinctInputs.add(
      segments
        .map(segment => (segment.kind === 'text' ? segment.text : segment.name))
        .join('\u0000'),
    )
    const got = native.ok.count(input, lease, nativePort, cancelled, cancelBytes)
    const want = typescript.ok.count(input, lease, tsCache, cancelled, cancelBytes)
    expect(got, `step=${String(step)}`).toEqual(want)
    expect(nativePort.snapshot(), `stats step=${String(step)}`).toEqual(tsCache.snapshot())
  }
  expect(operationLease.size).toBe(8)
  expect(distinctInputs.size).toBeGreaterThanOrEqual(200)
  expect(cleared).toBeGreaterThan(10)
  expect(cancelledSteps).toBeGreaterThan(3)
  expect(nativePort.snapshot().pieceMisses).toBeGreaterThan(100)
  expect(nativePort.snapshot().cacheEntries).toBeGreaterThan(0)
  console.log(
    'native piece cache differential sequence:',
    220,
    'cleared',
    cleared,
    'cancelled',
    cancelledSteps,
  )
})

it('builds the worker cache context with native cache or TypeScript fallback', () => {
  const binding = loadNativeTokenizerBinding()
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    expect(binding).not.toBeNull()
  }
  const fallback = createWorkerCacheContext(limits, null)
  expect(fallback.cache).not.toBeInstanceOf(NativePieceCachePort)
  expect(fallback.options.nativeCache).toBeUndefined()
  if (binding === null || binding.NativePieceCache === undefined) return
  const context = createWorkerCacheContext(limits, binding)
  expect(context.cache).toBeInstanceOf(NativePieceCachePort)
  expect(context.options.nativeCache).toBeDefined()
  expect(context.cache.peek(1, 'abc')).toBeUndefined()
  expect(context.cache.count(1, 'abc', () => 3)).toBe(3)
  expect(context.cache.peek(1, 'abc')).toBe(3)
  expect(context.cache.snapshot()).toEqual({
    cacheBytes: 262,
    cacheEntries: 1,
    pieceHits: 1,
    pieceMisses: 1,
  })
  context.cache.clear(1)
  expect(context.cache.snapshot().cacheEntries).toBe(0)
  const operator = binding.NativeTokenizerOperator.fromBpeRanks('[a-z]+', '! 0 YQ== Yg==')
  const rawCache = new binding.NativePieceCache(1024, 16, 1024, 16, 4096)
  expect(() => operator.countOffsetsCached!(rawCache, 1, 'abc', [0, 1, 2], undefined)).toThrow(
    'piece boundaries must be pairs',
  )
  const broken = {
    operatorsVersion: () => 'omne-native-operators/1',
    NativeTokenizerOperator: binding.NativeTokenizerOperator,
    NativePieceCache: class {
      constructor() {
        throw new Error('broken cache')
      }
    },
  } as unknown as NativeTokenizerBinding
  expect(createWorkerCacheContext(limits, broken).options.nativeCache).toBeUndefined()
})
