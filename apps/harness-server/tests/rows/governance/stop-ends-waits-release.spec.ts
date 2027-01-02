// @module-tag slow
// The whole release in this process, whose tenant another process holds and has not opened: what waits for that one.
import { expect, it, vi } from 'vitest'
import { holdStopping } from '../../../src/entry/stopping.ts'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

vi.mock('../../../src/rows/governance/tenant-installation.ts', async original => {
  const real =
    await original<typeof import('../../../src/rows/governance/tenant-installation.ts')>()
  return {
    ...real,
    prepareInstalledTenantGovernance: (
      ...given: Parameters<typeof real.prepareInstalledTenantGovernance>
    ) => ({
      ...real.prepareInstalledTenantGovernance(...given),
      open: async () => ({
        kind: 'unavailable',
        owner: 'harness.tenant-governance',
        phase: 'startup',
        reason: 'worker-2, which holds the tenant, has not opened it',
        holderOpens: true,
      }),
    }),
  }
})

it(
  'a call that waits for the holder of its tenant is answered as soon as the server is to stop, before any row stops',
  { timeout: 120_000 },
  async () => {
    const config = { governance: { holderWaitMs: 60_000 } }
    await onReleaseTree({ script: toolCallsThenText(() => []), rowConfig: config }, async tree => {
      const { principal, tenant } = await loginAccess(tree)
      const scope = { kind: 'independent' } as const
      const asked = faceOf(tree).list({ principal, tenant, scope, after: null, limit: 1 })
      const within = (ms: number) =>
        Promise.race([
          asked.then(answer => answer.kind),
          new Promise<'still waits'>(resolve => setTimeout(() => resolve('still waits'), ms)),
        ])
      expect(await within(500)).toBe('still waits')
      // Said, and nothing more: every row is still up.
      holdStopping(tree.scope.root)
      expect(await within(5_000)).toBe('unavailable')
    })
  },
)
