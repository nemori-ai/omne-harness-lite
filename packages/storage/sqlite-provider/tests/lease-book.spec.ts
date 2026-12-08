import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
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

  it('keeps every owner a domain was written under, also once it was let go, and gives them back when the file is opened again', () => {
    const path = join(root, 'holders.sqlite')
    const first = openLeaseBook(path)
    expect(first.holders()).toEqual(new Map())
    first.write('t1/session/a', { epoch: 1, owner: 'worker-3' })
    first.write('t1/session/a', { epoch: 2, owner: 'worker-2' })
    first.write('t1/session/a', { epoch: 3, owner: 'worker-3' })
    first.write('t1/session/a', { epoch: 3, owner: null })
    first.write('t1/session/b', { epoch: 1, owner: null })
    first.write('t1/session/c', { epoch: 1, owner: 'worker-2' })
    first.close()
    const second = openLeaseBook(path)
    expect(second.holders()).toEqual(
      new Map([
        ['t1/session/a', ['worker-2', 'worker-3']],
        ['t1/session/c', ['worker-2']],
      ]),
    )
    const leases = new Leases({ book: second })
    expect(leases.open('t1/session/a', 'worker-4', {}, true)).toEqual({ kind: 'opened', epoch: 4 })
    expect(leases.holders('t1/session/a')).toEqual(['worker-2', 'worker-3', 'worker-4'])
    second.close()
    const third = openLeaseBook(path)
    expect(third.holders().get('t1/session/a')).toEqual(['worker-2', 'worker-3', 'worker-4'])
    third.close()
  })

  it('writes the owner and its name together or not at all: a write that fails leaves nothing behind and the next one goes through', () => {
    const path = join(root, 'together.sqlite')
    const book = openLeaseBook(path)
    book.write('t1/session/a', { epoch: 1, owner: 'worker-2' })
    expect(() => book.write('t1/session/a', { epoch: 2, owner: {} as never })).toThrow()
    expect(book.read()).toEqual(new Map([['t1/session/a', { epoch: 1, owner: 'worker-2' }]]))
    book.write('t1/session/a', { epoch: 2, owner: 'worker-3' })
    expect(book.read()).toEqual(new Map([['t1/session/a', { epoch: 2, owner: 'worker-3' }]]))
    expect(book.holders()).toEqual(new Map([['t1/session/a', ['worker-2', 'worker-3']]]))
    book.close()
  })

  it('opens a file an earlier build wrote, which has the owners and no list of who held what', () => {
    const path = join(root, 'earlier.sqlite')
    const earlier = new DatabaseSync(path)
    earlier.exec(
      'create table lease (domain text primary key, epoch integer not null, owner text) without rowid',
    )
    earlier.exec("insert into lease values ('t1/session/a', 7, 'worker-2')")
    earlier.close()
    const book = openLeaseBook(path)
    expect(book.read()).toEqual(new Map([['t1/session/a', { epoch: 7, owner: 'worker-2' }]]))
    expect(book.holders()).toEqual(new Map())
    expect(new Leases({ book }).holders('t1/session/a')).toEqual(['worker-2'])
    book.close()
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
