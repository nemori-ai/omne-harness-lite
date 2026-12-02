import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dshOf } from '../src/objects/dsh.ts'
import { ALIGNED } from '../src/suites/continuation.ts'

const place = { root: '/checkout', dataDirectory: '/data' }

describe('the dsh object', () => {
  it('runs only the workload its worker was built with, and only from the pinned commit', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'dsh-object-'))
    try {
      const dsh = dshOf(scratch)
      await expect(dsh.run({ ...ALIGNED, turns: 50 }, place)).rejects.toThrow(
        'dsh runs only the workload its worker was built with',
      )
      await expect(dsh.run(ALIGNED, place)).rejects.toThrow('is not at the pinned commit')
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})
