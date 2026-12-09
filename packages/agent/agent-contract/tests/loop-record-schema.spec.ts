import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOOP_RECORD_SCHEMA } from '../src/loop-journal.ts'

// The sources that say what a stored loop record is: its entries, its outcomes and how they are read.
const SOURCES = ['loop-record-shape.ts', 'loop-record-codec.ts', 'loop-outcome.ts']

function shapeDigest(): string {
  const hash = createHash('sha256')
  for (const name of SOURCES)
    hash.update(name).update(readFileSync(new URL(`../src/${name}`, import.meta.url)))
  return `sha256:${hash.digest('hex')}`
}

describe('the schema a loop record is adopted under', () => {
  // Red means one of the sources changed. A record written before the change that this build reads
  // differently, or cannot read, needs a new revision of LOOP_RECORD_SCHEMA; then pin the new digest.
  it('keeps its revision only while the stored shape of a record is the one pinned here', () => {
    expect({ revision: LOOP_RECORD_SCHEMA.revision, shape: shapeDigest() }).toEqual({
      revision: '3',
      shape: 'sha256:b3f2240b36225129879ef10a6f994490042ed6c601c540949de582b6af8925fd',
    })
  })
})
