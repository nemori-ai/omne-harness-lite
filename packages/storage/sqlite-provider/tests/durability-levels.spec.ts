import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { applyPragmas, durabilityLevels } from '../src/worker/open.ts'

describe('the durability this build promises', () => {
  it('names fullfsync for shared domains only where the platform separates caches', () => {
    expect(durabilityLevels('darwin').shared).toBe('FULL+fullfsync')
    expect(durabilityLevels('linux').shared).toBe('FULL')
    expect(durabilityLevels('linux').owner).toBe('NORMAL+datasync')
  })

  it.skipIf(process.platform !== 'darwin')('turns fullfsync on for a shared domain', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fullfsync-')))
    const db = new DatabaseSync(join(root, 'domain.sqlite'))
    try {
      const judged = applyPragmas(db, {
        walAutocheckpointPages: 1000,
        journalSizeLimitBytes: 1 << 20,
      })
      expect(judged).toEqual({ kind: 'ok' })
      const row = db.prepare('pragma fullfsync').get() as { fullfsync?: number }
      expect(row.fullfsync).toBe(1)
    } finally {
      db.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
