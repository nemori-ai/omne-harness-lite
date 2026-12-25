/**
 * @module-tag slow
 * Starts a process that mounts a small file system of its own and fills it.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { bench, clear } from './changing.ts'

const child = fileURLToPath(new URL('full-disk-child.ts', import.meta.url))
const canMount = process.platform === 'linux' && spawnSync('unshare', ['-Urm', 'true']).status === 0

it('leaves the file as it was when the file system has no room for the new one', async ({
  skip,
}) => {
  skip(!canMount, 'a mount namespace of its own is not allowed here')
  const b = await bench()
  try {
    const run = spawnSync(
      'unshare',
      ['-Urm', process.execPath, '--conditions=source', child, b.dir],
      { encoding: 'utf8' },
    )
    expect(run.status, run.stderr).toBe(0)
    const refused = { kind: 'rejected', requestId: 'r', reason: 'capacity' }
    expect(JSON.parse(run.stdout)).toEqual({
      plain: refused,
      checked: refused,
      isWhole: true,
      after: 100,
      names: ['note.md'],
    })
  } finally {
    await clear(b)
  }
})
