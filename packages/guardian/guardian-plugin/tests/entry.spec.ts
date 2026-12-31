import { expect, it } from 'vitest'
import { guardianPlugin } from '../src/cordis.ts'
import { guardianConfigSchema } from '../src/config.ts'
import type { GuardianHost } from '../src/host.ts'

it('puts one reviewer and one setting, and says before it runs that it reviews', () => {
  const { manifest, declares, works } = guardianPlugin({ needs: [] } as unknown as GuardianHost)
  expect(manifest).toMatchObject({ name: 'guardian' })
  expect(manifest.server?.members.map(({ point, key }) => [point, key])).toEqual([
    ['identity.action-reviewer', ''],
    ['settings.independent', expect.stringContaining('guardian')],
  ])
  expect(declares?.modelConsumers?.map(({ owner }) => owner)).toEqual([
    '@omne-harness/guardian-decisions',
  ])
  expect(works).toBe(true)
})

it('runs on what a deployment leaves out', () => {
  expect(guardianConfigSchema.parse({})).toMatchObject({
    policy: { actionMs: 15_000 },
    decisions: { pollMs: 25 },
  })
})
