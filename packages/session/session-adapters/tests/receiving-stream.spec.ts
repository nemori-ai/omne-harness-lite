import { it, expect } from 'vitest'
import { assistantMessage } from '@omne-harness/session-contract/testing'
import { scene, ok, operation, evidence } from './fixtures/common-journal.ts'
import { issue, sayWrite } from './fixtures/loop-writes.ts'
import { resultsOf } from './fixtures/progression.ts'
import { toolCall } from './fixtures/tool-call.ts'

it('receives a Tool account using the actual committed Pending binding without the suite bind control', async () => {
  const s = await scene('actual-tool-reception'),
    tool = toolCall(s.access.tenant)
  await issue(s, 'pending', [tool.pending])
  const { material: _material, ...entry } = tool.entry,
    material = {
      kind: 'facts' as const,
      schema: { owner: 'test', name: 'account', revision: '1', digest: 'test:account' },
      value: { kind: 'string' as const, value: 'complete Tool account fixture' },
    },
    request = {
      ...s.access,
      execution: s.execution,
      operation: operation('receive'),
      entry,
      material,
    }
  const committed = ok(await s.view.received.commit(request))
  if (committed.kind !== 'committed') throw new Error('commit expected')
  expect(
    ok(await s.view.materials.read({ ...s.access, source: committed.value.entry.material })),
  ).toEqual(material)
  expect(
    ok(
      await s.view.entries.read({ ...s.access, execution: s.execution, after: null, limit: 10 }),
    ).items.map(item => item.entry),
  ).toEqual([committed.value.entry])
  expect(resultsOf(s)).toEqual([])
  const root = s.view.controls.root()
  expect(ok(await s.view.received.query(request))).toMatchObject({
    kind: 'committed',
    value: { saved: committed.value.saved },
  })
  expect(s.view.controls.root()).toBe(root)
})
it('live output wakes only after the joint root is published and abort releases its wait', async () => {
  const s = await scene('live-output'),
    signal = new AbortController(),
    iterator = s.view.journal.output
      .events({ ...s.access, execution: s.execution, after: null, signal: signal.signal })
      [Symbol.asyncIterator](),
    next = iterator.next()
  const message = assistantMessage('published')
  const request = await sayWrite(s, 'message', message, evidence('message'), evidence('admission'))
  const pause = s.view.controls.pauseWrite(request, 'appendLoop'),
    writing = s.view.loopJournal.appendLoop(request)
  await pause.reached
  expect(
    s.backend.controls
      .entriesOf(s.access.tenant, s.access.session)
      .some(row => row.kind === 'message.assistant'),
  ).toBe(false)
  expect(
    ok(await s.view.status({ ...s.access, execution: s.execution })).output.emittedThrough,
  ).toBeNull()
  pause.release()
  const receipt = ok(await writing),
    published = await next
  expect(published.done).toBe(false)
  expect(published.value).toMatchObject({
    ok: { kind: 'page', events: [{ cause: receipt.evidence }] },
  })
  expect(
    s.backend.controls
      .entriesOf(s.access.tenant, s.access.session)
      .filter(row => row.kind === 'message.assistant'),
  ).toHaveLength(1)
  const waiting = iterator.next()
  signal.abort()
  expect((await waiting).done).toBe(true)
})
