// @module-tag slow
// Slow: a whole release tree with an external row that reads held assets through heldAssetReads/1.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'vitest'
import { heldReadsJourney } from './held-reads-journey.ts'

describe('an external row reads what a tenant holds, as the principal of the call (C2, C5, C6)', () => {
  it(
    'puts a directory and a data category, lists them as the management view does, opens both and streams a file to disk',
    { timeout: 300_000 },
    async () => {
      const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'held-reads-')))
      try {
        await heldReadsJourney({ scratch, bytes: 9 * 1024 * 1024 + 3 })
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    },
  )
})
