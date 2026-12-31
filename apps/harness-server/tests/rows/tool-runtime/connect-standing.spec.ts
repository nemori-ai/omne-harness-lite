import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { FixedToolRequest, ToolDefinition } from '@omne-harness/tool-contract'
import { destinationOf, originRef } from '@omne-harness/execution-environment-contract'
import { describe, expect, it } from 'vitest'
import { connectItemOf, connectSettings } from '../../../src/entry/tool-connects.ts'
import type { SessionActionStanding } from '../../../src/rows/authorization/action-standing.ts'
import {
  connectStandingIn,
  type ConnectStanding,
} from '../../../src/rows/tool-runtime/connect-standing.ts'
import { reachingOf } from '../../../src/rows/tool-runtime/sandboxed-call.ts'

const read = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!read.ok) throw new Error('fixture tenant')
const tenant = read.value
const API = 'api.example:443'
const made = (revision: string, connects?: readonly string[]) =>
  ({
    kind: 'function',
    name: 'orders',
    adoption: { owner: '@omne-harness/assets', name: 'orders', revision, digest: 'sha256:1' },
    ...(connects && { connects }),
  }) as unknown as ToolDefinition

describe('whether a person allowed a tool a destination', () => {
  const standing = (items: unknown, definition = made('asset-1', [API]), to = API) =>
    connectStandingIn({ get: () => ({ items: async () => items }) } as unknown as Context)(
      tenant,
      definition,
      to,
    )
  const view = (value: unknown, to = API) => ({
    item: connectItemOf(to),
    kind: 'ordinary',
    effective: { value: { kind: 'set', value } },
  })

  it('is what the switch of that destination says, and closed where there is none', async () => {
    expect(await standing([view(true)])).toBe('allowed')
    expect(await standing([view(false)])).toBe('not-allowed')
    expect(await standing([view(true, 'b.example:443')])).toBe('not-allowed')
    expect(await standing([])).toBe('not-allowed')
    expect(await standing('unknown')).toBe('unavailable')
  })

  it('is asked only of what the tool declares, and a workspace declares nothing that counts', async () => {
    const all = [view(true), view(true, 'b.example:443')]
    expect(await standing(all, made('asset-1', [API]), 'b.example:443')).toBe('not-declared')
    expect(await standing(all, made('asset-1'))).toBe('not-declared')
    expect(await standing(all, made('workspace/tools/orders', [API]))).toBe('not-declared')
  })

  it('has one switch for each destination, opened by a person alone, and none for a tool that connects nowhere', () => {
    expect(connectSettings('orders', [])).toBeNull()
    const items = connectSettings('orders', [API, 'b.example:443'])?.items ?? []
    expect(items.map(({ presentation }) => presentation.title)).toEqual([
      `连 ${API}`,
      '连 b.example:443',
    ])
    for (const { default: byDefault, presentation } of items) {
      expect(byDefault).toEqual({ kind: 'value', value: false })
      expect(presentation.byPerson).toBe(true)
    }
  })
})

describe('what a program of a running call is told of a destination', () => {
  const destination = destinationOf(API)!
  const signal = new AbortController().signal
  type Found = Awaited<ReturnType<SessionActionStanding['reaching']>>
  function answering(
    found: Found,
    { connects, work = 'verified' }: { connects?: ConnectStanding; work?: string } = {},
  ) {
    const request = {
      availability: { definition: made('asset-1', [API]) },
      command: null,
      arguments: { effective: '{}' },
    } as unknown as FixedToolRequest
    const guard = reachingOf({
      identity: {
        sessionWork: async () => ({ kind: work, principal: {}, diagnostic: 'off' }) as never,
      },
      requestOf: () => ({ tenant, principal: {}, request }) as never,
      standing: () => ({ reaching: async () => found }) as unknown as SessionActionStanding,
      ...(connects && { connects: async () => connects }),
    })
    return guard({ destination, origin: originRef('call'), signal } as never)
  }

  it('goes by the switches of the tool where nobody has decided', async () => {
    const asks = { stands: 'asks' } as const
    expect(await answering(asks, { connects: 'allowed' })).toMatchObject({ kind: 'open' })
    expect(await answering(asks, { connects: 'unavailable' })).toEqual({ kind: 'unavailable' })
    expect(await answering(asks, { connects: 'not-allowed' })).toMatchObject({
      kind: 'shut',
      next: `the user can allow ${API} in the settings of this tool`,
    })
    const undeclared = await answering(asks, { connects: 'not-declared' })
    expect(undeclared).toMatchObject({ kind: 'shut' })
    expect(JSON.stringify(undeclared)).toContain('connects in its tool.json')
  })

  it('is shut by a rule that denies, whatever switch is open', async () => {
    expect(await answering({ stands: 'denied' }, { connects: 'allowed' })).toMatchObject({
      kind: 'shut',
    })
    expect(await answering({ stands: 'unavailable' }, { connects: 'allowed' })).toEqual({
      kind: 'unavailable',
    })
  })

  it('opens what the tool brings along for the public internet alone, and what was decided for all of it', async () => {
    const open = { stands: 'allowed', by: 'verdict' } as const
    expect(await answering({ ...open, isKnown: true })).toMatchObject({ only: 'public' })
    expect(await answering({ ...open, isKnown: false })).not.toHaveProperty('only')
  })

  it('says of a call made by hand that it connects nowhere, and waits for nobody it cannot ask', async () => {
    const open = { stands: 'allowed', by: 'verdict', isKnown: false } as const
    expect(await answering(open, { work: 'denied' })).toMatchObject({ kind: 'shut' })
    expect(await answering(open, { work: 'unavailable' })).toEqual({ kind: 'unavailable' })
  })
})
