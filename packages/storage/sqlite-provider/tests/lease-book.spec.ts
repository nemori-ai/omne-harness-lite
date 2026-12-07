import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openLeaseBook } from '../src/lease-book.ts'
import { Leases } from '../src/leases.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'lease-book-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('the owners of the domains, written down', () => {
  it('gives back what it was given once the file is opened again', () => {
    const path = join(root, 'given-back.sqlite')
    const first = openLeaseBook(path)
    expect(first.read()).toEqual(new Map())
    first.write('t1/session/a', { epoch: 1, owner: 'worker-2' })
    first.write('t1/session/a', { epoch: 2, owner: 'worker-2' })
    first.write('t1/session/b', { epoch: 3, owner: null })
    first.close()
    const second = openLeaseBook(path)
    expect(second.read()).toEqual(
      new Map([
        ['t1/session/a', { epoch: 2, owner: 'worker-2' }],
        ['t1/session/b', { epoch: 3, owner: null }],
      ]),
    )
    second.close()
  })

  it('keeps a domain for its owner across a new service of the same file', () => {
    const path = join(root, 'across.sqlite')
    const book = openLeaseBook(path)
    const before = new Leases({ book })
    expect(before.open('t1/session/a', 'worker-2', {})).toEqual({ kind: 'opened', epoch: 1 })
    book.close()
    const again = openLeaseBook(path)
    const after = new Leases({ book: again })
    expect(after.open('t1/session/a', 'worker-3', {})).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    expect(after.open('t1/session/a', 'worker-2', {})).toEqual({ kind: 'opened', epoch: 2 })
    again.close()
  })

  it('writes each owner through to the device: full sync, and the full flush where the platform has one', () => {
    const mac = openLeaseBook(join(root, 'durable-mac.sqlite'), 'darwin')
    expect(mac.durability()).toEqual({ journal: 'wal', synchronous: 2, fullfsync: 1 })
    mac.close()
    const other = openLeaseBook(join(root, 'durable-other.sqlite'), 'linux')
    expect(other.durability()).toEqual({ journal: 'wal', synchronous: 2, fullfsync: 0 })
    other.close()
  })

  it('writes nothing once it was closed', () => {
    const book = openLeaseBook(join(root, 'closed.sqlite'))
    book.close()
    expect(() => book.write('t1/session/a', { epoch: 1, owner: 'worker-2' })).toThrow()
  })
})
