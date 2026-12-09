import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../../src/entry/tenant-domain-scanner.ts'
import { startAndStop } from '../../../src/rows/governance/start-and-stop.ts'

const SCANNER = { scans: 'tenant domains' }
const registered = (tenant: string) => ({
  tenant,
  domain: { name: `tenant/${tenant}`, scope: { kind: 'tenant', tenant } },
})
const turn = () => new Promise(resolve => setImmediate(resolve))

function world(listing: unknown, closed: { kind: string } = { kind: 'settled' }) {
  const asked: unknown[] = []
  const warned: string[] = []
  const opening: string[] = []
  const gates = new Map<string, () => void>()
  const provided = new Map<unknown, unknown>([
    [tenantDomainsKey, { enumerate: async (input: unknown) => (asked.push(input), listing) }],
    [TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY, SCANNER],
  ])
  const ctx = {
    get: (key: unknown) => provided.get(key),
    logger: (name: string) => ({
      warn: (message: string) => warned.push(`${name}: ${message}`),
    }),
  } as unknown as Context
  const host = {
    runtime: vi.fn(async (tenant: string) => {
      opening.push(tenant)
      await new Promise<void>(open => gates.set(tenant, open))
      return undefined
    }),
    close: vi.fn(async () => closed),
  }
  const sources = { close: vi.fn(async () => undefined) }
  const row = startAndStop(ctx, host as never, sources)
  return { row, host, sources, asked, warned, opening, gates }
}

it('starts without waiting for a tenant, and opens the registered ones one at a time in the order of the listing', async () => {
  const w = world({ kind: 'ready', entries: [registered('a'), registered('b')] })
  await w.row.start()
  await turn()
  expect(w.asked).toEqual([{ principal: SCANNER }])
  expect(w.opening).toEqual(['a'])
  w.gates.get('a')?.()
  await turn()
  expect(w.opening).toEqual(['a', 'b'])
  w.gates.get('b')?.()
  await turn()
  expect(w.host.runtime).toHaveBeenCalledTimes(2)
  expect(w.warned).toEqual([])
})

it('says so under the name of the row when the listing cannot be read, and opens nothing', async () => {
  const w = world({ kind: 'denied' })
  await w.row.start()
  await turn()
  expect(w.warned).toEqual([
    'governance: governance opening: the tenant domain listing answered denied; tenants open on first use',
  ])
  expect(w.host.runtime).not.toHaveBeenCalled()
})

it('stops by closing the host, then the sources once the host settled', async () => {
  const w = world({ kind: 'ready', entries: [] })
  expect(await w.row.stop(42)).toEqual({ kind: 'settled' })
  expect(w.host.close).toHaveBeenCalledWith(42)
  expect(w.sources.close).toHaveBeenCalledTimes(1)
})

it('leaves the sources open when the host did not settle', async () => {
  const unsettled = { kind: 'incomplete', detail: 'governance runtime shutdown deadline' }
  const w = world({ kind: 'ready', entries: [] }, unsettled)
  expect(await w.row.stop(42)).toEqual(unsettled)
  expect(w.sources.close).not.toHaveBeenCalled()
})
