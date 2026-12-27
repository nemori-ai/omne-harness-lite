import { workspaceCodec } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { TENANT, tenantOf, world } from './fixtures/world.ts'

it('whoever may ask of copies is told that they cannot be read now, not that there are none', async () => {
  const w = world()
  w.things.put('/shop', {})
  await w.call('register', { operation: 'op-1', address: '/shop' })
  const workspace = 'wsp_00000000000000000000000001'
  expect(workspaceCodec.parse(workspace).ok).toBe(true)
  expect(await w.call('list-copies', { workspace })).toEqual({ outcome: 'basis-unavailable' })
  const context = { messageId: 'm-1', revision: 5, signal: new AbortController().signal }
  const open = { tenant: tenantOf(TENANT), workspace }
  expect(
    await w.contribution.observations['observe-copies'](
      { ...context, principal: {} as never },
      open,
    ),
  ).toEqual({ outcome: 'basis-unavailable' })
})
