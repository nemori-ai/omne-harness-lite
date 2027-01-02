// @module-tag slow
// 起真的服务端进程：沙箱自检还没完就停机。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import {
  freePort,
  newScratch,
  operatorLayer,
  startServer,
  writeOperator,
} from '../../r9/support.ts'
import { pollUntil } from '../../support/poll.ts'

const SLOW_CHECK = fileURLToPath(new URL('./slow-check.cjs', import.meta.url))

afterEach(() => vi.unstubAllEnvs())

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

it(
  'a server stopped while the sandbox is checked calls the check off: it reports, ends with 0 and leaves nothing of it',
  { skip: process.platform !== 'darwin', timeout: 120_000 },
  async () => {
    const scratch = newScratch('sandbox-check-')
    const told = join(scratch.base, 'check.json')
    vi.stubEnv('NODE_OPTIONS', `--require=${SLOW_CHECK}`)
    vi.stubEnv('SLOW_CHECK_TOLD', told)
    const port = await freePort()
    const operatorPath = join(scratch.base, 'operator.json')
    writeOperator(operatorPath, operatorLayer({ storageRoot: scratch.storageRoot, port }))
    const server = await startServer({ stateRoot: scratch.stateRoot, operatorPath, port })
    try {
      const text = () => (existsSync(told) ? readFileSync(told, 'utf8') : '')
      const check = JSON.parse(await pollUntil('the check to run', text, Boolean)) as {
        pid: number
        root: string
      }
      expect([isAlive(check.pid), existsSync(check.root)]).toEqual([true, true])
      const { code, records, stdout } = await server.stop()
      const result = records.findLast(record => record['kind'] === 'shutdown-result')
      expect(result).toMatchObject({
        overall: 'settled',
        children: [{ role: 'storage' }, { role: 'worker', report: { overall: 'settled' } }],
      })
      expect(code).toBe(0)
      expect([isAlive(check.pid), existsSync(check.root)]).toEqual([false, false])
      expect(stdout).not.toContain('has no sandbox for commands')
    } finally {
      await server.kill()
      scratch.remove()
    }
  },
)
