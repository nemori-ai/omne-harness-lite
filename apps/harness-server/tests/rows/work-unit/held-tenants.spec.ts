import { describe, expect, it } from 'vitest'
import { readTenantText } from '@omne-harness/public-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { heldTenants } from '../../../src/rows/work-unit/held-tenants.ts'
import type { TenantJob } from '../../../src/rows/work-unit/tenant-jobs.ts'

const text = (account: string) =>
  JSON.stringify({ organization: 'org_1agv4vfym4e07zx6k6nt7md0nr', account })
const A = readTenantText(text('acc_znvan1y6t8hz4rr91pmkan1cx4')) as TenantId
const B = readTenantText(text('acc_1agv4vfym4e07zx6k6nt7md0nr')) as TenantId

function jobsOf() {
  const contributed: TenantJob[] = []
  let withdrawn = 0
  return {
    contributed,
    withdrawn: () => withdrawn,
    contribute: (job: TenantJob) => {
      contributed.push(job)
      return () => void (withdrawn += 1)
    },
  }
}

describe('the tenants whose background work a row does', () => {
  it('are those its tenant job was started for and not stopped since, by the tenant or by its text', async () => {
    const jobs = jobsOf()
    const gained: TenantId[] = []
    const held = heldTenants(jobs, 'notification', tenant => void gained.push(tenant))
    expect(jobs.contributed.map(job => job.key)).toEqual(['notification'])
    expect([await held.owns(A), await held.owns(B)]).toEqual([false, false])

    const stopA = jobs.contributed[0]?.start(A)
    expect(gained).toEqual([A])
    expect([await held.owns(A), await held.owns(B)]).toEqual([true, false])
    expect(await held.owns(text('acc_znvan1y6t8hz4rr91pmkan1cx4'))).toBe(true)
    expect(await held.owns('not a tenant')).toBe(false)

    jobs.contributed[0]?.start(B)
    await stopA?.()
    expect([await held.owns(A), await held.owns(B)]).toEqual([false, true])
    expect(gained).toEqual([A, B])
  })

  it('holds a tenant still when telling the row about it throws, and gives the job back when asked', async () => {
    const jobs = jobsOf()
    const held = heldTenants(jobs, 'goal', () => {
      throw new Error('the application is not up yet')
    })
    expect(() => jobs.contributed[0]?.start(A)).not.toThrow()
    expect(await held.owns(A)).toBe(true)
    held.withdraw()
    expect(jobs.withdrawn()).toBe(1)
  })
})
