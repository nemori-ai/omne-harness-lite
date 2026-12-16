import {
  inProcessPrincipalAuthority,
  type PrincipalAuthority,
  type PrincipalVerifier,
} from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  isPackedPrincipal,
  packVerifiedPrincipal,
  unpackVerifiedPrincipal,
} from '../../src/locality/principal-wire.ts'

const TENANT = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
      account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
    }),
  )
  if (!parsed.ok) throw new Error('bad tenant fixture')
  return parsed.value
})()
const TENANT_TEXT = (() => {
  const text = tenantCodec.encode(TENANT)
  if (!text.ok) throw new Error('tenant text')
  return text.value
})()

function systemOf(authority: PrincipalAuthority, component: string) {
  const issued = authority.issuer.issueSystem({ component })
  if (!('ok' in issued)) throw new Error('system')
  return issued.ok
}

function actingOf(authority: PrincipalAuthority) {
  const issued = authority.issuer.issueActingForTenant({
    actor: systemOf(authority, 'plugin-host'),
    tenant: TENANT,
    work: { owner: 'member', work: 'login-1' },
  })
  if (!('ok' in issued)) throw new Error('acting')
  return issued.ok
}

/** What crosses between two workers is plain data: it is written and read again as the wire does. */
const overTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('a principal carried to another worker', () => {
  it('is verified here, crosses as data, and is issued again there: the same tenant, work and actor', async () => {
    const here = inProcessPrincipalAuthority()
    const there = inProcessPrincipalAuthority()
    const packed = await packVerifiedPrincipal(here.verifier, actingOf(here))
    expect(packed).toEqual({
      kind: 'acting-for-tenant',
      component: 'plugin-host',
      tenant: TENANT_TEXT,
      owner: 'member',
      work: 'login-1',
    })
    const unpacked = unpackVerifiedPrincipal(there.issuer, overTheWire(packed))
    const checked = await there.verifier.verify(unpacked)
    expect(checked).toMatchObject({
      kind: 'verified',
      principal: {
        kind: 'acting-for-tenant',
        tenant: TENANT,
        actor: { component: 'plugin-host' },
        work: { owner: 'member', work: 'login-1' },
      },
    })
    expect(await here.verifier.verify(unpacked)).toEqual({ kind: 'rejected' })
  })

  it('carries a system principal as its component', async () => {
    const here = inProcessPrincipalAuthority()
    const there = inProcessPrincipalAuthority()
    const packed = await packVerifiedPrincipal(here.verifier, systemOf(here, 'scheduler'))
    expect(packed).toEqual({ kind: 'system', component: 'scheduler' })
    const checked = await there.verifier.verify(
      unpackVerifiedPrincipal(there.issuer, overTheWire(packed)),
    )
    expect(checked).toMatchObject({
      kind: 'verified',
      principal: { kind: 'system', component: 'scheduler' },
    })
  })

  it('is not packed when it cannot be verified now, and is denied when it is not one this worker issued', async () => {
    const here = inProcessPrincipalAuthority()
    const elsewhere = inProcessPrincipalAuthority()
    const throwing: PrincipalVerifier = { verify: () => Promise.reject(new Error('down')) }
    const away: PrincipalVerifier = {
      verify: async () => ({ kind: 'unavailable', diagnostic: 'away' }),
    }
    expect(await packVerifiedPrincipal(undefined, actingOf(here))).toBe('unavailable')
    expect(await packVerifiedPrincipal(throwing, actingOf(here))).toBe('unavailable')
    expect(await packVerifiedPrincipal(away, actingOf(here))).toBe('unavailable')
    expect(await packVerifiedPrincipal(here.verifier, actingOf(elsewhere))).toBe('denied')
    expect(
      await packVerifiedPrincipal(here.verifier, {
        kind: 'system',
        component: 'forged',
      }),
    ).toBe('denied')
  })
})

describe('what another worker sent as a principal', () => {
  const good = {
    kind: 'acting-for-tenant',
    component: 'plugin-host',
    tenant: TENANT_TEXT,
    owner: 'member',
    work: 'login-1',
  } as const

  it('is read only when every field is non-empty text of the kind it names', () => {
    expect(isPackedPrincipal(good)).toBe(true)
    expect(isPackedPrincipal({ kind: 'system', component: 'scheduler' })).toBe(true)
    const broken: unknown[] = [
      null,
      'acting-for-tenant',
      { kind: 'system' },
      { kind: 'system', component: '' },
      { kind: 'system', component: 7 },
      { kind: 'login', component: 'scheduler' },
    ]
    for (const field of ['component', 'tenant', 'owner', 'work'] as const) {
      broken.push({ ...good, [field]: '' }, { ...good, [field]: 1 })
      const { [field]: _dropped, ...without } = good
      broken.push(without)
    }
    expect(broken.filter(isPackedPrincipal)).toEqual([])
    expect(broken).toHaveLength(18)
  })

  it('is issued nothing without an issuer, when it is malformed, or when its tenant is not a tenant', async () => {
    const there = inProcessPrincipalAuthority()
    expect(unpackVerifiedPrincipal(undefined, good)).toBe(undefined)
    expect(unpackVerifiedPrincipal(there.issuer, { ...good, work: '' })).toBe(undefined)
    expect(unpackVerifiedPrincipal(there.issuer, { ...good, tenant: 'not-a-tenant' })).toBe(
      undefined,
    )
    expect(await there.verifier.verify(unpackVerifiedPrincipal(there.issuer, good))).toMatchObject({
      kind: 'verified',
    })
  })
})
