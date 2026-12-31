import type { SqlStorage } from '@omne-harness/sql-contract'
import { expect, it } from 'vitest'
import { leftBehind, notingRefusals } from '../../../src/rows/governance/refused-reads.ts'

type Answer = Awaited<ReturnType<SqlStorage['read']>>
type Asked = Parameters<SqlStorage['read']>[0]

class Store {
  readonly asked: string[] = []
  next: Answer = { kind: 'read', output: { kind: 'completed' } } as unknown as Answer
  async read(request: Asked): Promise<Answer> {
    this.asked.push(request.handler)
    return this.next
  }
  name(): string {
    return 'the store'
  }
}

const ask = (handler: string) => ({ handler }) as unknown as Asked
const answered = (output: unknown) => ({ kind: 'read', output }) as unknown as Answer

it('tells of a read of its handler that the store stopped or could not answer, and of no read that completed', async () => {
  const store = new Store()
  let refusals = 0
  const noting = notingRefusals(store, { handler: 'governance.projection' }, () => (refusals += 1))
  expect(await noting.read(ask('governance.projection'))).toBe(store.next)
  expect(refusals).toBe(0)
  store.next = answered({ kind: 'stopped', participant: 'one' })
  expect(await noting.read(ask('governance.projection'))).toBe(store.next)
  expect(refusals).toBe(1)
  store.next = { kind: 'unavailable', reason: 'queue_full' } as unknown as Answer
  await noting.read(ask('governance.projection'))
  store.next = answered(null)
  await noting.read(ask('governance.projection'))
  expect(refusals).toBe(3)
  expect(store.asked).toHaveLength(4)
})

it('says nothing of a read of another handler, whatever the store answered, and leaves the rest of the storage as it was', async () => {
  const store = new Store()
  let refusals = 0
  const noting = notingRefusals(store, { handler: 'governance.projection' }, () => (refusals += 1))
  store.next = answered({ kind: 'stopped' })
  expect(await noting.read(ask('assets.read'))).toBe(store.next)
  expect(await notingRefusals(store, undefined, () => (refusals += 1)).read(ask('any'))).toBe(
    store.next,
  )
  expect([refusals, noting.name()]).toEqual([0, 'the store'])
})

it('leaves a reader behind when the scope is open on another epoch, closed or absent; not while it is open on its epoch; and says nothing when the scope could not be seen', () => {
  expect([
    leftBehind('e1', { kind: 'open', epoch: 'e1' }),
    leftBehind('e1', { kind: 'open', epoch: 'e2' }),
    leftBehind('e1', { kind: 'closed' }),
    leftBehind('e1', { kind: 'absent' }),
    leftBehind('e1', { kind: 'unavailable', reason: 'queue_full' }),
  ]).toEqual([false, true, true, true, undefined])
})
