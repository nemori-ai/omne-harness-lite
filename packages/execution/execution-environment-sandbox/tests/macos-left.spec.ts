/** @module-tag slow */
// 起它们的服务端被强杀时，听日志的进程与出网代理都要跟着没。
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const PROGRAM = fileURLToPath(new URL('./alone/left.mjs', import.meta.url))
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('what a sandbox keeps running beside it', { skip: process.platform !== 'darwin' }, () => {
  it('ends with the process that started it, however that ends', { timeout: 60_000 }, async () => {
    const port = 44_900 + (process.pid % 90)
    const starter = spawn(process.execPath, [PROGRAM, String(port)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let told = ''
    for await (const chunk of starter.stdout) if ((told += String(chunk)).includes('\n')) break
    const kept = JSON.parse(told) as readonly { pid: number; name: string }[]
    try {
      expect(kept.some(({ name }) => name.endsWith('/log'))).toBe(true)
      expect(kept.length).toBeGreaterThan(1)
      starter.kill('SIGKILL')
      await once(starter, 'exit')
      await expect
        .poll(() => kept.filter(({ pid }) => isAlive(pid)), { timeout: 5_000 })
        .toEqual([])
    } finally {
      for (const { pid } of kept) if (isAlive(pid)) process.kill(pid)
    }
  })
})
