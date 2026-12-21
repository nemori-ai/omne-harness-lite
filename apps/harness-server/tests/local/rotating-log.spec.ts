import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { rotatingLog } from '../../src/local/rotating-log.ts'

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rotating-log-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('the server’s own log', () => {
  it('never holds more than its files times their size, and keeps the newest lines', () => {
    const file = join(scratch, 'logs', 'server.log')
    const log = rotatingLog(file, { fileBytes: 100, keep: 2 })
    for (let at = 0; at < 50; at += 1)
      log.write(`line ${String(at).padStart(3, '0')} ${'x'.repeat(10)}\n`)
    const names = readdirSync(join(scratch, 'logs')).sort()
    expect(names).toEqual(['server.log', 'server.log.1', 'server.log.2'])
    const sizes = names.map(name => statSync(join(scratch, 'logs', name)).size)
    for (const size of sizes) expect(size).toBeLessThanOrEqual(100)
    expect(readFileSync(file, 'utf8')).toContain('line 049')
    expect(readFileSync(`${file}.1`, 'utf8')).not.toContain('line 049')
    expect(statSync(join(scratch, 'logs')).mode & 0o777).toBe(0o700)
  })

  it('takes up where an earlier process left the file', () => {
    const file = join(scratch, 'again', 'server.log')
    rotatingLog(file, { fileBytes: 30, keep: 1 }).write('a'.repeat(25) + '\n')
    rotatingLog(file, { fileBytes: 30, keep: 1 }).write('b'.repeat(25) + '\n')
    expect(readFileSync(file, 'utf8')).toBe('b'.repeat(25) + '\n')
    expect(readFileSync(`${file}.1`, 'utf8')).toBe('a'.repeat(25) + '\n')
  })
})
