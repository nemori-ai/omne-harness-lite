import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RECORD_FACTS } from '@omne-harness/pi-ai-transport'
import { checkRecordFixtures } from '@omne-harness/pi-ai-transport/testing'
import { FAMILY } from './support/xiaomi.ts'
import { RECORDINGS, RECORDS } from './support/requests.ts'

const REPOSITORY = fileURLToPath(new URL('../../../../', import.meta.url))

describe('the streams captured from the real gateway', () => {
  it('each request encodes to the body that was sent, and each stream decodes to facts.json', async () => {
    const report = await checkRecordFixtures(FAMILY, RECORDINGS)
    expect(report.problems).toEqual([])
  })

  it.each(RECORDS)('has evidence for every fact of $name', record => {
    for (const fact of RECORD_FACTS) {
      const source = record.provenance[fact]
      expect(existsSync(join(REPOSITORY, source.evidence)), `${fact}: ${source.evidence}`).toBe(
        true,
      )
    }
  })

  it.each(RECORDS)('pins $name to its measured upstream and route', record => {
    const observations = JSON.parse(
      readFileSync(join(REPOSITORY, record.provenance.engine.evidence), 'utf8'),
    ) as {
      model: string
      providerOrder: readonly string[]
      samples: Record<string, { provider?: string; upstreamModel?: string }>
    }
    expect(observations.model).toBe(record.name)
    expect(record.serving.order).toEqual(observations.providerOrder)
    expect(observations.samples['tool-first']?.upstreamModel).toBe(record.route.model)
    expect(observations.samples['tool-first']?.provider).toBe(record.serving.reports[0])
  })

  it.each(RECORDS)('advertises the tool choices its pinned endpoint honored on $name', record => {
    const observations = JSON.parse(
      readFileSync(join(REPOSITORY, record.provenance.engine.evidence), 'utf8'),
    ) as {
      samples: Record<string, { status?: number; toolCalls?: string[] }>
    }
    const forced = observations.samples['tool-required-strict']
    expect(forced?.status, 'tool-required-strict').toBe(200)
    expect(forced?.toolCalls ?? [], 'tool-required-strict').toContain('get_weather')
    expect(record.accepts?.forcedToolChoice).toBe(true)
    const named = observations.samples['tool-named-strict']
    const honored = named?.status === 200 && (named.toolCalls ?? []).includes('get_weather')
    expect(record.accepts?.namedToolChoice, 'tool-named-strict').toBe(honored)
  })
})
