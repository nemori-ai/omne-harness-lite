import { expect, it, vi } from 'vitest'
import {
  destinationOf,
  type FacilityGuard,
  type ProviderAcquireInput,
  type ReachAnswer,
} from '@omne-harness/execution-environment-contract'
import {
  accessA,
  acquireInput,
  allow,
  deferred,
  host,
  placed,
  registryWith,
  requirement,
  scriptedProvider,
} from './doubles.ts'

const to = destinationOf('a.example:443')!
const open = { kind: 'open', because: 'told so' } as const
const question = () => ({ destination: to, signal: new AbortController().signal })

/** What the provider was handed for an acquisition with this guard, and the lease that came of it. */
async function handed(guard: FacilityGuard<string>, opened?: ProviderAcquireInput['opened']) {
  const provider = scriptedProvider()
  const acquire = vi.spyOn(provider, 'acquire')
  const threw: unknown[] = []
  const registry = registryWith([provider], undefined, { diagnose: said => threw.push(said) })
  const placement = await placed(registry, requirement([host]))
  const input = { ...acquireInput(placement, 'acq-1', guard), ...(opened && { opened }) }
  const acquired = await registry.acquire(accessA, input)
  if (acquired.kind !== 'acquired') throw new Error(acquired.kind)
  return { ...acquired, registry, input, given: acquire.mock.calls[0]![0], threw }
}

it('hands on the question of where it may connect, with the call it is of, and the answer back', async () => {
  const reach = vi.fn(async (): Promise<ReachAnswer> => open)
  const { given } = await handed({ ...allow, reach })
  const asked = question()
  expect(await given.reach!(asked)).toEqual(open)
  expect(reach).toHaveBeenCalledWith({ ...asked, origin: 'call-1' })
})

it('hands on no question where the guard has none', async () => {
  expect((await handed(allow)).given.reach).toBeUndefined()
})

it('takes a guard that throws for one that cannot answer, and says that it threw', async () => {
  const { given, threw } = await handed({
    ...allow,
    reach: () => Promise.reject(new Error('broken')),
  })
  expect(await given.reach!(question())).toEqual({ kind: 'unavailable' })
  expect(threw).toMatchObject([{ event: 'guardThrew', detail: 'reach a.example:443' }])
})

it('answers nothing once the lease is given back, not even what was asked before', async () => {
  const late = deferred<ReachAnswer>()
  const reach = vi.fn(() => late.promise)
  const { given, lease } = await handed({ ...allow, reach })
  const waiting = given.reach!(question())
  await lease.release()
  late.resolve(open)
  expect(await waiting).toEqual({ kind: 'unavailable' })
  expect(await given.reach!(question())).toEqual({ kind: 'unavailable' })
  expect(reach).toHaveBeenCalledTimes(1)
})

it('counts what was brought into what the acquisition is: a repeat that brings other than that conflicts', async () => {
  const opened = [{ destination: to, by: open }]
  const { given, registry, input } = await handed(allow, opened)
  expect(given.opened).toEqual(opened)
  expect((await registry.acquire(accessA, input)).kind).toBe('acquired')
  const other = await registry.acquire(accessA, { ...input, opened: [] })
  expect(other).toMatchObject({ kind: 'rejected' })
})
