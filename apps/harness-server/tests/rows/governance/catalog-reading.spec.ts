import { expect, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SettingsBasis, SettingsFailure, SettingsViewRequest } from '@omne-harness/settings'
import { catalogReading } from '../../../src/rows/governance/catalog-reading.ts'
import { fixtureTenant } from '../../entry/support.ts'

const A = fixtureTenant('a')
const B = fixtureTenant('b')
const WHOLE: SettingsViewRequest = {
  deploymentRef: 'deployment',
  mode: 'management',
  targets: [],
  selectionRef: null,
}
const NAMED: SettingsViewRequest = {
  ...WHOLE,
  targets: [{ kind: 'asset', holdingRef: 'held', scopeRef: 'tenant' }],
}

function world(answer: (tenant: TenantId) => SettingsBasis | SettingsFailure) {
  const captured: string[] = []
  const open = () =>
    catalogReading(async (tenant, request) => {
      captured.push(`${tenant === A ? 'a' : 'b'} ${String(request.targets.length)}`)
      return answer(tenant)
    })
  return { captured, open }
}
const basis = (tenant: TenantId): SettingsBasis => ({
  scopeKey: tenant === A ? 'a' : 'b',
  revision: '1',
  views: [],
  completeness: 'complete',
  unavailableProviders: [],
})

it('one reading captures the whole of a tenant once, asked together or in turn, and never answers one tenant with another', async () => {
  const w = world(basis)
  const reading = w.open()
  const [first, second, other] = await Promise.all([
    reading.read(A, WHOLE),
    reading.read(A, WHOLE),
    reading.read(B, WHOLE),
  ])
  expect(await reading.read(A, WHOLE)).toBe(first)
  expect(second).toBe(first)
  expect([first, other]).toMatchObject([{ scopeKey: 'a' }, { scopeKey: 'b' }])
  expect(w.captured).toEqual(['a 0', 'b 0'])
})

it('the next reading captures again, and named targets are read each time', async () => {
  const w = world(basis)
  await w.open().read(A, WHOLE)
  const reading = w.open()
  await reading.read(A, WHOLE)
  await reading.read(A, NAMED)
  await reading.read(A, NAMED)
  expect(w.captured).toEqual(['a 0', 'a 0', 'a 1', 'a 1'])
})

it('a capture that failed stays failed for the reading: no part of the request goes on from a second one', async () => {
  const w = world(() => ({ kind: 'rejected', reason: 'unavailable' }))
  const reading = w.open()
  expect(await reading.read(A, WHOLE)).toEqual({ kind: 'rejected', reason: 'unavailable' })
  expect(await reading.read(A, WHOLE)).toEqual({ kind: 'rejected', reason: 'unavailable' })
  expect(w.captured).toEqual(['a 0'])
})

it('each page of the tenant is captured once, and one page is never the answer for another', async () => {
  const w = world(basis)
  const reading = w.open()
  const page = (name: string) => ({
    ...WHOLE,
    page: { kind: 'asset' as const, after: ['tool', name] as const, limit: 100 },
  })
  const first = await reading.read(A, page('Files'))
  expect(await reading.read(A, page('Files'))).toBe(first)
  expect(await reading.read(A, page('Shell'))).not.toBe(first)
  expect(await reading.read(A, WHOLE)).not.toBe(first)
  expect(w.captured).toHaveLength(3)
})
