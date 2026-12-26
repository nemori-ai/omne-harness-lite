import { expect, it } from 'vitest'
import { workspaceOutsideFilesSettings } from '@omne-harness/workspace-local'
import type { TenantIndependentSettingsService } from '../../../src/rows/governance/independent-settings-service.ts'
import { outsideFilesReader } from '../../../src/rows/workspace-outside-files/setting.ts'
import { TENANT_A } from '../storage/fixtures/tree.ts'

type Set = Awaited<ReturnType<TenantIndependentSettingsService['valuesOf']>>

const service = (valuesOf: () => Promise<Set>) => {
  const asked: unknown[] = []
  const settings = {
    valuesOf: async (...of: readonly unknown[]) => {
      asked.push(of)
      return valuesOf()
    },
  } as unknown as TenantIndependentSettingsService
  return { settings, asked }
}

it('reads what the tenant set for files outside the workspace by a read that commits nothing; the default when it set nothing', async () => {
  const { settings, asked } = service(async () => ({ access: 'read' }))
  expect(await outsideFilesReader(() => settings)(TENANT_A)).toBe('read')
  expect(asked).toEqual([[expect.any(String), workspaceOutsideFilesSettings]])
  const none = service(async () => ({}))
  expect(await outsideFilesReader(() => none.settings)(TENANT_A)).toBe('none')
})

it('cannot read it without the settings service, from a read that fails, or from one it cannot use', async () => {
  expect(await outsideFilesReader(() => undefined)(TENANT_A)).toBeNull()
  const failing = service(async () => {
    throw new Error('storage down')
  })
  expect(await outsideFilesReader(() => failing.settings)(TENANT_A)).toBeNull()
  const unknown = service(async () => 'unknown')
  expect(await outsideFilesReader(() => unknown.settings)(TENANT_A)).toBeNull()
})
