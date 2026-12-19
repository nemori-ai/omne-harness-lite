import { describe, expect, it } from 'vitest'
import { isOwnerDomain, sessionDomainOf, slotDomainOf } from '../src/index.ts'

const TENANT = 'tenant-a'

describe('the domains of one owner', () => {
  it('names the domain of a session and of a slot by the tenant and the owner, and by a digest when the pair is too long', () => {
    expect(sessionDomainOf(TENANT, 'ses_1')).toBe('session/tenant-a/ses_1')
    expect(slotDomainOf(TENANT, 'local')).toBe('slot/tenant-a/local')
    expect(sessionDomainOf(TENANT, 's'.repeat(400))).toMatch(/^session\/sha256-[0-9a-f]{64}$/u)
    expect(slotDomainOf(TENANT, 's'.repeat(400))).toMatch(/^slot\/sha256-[0-9a-f]{64}$/u)
  })

  it('tells the domain of one owner, a session or a slot, in either form of the name, from any other', () => {
    const sessions = [sessionDomainOf(TENANT, 'ses_1'), sessionDomainOf(TENANT, 's'.repeat(400))]
    const slots = [slotDomainOf(TENANT, 'local'), slotDomainOf(TENANT, 's'.repeat(400))]
    expect([...sessions, ...slots].map(isOwnerDomain)).toEqual([true, true, true, true])
    for (const other of ['tenant/tenant-a', 'unit/slot/local', 'asession/x', 'x/session/y', ''])
      expect([other, isOwnerDomain(other)]).toEqual([other, false])
  })
})
