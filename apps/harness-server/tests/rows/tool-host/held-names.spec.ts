import { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { expect, it, vi } from 'vitest'
import type { HeldNames } from '../../../src/rows/tenant-assets/held.ts'
import { provideTenantAssets } from '../../../src/rows/tenant-assets/service.ts'
import type { Turn } from '../../../src/rows/tenant-assets/turn.ts'
import { heldToolNames } from '../../../src/rows/tool-host/held-current.ts'

const parsed = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)
if (!parsed.ok) throw new Error('the test tenant is not legal')
const tenant = (): TenantId => parsed.value
const encoded = tenantCodec.encode(parsed.value)
const TENANT = encoded.ok ? encoded.value : ''

function world(told: (tenantRef: string, category: string) => HeldNames | undefined) {
  const ctx = new Context()
  const open = vi.fn(async () => undefined)
  const heldNames = vi.fn(told)
  provideTenantAssets(ctx, {
    open,
    standing: async () => 'unregistered',
    layerSources: () => [],
    official: () => [],
    heldNames,
  })
  return { ctx, open, heldNames }
}

const names = (own: readonly string[]): HeldNames => ({
  at: {} as HeldNames['at'],
  names: new Map(),
  own,
})

it('answers the tools the assets told the registry they hold, without opening the ledger', async () => {
  const w = world(() => names(['alpha', 'beta']))
  expect(await heldToolNames(w.ctx, tenant())).toEqual(['alpha', 'beta'])
  expect(w.heldNames).toHaveBeenCalledWith(TENANT, 'tool')
  expect(w.open).not.toHaveBeenCalled()
})

it('lists from the ledger while the registry is not told', async () => {
  const w = world(() => undefined)
  expect(await heldToolNames(w.ctx, tenant())).toEqual([])
  expect(w.open).toHaveBeenCalledTimes(1)
})

it('lists the layers of a turn itself: what the registry was told has no workspace in it', async () => {
  const w = world(() => names(['alpha']))
  const turn = { access: {}, key: 'turn' } as unknown as Turn
  await heldToolNames(w.ctx, tenant(), turn)
  expect(w.heldNames).not.toHaveBeenCalled()
  expect(w.open).toHaveBeenCalledTimes(1)
})
