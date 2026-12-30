import {
  sessionHandoffSettings,
  unlimitedHandoffsItem,
} from '@omne-harness/session-adapters/cordis'
import { evidence, memoryAccess } from '@omne-harness/session-contract/testing'
import { describe, expect, it } from 'vitest'
import { handoffsLiftedReader } from '../../../src/rows/session-handoffs/index.ts'

const access = memoryAccess('session-handoffs')
const tenant = (value: boolean, locked = false) => ({
  definition: sessionHandoffSettings,
  sources: [
    { id: 'tenant', values: [{ itemId: 'unlimited', value: { kind: 'value', value }, locked }] },
  ],
})
const own = (value: boolean) => ({
  changes: [
    {
      kind: 'declaration',
      item: unlimitedHandoffsItem,
      value: { kind: 'boolean', value },
      basis: evidence('set'),
    } as const,
  ],
})
const reading = (answer: unknown) =>
  handoffsLiftedReader(() => ({ layersOf: async () => answer }) as never)

describe('whether the limit is lifted for a work thread', () => {
  it('is by the tenant, and inside it by the thread, unless the tenant locked it', async () => {
    expect(await reading(tenant(true))(access, {})).toBe(true)
    expect(await reading(tenant(true))(access, own(false))).toBe(false)
    expect(await reading(tenant(false))(access, own(true))).toBe(true)
    expect(await reading(tenant(false, true))(access, own(true))).toBe(false)
  })

  it('is not known while the settings do not tell: the tenant may have locked it', async () => {
    expect(await reading('unknown')(access, own(true))).toBeNull()
    expect(await handoffsLiftedReader(() => undefined)(access, own(true))).toBeNull()
  })
})
