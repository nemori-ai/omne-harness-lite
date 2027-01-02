import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { connectionRecord } from '../../../src/rows/execution-sandbox/connections.ts'
import { hostProxy, systemProxyIn } from '../../../src/rows/execution-sandbox/host-proxy.ts'

type Kept = Parameters<ReturnType<typeof connectionRecord>['keep']>
const about = { tenant: null, origin: 'call-1', scope: { ref: 'line-1' } } as unknown as Kept[1]
const line = { kind: 'opening', to: 'a.example:443' } as unknown as Kept[0]

describe('the record of connections', () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'connections-')))
  afterEach(() => rmSync(directory, { recursive: true, force: true }))

  it('keeps one file a day that only its owner reads, and lets go of old days and of nothing else', async () => {
    let now = Date.parse('2026-12-30T23:59:00Z')
    writeRecord('2026-12-15.jsonl')
    writeRecord('2026-12-17.jsonl')
    writeRecord('notes.txt')
    const record = connectionRecord(directory, 14, () => now)
    await record.keep(line, about)
    now += 120_000
    await record.keep(line, about)
    await record.clear()
    expect(readdirSync(directory).toSorted()).toEqual([
      '2026-12-17.jsonl',
      '2026-12-30.jsonl',
      '2026-12-31.jsonl',
      'notes.txt',
    ])
    const at = join(directory, '2026-12-30.jsonl')
    expect(statSync(at).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(at, 'utf8'))).toMatchObject({
      at: '2026-12-30T23:59:00.000Z',
      session: 'line-1',
      origin: 'call-1',
      to: 'a.example:443',
    })
  })

  it('keeps each of the first connections of a new deployment, however many come at once', async () => {
    const at = join(directory, 'new', 'connections')
    const record = connectionRecord(at, 14, () => Date.parse('2026-12-30T12:00:00Z'))
    await Promise.all(Array.from({ length: 8 }, () => record.keep(line, about)))
    const kept = readFileSync(join(at, '2026-12-30.jsonl'), 'utf8')
    expect(kept.trim().split('\n')).toHaveLength(8)
  })

  it('makes its place again for the next connection when it could not be made for one', async () => {
    mkdirSync(directory, { recursive: true })
    const taken = join(directory, 'taken')
    writeFileSync(taken, '')
    const record = connectionRecord(join(taken, 'connections'), 14, () => 0)
    await expect(record.keep(line, about)).rejects.toThrow()
    rmSync(taken)
    await record.keep(line, about)
    expect(readdirSync(join(taken, 'connections'))).toEqual(['1970-01-01.jsonl'])
  })
  const writeRecord = (name: string) => writeFileSync(join(directory, name), '')
})

describe('the proxy this computer goes out by', () => {
  const settings = (more: string) => `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : 169.254/16
  }
  ${more}
}`

  it('is what the process was started with, before what the system is set to', async () => {
    const env = { https_proxy: 'http://proxy.example:3128', NO_PROXY: 'a.example, .b.example' }
    expect(await hostProxy(env, 'darwin')).toEqual({
      host: 'proxy.example',
      port: 3128,
      bypass: ['a.example', '.b.example'],
    })
    expect(await hostProxy({ HTTP_PROXY: 'http://proxy.example' }, 'linux')).toMatchObject({
      port: 80,
    })
    expect(await hostProxy({}, 'linux')).toBeUndefined()
  })

  it.each(['socks5://proxy.example:1080', 'http://me:word@proxy.example:3128', 'not a url'])(
    'is not taken from %s',
    async all => {
      expect(await hostProxy({ ALL_PROXY: all }, 'darwin')).toBeUndefined()
    },
  )

  it('is read from what the system prints, when it is on', () => {
    const on = settings('HTTPSEnable : 1\n  HTTPSPort : 7890\n  HTTPSProxy : 127.0.0.1')
    expect(systemProxyIn(on)).toEqual({
      host: '127.0.0.1',
      port: 7890,
      bypass: ['*.local', '169.254/16'],
    })
    expect(systemProxyIn(on.replace('HTTPSEnable : 1', 'HTTPSEnable : 0'))).toBeUndefined()
    expect(systemProxyIn('<dictionary> {\n}')).toBeUndefined()
  })
})
