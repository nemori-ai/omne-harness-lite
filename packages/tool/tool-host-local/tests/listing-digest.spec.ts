import { isLasting } from '@omne-harness/canonical-json/record'
import { expect, it } from 'vitest'
import { registryDigest } from '../src/catalog-view.ts'
import {
  accessOf,
  authorityFor,
  fiberedRegistry,
  officialLayer,
  register,
  scriptedVerifier,
  tenantA,
  tenantLayer,
} from './binding-values.ts'

const access = accessOf(tenantA)
const [alpha, bravo] = [
  authorityFor(officialLayer, 'alpha', 'alpha'),
  authorityFor(officialLayer, 'bravo', 'bravo'),
]

function ok<T>(outcome: Readonly<{ ok: T }> | Readonly<{ failure: unknown }>): T {
  if ('failure' in outcome) throw new Error(JSON.stringify(outcome.failure))
  return outcome.ok
}

function scene() {
  const { registry } = fiberedRegistry(scriptedVerifier([alpha, bravo]))
  const held = [alpha, bravo].map(authority => ok(register(registry, access, authority)))
  const listed = () => ok(registry.listings(access))
  const digest = () => registryDigest(listed().map(listing => ({ listing, resident: false })))
  return { registry, first: held[0]!, listed, digest }
}

it('a registration is listed as the same listing for as long as nothing about it changes', () => {
  const { registry, first, listed } = scene()
  const before = listed()
  expect(listed()).toEqual(before)
  for (const [at, listing] of listed().entries()) expect(listing).toBe(before[at])
  registry.close(first.key)
  expect(listed()[0]).not.toBe(before[0])
  expect(listed()[1]).toBe(before[1])
})

it('the digest of what is listed changes with a tool that closes, returns, leaves or is registered anew', () => {
  const { registry, first, digest } = scene()
  const whole = digest()
  expect(digest()).toBe(whole)
  registry.close(first.key)
  const closed = digest()
  expect(closed).not.toBe(whole)
  registry.reopen(first.key)
  expect(digest()).toBe(whole)
  first.release()
  const without = digest()
  ok(register(registry, access, alpha, 'digest-2'))
  expect(new Set([whole, closed, without, digest()]).size).toBe(4)
})

it.each([
  ['the release', officialLayer],
  ['a tenant', tenantLayer(tenantA)],
])(
  'what is listed of a tool of %s can never change, so its digest is written once',
  (_of, layer) => {
    const authority = authorityFor(layer, 'alpha', 'alpha')
    const { registry } = fiberedRegistry(scriptedVerifier([authority]))
    ok(register(registry, access, authority))
    const [listing] = ok(registry.listings(access))
    expect([isLasting(listing?.entry), isLasting(listing?.executor)]).toEqual([true, true])
  },
)

it('the digest of a listing that can still change follows what it says now', () => {
  const { listed } = scene()
  const [listing] = listed()
  const digestNow = (one: NonNullable<typeof listing>) =>
    registryDigest([{ listing: one, resident: false }])
  const open = structuredClone({ entry: listing!.entry, executor: listing!.executor })
  const parts = { entry: listing!.entry, executor: listing!.executor }
  for (const part of ['entry', 'executor'] as const) {
    const one = Object.freeze({ ...listing!, ...parts, [part]: open[part] })
    const before = digestNow(one)
    ;(open[part] as { digest: string }).digest = 'another'
    expect(digestNow(one)).not.toBe(before)
  }
})
