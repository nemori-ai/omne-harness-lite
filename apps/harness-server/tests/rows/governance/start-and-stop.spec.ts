import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../../src/entry/tenant-domain-scanner.ts'
import { startAndStop } from '../../../src/rows/governance/start-and-stop.ts'
import { tenantRegistrationsKey } from '../../../src/rows/tenant-registrations.ts'

const SCANNER = { scans: 'tenant domains' }
const registered = (tenant: string) => ({
  tenant,
  domain: { name: `tenant/${tenant}`, scope: { kind: 'tenant', tenant } },
})
const turn = () => new Promise(resolve => setImmediate(resolve))

function world(
  listing: unknown,
  closed: { kind: string } = { kind: 'settled' },
  told: 'told of registrations' | 'told of nothing' = 'told of registrations',
) {
  const asked: unknown[] = []
  const order: string[] = []
  const listeners = new Set<(tenant: string) => void>()
  const warned: string[] = []
  const opening: string[] = []
  const gates = new Map<string, () => void>()
  const provided = new Map<unknown, unknown>([
    [
      tenantDomainsKey,
      {
        enumerate: async (input: unknown) => {
          asked.push(input)
          order.push('listing')
          return listing
        },
      },
    ],
    [TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY, SCANNER],
  ])
  if (told === 'told of registrations')
    provided.set(tenantRegistrationsKey, {
      subscribe: (listener: (tenant: string) => void) => {
        order.push('subscribe')
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    })
  const register = (tenant: string) => {
    for (const listener of listeners) listener(tenant)
  }
  const ctx = {
    get: (key: unknown) => provided.get(key),
    logger: (name: string) => ({
      warn: (message: string) => warned.push(`${name}: ${message}`),
    }),
  } as unknown as Context
  const host = {
    runtimeAtOnce: vi.fn(async (tenant: string) => {
      opening.push(tenant)
      await new Promise<void>(open => gates.set(tenant, open))
      return undefined
    }),
    close: vi.fn(async () => closed),
  }
  const sources = { close: vi.fn(async () => undefined) }
  const row = startAndStop(ctx, host as never, sources)
  return { row, host, sources, asked, warned, opening, gates, order, listeners, register }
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
  expect(w.host.runtimeAtOnce).toHaveBeenCalledTimes(2)
  expect(w.warned).toEqual([])
})

it('says so under the name of the row when the listing cannot be read, and opens nothing', async () => {
  const w = world({ kind: 'denied' })
  await w.row.start()
  await turn()
  expect(w.warned).toEqual([
    'governance: governance opening: the tenant domain listing answered denied; tenants open on first use',
  ])
  expect(w.host.runtimeAtOnce).not.toHaveBeenCalled()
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

it('listens for registrations before it reads the listing, and opens what either brings in the order it came', async () => {
  const listed = Promise.withResolvers<unknown>()
  const w = world(listed.promise)
  await w.row.start()
  expect(w.order).toEqual(['subscribe', 'listing'])
  w.register('n')
  listed.resolve({ kind: 'ready', entries: [registered('a')] })
  await turn()
  expect(w.opening).toEqual(['n'])
  w.gates.get('n')?.()
  await turn()
  expect(w.opening).toEqual(['n', 'a'])
})

it('opens a tenant registered after the start behind the one it is opening', async () => {
  const w = world({ kind: 'ready', entries: [registered('a')] })
  await w.row.start()
  await turn()
  w.register('b')
  await turn()
  expect(w.opening).toEqual(['a'])
  w.gates.get('a')?.()
  await turn()
  expect(w.opening).toEqual(['a', 'b'])
})

it('opens the tenants registered later even when the listing cannot be read', async () => {
  const w = world({ kind: 'denied' })
  await w.row.start()
  await turn()
  w.register('n')
  await turn()
  expect(w.opening).toEqual(['n'])
  expect(w.warned).toHaveLength(1)
})

it('opens the listed tenants alone when nothing tells of registrations', async () => {
  const w = world({ kind: 'ready', entries: [registered('a')] }, undefined, 'told of nothing')
  await w.row.start()
  await turn()
  expect(w.order).toEqual(['listing'])
  expect(w.opening).toEqual(['a'])
  expect(w.warned).toEqual([])
})

it('stops listening and takes no further tenant once stopped', async () => {
  const w = world({ kind: 'ready', entries: [registered('a'), registered('b')] })
  await w.row.start()
  await turn()
  expect(await w.row.stop(42)).toEqual({ kind: 'settled' })
  expect(w.listeners.size).toBe(0)
  w.gates.get('a')?.()
  await turn()
  expect(w.opening).toEqual(['a'])
})
