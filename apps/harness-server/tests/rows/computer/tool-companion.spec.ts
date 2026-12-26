import { Context } from '@deepseek-ai/cordis'
import type { Exclusion } from '@omne-harness/computer'
import {
  appFacts,
  memoryAccount,
  scriptedDesktop,
  scriptedEyes,
  scriptedGuard,
  scriptedHands,
} from '@omne-harness/computer/testing'
import { appTarget } from '@omne-harness/computer-tools'
import { tenantCodec } from '@omne-harness/legal-identity'
import { afterEach, describe, expect, it } from 'vitest'
import { createLocality, LocalityService } from '../../../src/locality/index.ts'
import { offerDesktop } from '../../../src/rows/computer/holder.ts'
import { companionOf } from '../../../src/rows/tool-companions.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const roots: Context[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await root.fiber.dispose()
})

async function world(listed: readonly Exclusion[] = []) {
  const root = new Context()
  roots.push(root)
  const tenant = tenantCodec.encode(TENANT)
  if (!tenant.ok) throw new Error('fixture tenant')
  const app = (name: string, facts = {}) => ({
    facts: appFacts(name, facts),
    run: `${name}#1`,
    windows: [],
  })
  const paper = scriptedDesktop([app('Notes'), app('Surf', { opensWebAddresses: true })])
  const runtime = createLocality({
    jobs: { contribute: () => () => undefined },
    unit: async () => false,
    system: async () => true,
    tenants: async () => [],
    stand: () => Promise.reject(new Error('unused')),
    notices: { subscribe: () => () => undefined },
    peers: () => undefined as never,
    after: () => () => undefined,
  })
  await root.plugin({
    name: 'units',
    apply: child => void new LocalityService(child, runtime),
  })
  const row = await root.plugin({
    name: 'computer',
    apply: child =>
      void offerDesktop(child, {
        open: () => ({
          eyes: scriptedEyes(paper),
          hands: scriptedHands(paper),
          guard: scriptedGuard(),
          close: async () => undefined,
        }),
        account: () => memoryAccount(),
        tell: async () => 'heard',
        close: async () => true,
        tenant: tenant.value,
        given: listed,
        says: { changes: async () => [], denied: async () => [] },
        clock: () => '',
      }),
  })
  return { root, row }
}
const companion = companionOf('Computer')!
const before = (root: Context, params: Readonly<Record<string, unknown>>) =>
  companion.answerBefore!(root, { tenant: TENANT, command: 'open', params })

describe('what stands beside the calls of Computer', () => {
  it('answers with the words of the assembly for an application it keeps the agent from, and lets the rest be asked', async () => {
    const words = 'Web pages are read another way here.'
    const { root } = await world([{ what: { opens: 'web-addresses' }, by: 'assembly', words }])
    expect(await before(root, { app: 'Surf', kind: 'web' })).toContain(words)
    expect(await before(root, { app: 'Notes' })).toBeNull()
  })

  it('has nothing to say, and names no target, once there is no desktop here', async () => {
    const { root, row } = await world()
    const targetNow = async () => {
      const { signal } = new AbortController()
      const undo = companion.lendToRelease!(root, { tenant: TENANT, signal })
      const args = { text: () => 'Notes', optionalText: () => undefined }
      const target = await appTarget({
        principal: null,
        tenant: TENANT,
        signal,
        arguments: args as never,
      })
      undo()
      return target.kind
    }
    expect(await targetNow()).toBe('target')
    await row.dispose()
    expect(await before(root, { app: 'Nobody' })).toBeNull()
    expect(await targetNow()).toBe('unavailable')
  })
})
