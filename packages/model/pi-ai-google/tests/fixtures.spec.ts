import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RECORD_FACTS } from '@omne-harness/pi-ai-transport'
import { checkRecordFixtures } from '@omne-harness/pi-ai-transport/testing'
import { FAMILY } from './support/google.ts'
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
})
