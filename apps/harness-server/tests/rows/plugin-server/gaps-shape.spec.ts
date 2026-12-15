import { expect, it } from 'vitest'
import type { Contract } from '@omne-harness/dynamis'
import { lacksOf } from './gaps.spec.ts'

const base = {
  name: 'host.cards',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the card',
  gives: 'nothing',
  item: { kind: 'data', fields: { name: 'string' } },
  resolve: 'conflict',
  binding: 'run',
  onError: 'the card is not shown',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary: 'cards',
  title: '卡片',
} as unknown as Contract

const withAll = {
  ...base,
  example: '{"point":"host.cards","key":"a","data":{"name":"a"}}',
  trial: 'put one, then read the page',
  item: { ...base.item, shape: { kind: 'object', fields: { name: { shape: { kind: 'text' } } } } },
} as unknown as Contract

it('a point that says everything about itself is in no list', () => {
  expect(lacksOf(withAll)).toEqual([])
})

it('a point that says nothing about itself names each piece it lacks', () => {
  expect(lacksOf(base)).toEqual(['example', 'trial', 'shape'])
})

it('each piece is counted on its own', () => {
  const noTrial = { ...withAll, trial: undefined } as unknown as Contract
  expect(lacksOf(noTrial)).toEqual(['trial'])
  const noShape = { ...withAll, item: { kind: 'data', fields: {} } } as unknown as Contract
  expect(lacksOf(noShape)).toEqual(['shape'])
  const emptyExample = { ...withAll, example: '' } as unknown as Contract
  expect(lacksOf(emptyExample)).toEqual(['example'])
})
