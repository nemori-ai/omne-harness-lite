import { afterEach, describe, expect, it } from 'vitest'
import { EXECUTION_RECORD_HANDLERS } from '@omne-harness/session-storage-sql/participants'
import type { JsonValue } from '@omne-harness/sql-contract'
import { ok } from './fixtures/common-journal.ts'
import { takeLoop, takeWrite } from './fixtures/loop-writes.ts'
import { handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const scenes: SqlScene[] = []
afterEach(async () => {
  for (const s of scenes.splice(0)) await s.close()
})

type Json = { [key: string]: unknown }

// The open items of a rebuilt copy, with the empty batch renamed in its step and the cursor.
function renamed(output: JsonValue, id: string): JsonValue {
  const copy = structuredClone(output) as { items?: { family: string; body: Json }[] }
  for (const item of copy.items ?? []) {
    const text = typeof item.body === 'string'
    const body = (text ? JSON.parse(item.body as unknown as string) : item.body) as Json
    if (item.family === 'step') {
      const batch = body['batch'] as { id: string; ordered: unknown[] } | undefined
      if (batch?.ordered.length === 0) batch.id = id
    }
    if (item.family === 'exec') {
      const cursor = body['cursor'] as Json
      if (typeof cursor['inputBatch'] === 'string') cursor['inputBatch'] = id
    }
    item.body = (text ? JSON.stringify(body) : body) as Json
  }
  return copy as unknown as JsonValue
}

async function afterEmptyTake(name: string) {
  const s = await sqlScene(name)
  scenes.push(s)
  const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  await takeLoop(s, 'take-input')
  const empty = await takeWrite(s, 'take-nothing')
  const [taken] = empty.events
  expect(taken?.kind === 'input-taken' && taken.batch.ordered).toHaveLength(0)
  ok(await s.view.loopJournal.appendLoop(empty))
  return s
}

const load = (s: SqlScene) =>
  s.fresh().loopJournal.loadLoop({ ...s.access, execution: s.execution })

describe('the range of an empty batch in a rebuilt Journal copy', () => {
  it('is the range its own identity names: a copy rebuilt from the durable records loads', async () => {
    const s = await afterEmptyTake('taken-range-own')
    ok(await load(s))
  })

  it.each([
    { name: 'not of the form execution/batch/from-to', id: (e: string) => `${e}/batch/first` },
    { name: 'a range with from and to apart', id: (e: string) => `${e}/batch/1-0` },
    { name: 'a range beyond the accepted inputs', id: (e: string) => `${e}/batch/9-9` },
    {
      name: 'an identity of another execution that names a range this one accepted',
      id: () => 'another-execution/batch/1-1',
    },
  ])('$name leaves the range unknown, and the load still fails', async ({ id }) => {
    const s = await afterEmptyTake('taken-range-foreign')
    const bad = id(String(s.execution))
    s.rewriteReads.current = (request, answer) =>
      request.handler === EXECUTION_RECORD_HANDLERS.openItems && answer.kind === 'read'
        ? { ...answer, output: renamed(answer.output, bad) }
        : answer
    await expect(load(s)).rejects.toThrow('original input batch range is unavailable')
  })
})
