import { expect, it } from 'vitest'
import { CATEGORIES_POINT, createCategoryNames } from '../src/model/category-names.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { fakeKeys } from './fixtures/server-keys.ts'
import { readTenantText, type TenantId } from '@omne-harness/public-contract'

const TENANT = readTenantText(
  JSON.stringify({
    organization: 'org_00000000000000000000000000',
    account: 'acc_00000000000000000000000000',
  }),
) as TenantId

const item = (category: string, title: string) => ({ category, title, summary: `${title}。` })

it('reads every page of list-categories for the tenant into the name of each category', async () => {
  const fake = createFakeClient()
  const reading = createCategoryNames(fake.client).read(TENANT)
  const first = await fake.next('list-categories')
  expect(first.body).toEqual({ after: null, limit: 100, tenant: TENANT })
  first.answer({
    outcome: 'succeeded',
    body: { items: [item('model-provider', '模型供应商')], next: 'model-provider' },
  })
  const second = await fake.next('list-categories')
  expect(second.body).toEqual({ after: 'model-provider', limit: 100, tenant: TENANT })
  second.answer({ outcome: 'succeeded', body: { items: [item('tool', '工具')], next: null } })
  expect(await reading).toEqual({
    kind: 'read',
    names: new Map([
      ['model-provider', '模型供应商'],
      ['tool', '工具'],
    ]),
  })
})

it('a refused page or a failed call is failed with its reason, never an empty list', async () => {
  const refused = createFakeClient()
  const refusedReading = createCategoryNames(refused.client).read(TENANT)
  ;(await refused.next('list-categories')).answer({ outcome: 'basis-unavailable' })
  expect(await refusedReading).toEqual({
    kind: 'failed',
    notice: { kind: 'refused', text: '服务端暂时读不出需要的依据，稍后再试。' },
  })

  const failing = createCategoryNames({
    'list-categories': () => Promise.reject(new Error('the connection is gone')),
  } as never)
  expect(await failing.read(TENANT)).toEqual({
    kind: 'failed',
    notice: { kind: 'unavailable', text: '没有发出去。' },
  })
})

it('tells a listener when the keys of the categories point on the server changed, and only then', () => {
  const keys = fakeKeys()
  keys.set(CATEGORIES_POINT, ['tool'])
  const names = createCategoryNames(createFakeClient().client, keys.source)
  let told = 0
  const stop = names.changed!(() => {
    told += 1
  })
  keys.touch()
  keys.set('some.other-point', ['x'])
  keys.set(CATEGORIES_POINT, ['tool'])
  expect(told).toBe(0)
  keys.set(CATEGORIES_POINT, ['skill', 'tool'])
  expect(told).toBe(1)
  keys.set(CATEGORIES_POINT, ['tool'])
  expect(told).toBe(2)
  keys.set(CATEGORIES_POINT, undefined)
  expect(told).toBe(3)
  keys.set(CATEGORIES_POINT, [])
  expect(told).toBe(4)
  stop()
  expect(keys.listeners()).toBe(0)
  keys.set(CATEGORIES_POINT, ['mcp'])
  expect(told).toBe(4)
})

it('names read without a source of keys tell nothing: there is no way to follow', () => {
  expect(createCategoryNames(createFakeClient().client).changed).toBeUndefined()
})

it('the point is the one the server declares for its categories', () => {
  expect(CATEGORIES_POINT).toBe('assets.categories')
})
