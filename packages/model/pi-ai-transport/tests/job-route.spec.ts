import { afterAll, describe, expect, it } from 'vitest'
import { checkConfig } from '../src/config.ts'
import { composeFamilies, recordAdoption, recordProvider } from '../src/family-table.ts'
import { defineGenerationFamily, type GenerationRecord } from '../src/family-kit/generation.ts'
import { jobRouteOf } from '../src/job-route.ts'
import { network } from './support/exchange.ts'
import { LIMITS } from './support/test-family.ts'

const OWNER = 'test-videos'
const recordOf = (revision: string, maxLength: string): GenerationRecord => ({
  name: 'vendor/film',
  revision,
  route: { provider: 'fal', model: 'vendor/film' },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength } }],
    wire: { prompt: { field: 'prompt' } },
    usage: { header: 'x-fal-billable-units', unit: 'seconds' },
  },
  profile: { evidence: 'none' },
})
const BEFORE = recordOf('1', '2000')
const resources = network(Buffer.from(''))
afterAll(() => resources.close())

const routed = (installed: GenerationRecord, sent: GenerationRecord) =>
  jobRouteOf(
    checkConfig({
      now: () => 0,
      network: resources.handle,
      families: composeFamilies([
        defineGenerationFamily({ owner: OWNER, endpoint: 'queue', records: [installed] }),
      ]),
      routes: {
        fal: {
          endpoints: { queue: { url: 'https://queue.fal.run/', endMarker: null } },
          accounting: { place: 'fal', costUnit: 'usd' },
          auth: { kind: 'key', item: 'apiKey' },
        },
      },
      credential: { read: () => new Map([['apiKey', 'test-secret']]) },
      limits: { ...LIMITS, maxProductBytes: 1024 },
    }),
    {
      adoption: recordAdoption(OWNER, sent),
      provider: recordProvider(sent),
      model: sent.route.model,
      credential: { layer: 'official' },
    },
    new AbortController().signal,
  )

describe('where a submitted job is followed', () => {
  it('is the same after its record was revised: the product of an upgrade away is still fetched', async () => {
    const same = await routed(BEFORE, BEFORE)
    expect(same).toMatchObject({ route: { output: 'video', unitsHeader: 'x-fal-billable-units' } })
    const { account: _before, ...before } = 'route' in same ? same.route : { account: null }
    const revised = await routed(recordOf('2', '52000'), BEFORE)
    const { account: _after, ...after } = 'route' in revised ? revised.route : { account: null }
    expect(after).toEqual(before)
  })

  it('is refused when no current record has the name or the route it was sent to', async () => {
    const other = { ...BEFORE, name: 'vendor/other' }
    expect(await routed(other, BEFORE)).toEqual({ refused: 'family-unavailable' })
    const moved = { ...BEFORE, revision: '2', route: { provider: 'fal', model: 'vendor/film-2' } }
    expect(await routed(moved, BEFORE)).toEqual({ refused: 'family-unavailable' })
  })
})
