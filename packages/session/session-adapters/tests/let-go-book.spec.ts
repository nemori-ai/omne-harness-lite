import { afterEach, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { heldBook } from '../src/cordis/journal-books.ts'
import { ok } from './fixtures/common-journal.ts'
import { nodeFailed } from './fixtures/finish.ts'
import { finishWrite } from './fixtures/loop-writes.ts'
import { handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const scenes: SqlScene[] = []
afterEach(async () => {
  for (const scene of scenes.splice(0)) await scene.close()
})

const failed = { kind: 'fail' as const, failure: nodeFailed() }

const held = (s: SqlScene) => {
  const tenant = tenantCodec.encode(s.access.tenant)
  if (!tenant.ok) throw new Error('fixture tenant')
  return heldBook(s.storage, tenant.value, s.access.session)
}
const load = (s: SqlScene) => s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution })

async function running(name: string) {
  const s = await sqlScene(name)
  scenes.push(s)
  const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  return s
}

it('a session with an execution under way keeps its book', async () => {
  const s = await running('let-go-running')
  ok(await load(s))
  const before = held(s)
  expect(before).not.toBeNull()
  s.journals.letGo(s.access)
  expect(held(s)).toBe(before)
})

it('a session at rest leaves no book, and a view taken before reads the log again', async () => {
  const s = await running('let-go-ended')
  ok(await s.view.loopJournal.appendLoop(await finishWrite(s, 'let-go-end', failed)))
  const ended = ok(await load(s))
  s.journals.letGo(s.access)
  expect(held(s)).toBeNull()
  expect(ok(await load(s))).toEqual(ended)
})

it('one asked while a call is under way stays, and the call ends as it would have', async () => {
  const s = await running('let-go-asked')
  ok(await s.view.loopJournal.appendLoop(await finishWrite(s, 'let-go-asked-end', failed)))
  const asked = load(s)
  s.journals.letGo(s.access)
  const answer = ok(await asked)
  expect(answer.state).toMatchObject({ kind: 'ended' })
})
