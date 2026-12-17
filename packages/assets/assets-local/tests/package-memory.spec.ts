// @module-tag slow
// Slow: writes and reads a 1 GiB file in a child process, twice.
import { execFile } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const GIB = 1024 * 1024 * 1024
const probe = join(import.meta.dirname, 'memory-probe.ts')

type Reading = Readonly<{
  bytes: number
  same: boolean
  publishMiB: number
  readMiB: number
  publishSeconds: number
  readSeconds: number
}>

async function measured(collect: 'gc' | 'no-gc'): Promise<Reading> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'assets-package-memory-')))
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--expose-gc', probe, root, String(GIB), collect],
      { cwd: join(import.meta.dirname, '..'), maxBuffer: 1024 * 1024 },
    )
    return JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as Reading
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('what publishing and reading a 1 GiB package file holds in memory (I-6)', () => {
  it('what is still reachable while it is staged part by part and streamed back stays under 64 MiB', async () => {
    const reading = await measured('gc')
    console.log('retained, sampled after gc at every part:', JSON.stringify(reading))
    expect(reading).toMatchObject({ bytes: GIB, same: true })
    expect(reading.publishMiB).toBeLessThanOrEqual(64)
    expect(reading.readMiB).toBeLessThanOrEqual(64)
  }, 600_000)

  it('without forced collection the peak is the engine collecting at its own threshold, not the size of the file', async () => {
    const reading = await measured('no-gc')
    console.log('peak, no forced gc:', JSON.stringify(reading))
    expect(reading).toMatchObject({ bytes: GIB, same: true })
    expect(reading.publishMiB).toBeLessThanOrEqual(128)
    expect(reading.readMiB).toBeLessThanOrEqual(128)
  }, 600_000)
})
