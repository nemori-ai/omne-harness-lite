// @module-tag slow
import { readdirSync, readFileSync } from 'node:fs'
import { createOfficeLayout } from '@omne-harness/office-files-engine'
import { systemTime } from '@omne-harness/time-source'
import { afterAll, describe, expect, it } from 'vitest'
import { officeFilesConfigSchema } from '../src/config.ts'

const SAMPLES = new URL('../skills/office-files/samples/', import.meta.url)
const good = readdirSync(SAMPLES).filter(name => name.includes('-good'))

// Only there has the system a way to confine the layout program.
const isConfined = process.platform === 'darwin'

describe('a sample as it is laid out', () => {
  const layout = createOfficeLayout(officeFilesConfigSchema.parse({}).layout, systemTime())
  afterAll(() => layout.close())
  const { signal } = new AbortController()

  it.for(good)('%s: nothing is measured to be wrong', async (name, { skip }) => {
    skip(!isConfined)
    const seen = await layout.seen(
      { bytes: readFileSync(new URL(name, SAMPLES)), part: {} },
      signal,
    )
    if ('none' in seen) throw new Error(seen.said)
    expect(seen.found).toEqual([])
  })

  it('the bad talk parts a number from what it counts', async ({ skip }) => {
    skip(!isConfined)
    const bytes = readFileSync(new URL('talk-bad.pptx', SAMPLES))
    const seen = await layout.seen({ bytes, part: {} }, signal)
    if ('none' in seen) throw new Error(seen.said)
    expect(seen.found.map(({ says }) => says).join()).toContain('a number is parted')
  })
})
