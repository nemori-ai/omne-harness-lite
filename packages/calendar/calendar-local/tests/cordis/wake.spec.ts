import { Context } from '@deepseek-ai/cordis'
import { calendarIdSchema, type CalendarSupply } from '@omne-harness/calendar-contract'
import { calendarSupplyKey } from '@omne-harness/calendar-cordis-contract/cordis'
import { afterEach, expect, it } from 'vitest'
import { CalendarLocalSupplyProvider } from '../../src/cordis.ts'
import { application, context } from '../runner/fixture.ts'

const roots: Context[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await root.fiber.dispose()
})
const settled = () => new Promise<void>(resolve => setImmediate(resolve))
const never = { after: () => () => undefined, at: () => () => undefined }
const calendarId = calendarIdSchema.parse('us-federal-holidays')

async function resting() {
  const ctx = new Context()
  roots.push(ctx)
  const supply = application()
  supply.outstanding.mockResolvedValue({
    kind: 'ok',
    value: { runs: false, due: false, reactions: false, nextDue: null },
  })
  const provider = ctx.plugin(CalendarLocalSupplyProvider, {
    drainTimeoutMs: 5,
    observer: { name: 'wake-test', observe: () => undefined },
    binding: {
      kind: 'owned',
      create: () => supply,
      runner: {
        contextSupplier: async () => context,
        seed: null,
        initializationOperationKey: 'init',
        acknowledgementKey: 'ack',
        retryMs: 1000,
        timers: never,
        drainTimeoutMs: 5,
        limit: 10,
        phases: { recover: true, runDue: true, deliverReactions: true },
        observer: { name: 'runner-test', observe: () => undefined },
      },
    },
  })
  await provider.await()
  await settled()
  expect(supply.outstanding).toHaveBeenCalledOnce()
  return { supply, service: ctx.get(calendarSupplyKey) as CalendarSupply }
}

it.each([
  [
    'a refresh',
    (service: CalendarSupply) =>
      service.refresh(context, { calendarId, policyVersion: 'policy', operationKey: 'manual' }),
  ],
  [
    'a probe',
    (service: CalendarSupply) =>
      service.probe(context, {
        calendarId,
        policyVersion: 'policy',
        sourceId: 'source',
        operationKey: 'manual',
      }),
  ],
  [
    'an import of a seed',
    (service: CalendarSupply) =>
      service.importSeed(context, {
        packRef: 'pack',
        packHash: 'a'.repeat(64),
        releaseRef: 'release',
        operationKey: 'manual',
      }),
  ],
] as const)(
  'wakes the resting runner after %s through the service, whatever it answered',
  async (_what, call) => {
    const w = await resting()
    w.supply.refresh.mockRejectedValueOnce(new Error('reply lost'))
    await Promise.resolve(call(w.service)).catch(() => undefined)
    await settled()
    expect(w.supply.outstanding).toHaveBeenCalledTimes(2)
    expect(w.supply.runDue).toHaveBeenCalledTimes(2)
  },
)

it('is not woken by a read through the service', async () => {
  const w = await resting()
  await w.service.health(context, { calendarId, policyVersion: 'policy' })
  await settled()
  expect(w.supply.outstanding).toHaveBeenCalledOnce()
})
