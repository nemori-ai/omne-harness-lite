import { describe, expect, it } from 'vitest'
import { composeFamilies, recordAdoption } from '@omne-harness/pi-ai-transport'
import {
  officialAnthropicProfiles,
  ANTHROPIC_OWNER,
  ANTHROPIC_RECORDS,
  type AnthropicRecord,
} from '@omne-harness/pi-ai-anthropic'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import { ANTHROPIC_BATCHES } from '../src/batches.ts'
import { assembledOf, FAMILY, fixedRequest, officialProfile, RETRY } from './support/anthropic.ts'

const RECORDS: readonly AnthropicRecord[] = ANTHROPIC_RECORDS
const PROFILES = officialAnthropicProfiles({ retryPolicy: RETRY, compactionTriggerPercent: '80' })

describe('officialAnthropicProfiles', () => {
  it('gives one profile per current record, in record order', () => {
    expect(PROFILES.map(profile => profile.suppliers[0].model)).toEqual(
      RECORDS.filter(record => record.status === 'current').map(record => record.route.model),
    )
  })

  it.each(RECORDS.map((record, index) => [record.name, record, index] as const))(
    '%s takes its supplier, limits and adoptions from the record',
    (_name, record, index) => {
      const supplier = recordAdoption(ANTHROPIC_OWNER, record)
      const unknown = [{ supplier, limit: { kind: 'unknown' } }]
      const evidence = componentAdoption(ANTHROPIC_OWNER, record, 'evidence')
      const upstream = (data: AnthropicRecord['profile']['context']['window']['upstream']) =>
        data.kind === 'finite'
          ? [{ supplier, limit: { kind: 'finite', amount: data.amount, source: evidence } }]
          : unknown
      const { context } = record.profile
      const { file } = record.wire
      expect(PROFILES[index]).toEqual({
        kind: 'llm',
        suppliers: [{ adoption: supplier, provider: 'openrouter', model: record.name, replay: {} }],
        fallback: false,
        input: ['text', 'image'],
        ...(file === undefined ? {} : { fileTypes: file.mediaTypes }),
        output: ['text'],
        context: {
          window: { provided: '1000000', upstream: upstream(context.window.upstream) },
          input: { provided: '872000', upstream: unknown },
          output: { provided: '128000', upstream: upstream(context.output.upstream) },
          compactionTriggerPercent: '80',
        },
        limits: [
          {
            metric: 'image-bytes',
            provided: '4194304',
            upstream: [{ supplier, limit: { kind: 'unknown' } }],
          },
          {
            metric: 'image-count',
            provided: '600',
            upstream: [{ supplier, limit: { kind: 'finite', amount: '600', source: evidence } }],
          },
          ...(file !== undefined
            ? [
                {
                  metric: 'file-bytes',
                  provided: String(file.maxBytes),
                  upstream: [{ supplier, limit: { kind: 'unknown' } }],
                },
              ]
            : []),
        ],
        parameters: [],
        reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' },
        ...(ANTHROPIC_BATCHES.has(record.name) ? { batch: true } : {}),
        representation: componentAdoption(ANTHROPIC_OWNER, record, 'representation'),
        meter: componentAdoption(ANTHROPIC_OWNER, record, 'meter'),
        retryPolicy: RETRY,
      })
    },
  )

  it('refuses a compaction trigger outside 1 to 100', () => {
    for (const compactionTriggerPercent of ['0', '101', '80.5', '080'])
      expect(() =>
        officialAnthropicProfiles({ retryPolicy: RETRY, compactionTriggerPercent }),
      ).toThrow(RangeError)
  })

  it.each(RECORDS.map(record => [record.name, record] as const))(
    '%s round trips: the profile supplier acquires a binding that plans a request',
    async (_name, record) => {
      const profile = officialProfile(record)
      const [entry] = profile.definition.suppliers
      const supplier = {
        adoption: entry.adoption,
        provider: entry.provider,
        model: entry.model,
        credential: { layer: 'official' },
      } as const
      const acquired = await composeFamilies([FAMILY]).acquire(
        supplier,
        new AbortController().signal,
      )
      if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
      const planned = acquired.ok.rules.plan({
        profile,
        supplier,
        assembled: assembledOf(fixedRequest(record)),
      })
      expect('ok' in planned).toBe(true)
      expect(acquired.ok.counting.meter).toEqual(profile.definition.meter)
      await acquired.ok.release()
    },
  )
})
