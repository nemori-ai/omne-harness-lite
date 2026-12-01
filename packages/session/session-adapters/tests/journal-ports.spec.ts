import { it, expect } from 'vitest'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import { judgeMessage } from '@omne-harness/message'
import { scene, ok, operation, evidence, instance } from './fixtures/common-journal.ts'
import { resultsOf } from './fixtures/progression.ts'
import { append, askedOf, nextCall, read, takeLoop } from './fixtures/loop-writes.ts'
import type { LoopJournalCommit } from '@omne-harness/agent-contract'
import { retainedCompaction, compactionFixtureGeneration } from './fixtures/compaction.ts'

it('detach and attach fence the former Authority while preserving the original operation answers', async () => {
  const s = await scene('attachments'),
    detached = ok(
      await s.view.journal.detach({
        ...s.access,
        execution: s.execution,
        operation: operation('detach'),
        authority: s.opened.authority,
        reason: evidence('detach'),
      }),
    )
  expect(
    ok(await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
      .executionAttachment,
  ).toBeNull()
  const attached = ok(
    await s.view.journal.attach({
      ...s.access,
      execution: s.execution,
      operation: operation('attach'),
      instance: instance('second'),
      grant: s.input.runtime.grant,
      recovery: detached,
      takeover: null,
    }),
  )
  expect(attached.authority.generation).toBe('2')
  // A write that obliges nothing, under each Authority.
  const later = async (name: string, authority: typeof s.opened.authority) =>
    append(s, name, { append: [askedOf(nextCall(await read(s)), name)], authority })
  expect(await later('former', s.opened.authority)).toMatchObject({
    failure: { kind: 'stale-advance' },
  })
  ok(await later('current', attached.authority))
  expect(
    ok(
      await s.view.journal.query({
        ...s.access,
        execution: s.execution,
        operation: operation('detach'),
      }),
    ).kind,
  ).toBe('committed')
})
it('appendLoop refuses an entry or ended event body as invalid events, because the Journal allocates those', async () => {
  const s = await scene('journal-allocated-events')
  const bodies = [
    { kind: 'entry', entry: sampleReceivedModelResult(s.access.tenant, 'bypassed') },
    { kind: 'ended', conclusion: { kind: 'complete' }, disposition: evidence('bypassed') },
  ] as const
  for (const body of bodies) {
    const refused = await append(s, `bypass-${body.kind}`, {
      append: [askedOf(1, body.kind)],
      events: [body] as unknown as LoopJournalCommit<string>['events'],
    })
    expect(refused).toMatchObject({
      failure: { kind: 'invalid', field: 'events', reason: expect.stringContaining(body.kind) },
    })
  }
  const snapshot = ok(await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
  expect(snapshot.revision).toBe(s.opened.receipt.revision)
  expect(
    ok(
      await s.view.journal.output.read({
        ...s.access,
        execution: s.execution,
        after: null,
        limit: 10,
      }),
    ),
  ).toMatchObject({ kind: 'page', events: [] })
})
it('a context transition and the original Agent answer publish together and recover together', async () => {
  const s = await scene('context-joint'),
    rows = s.backend.controls.entriesOf(s.access.tenant, s.access.session),
    last = rows.findIndex(row => row.kind === 'run.started') - 1
  const judged = judgeMessage({
    id: 'msg_abcdefghijklmnopqrstuv',
    role: 'compaction',
    blocks: [
      {
        kind: 'text',
        id: 'summary',
        text: 'summary',
        visibility: { toHuman: true, toModel: true },
      },
    ],
    covers: { from: rows[0]!.id, to: rows[last]!.id },
    // The accepted input is not in the model view before a step takes it.
    retained: [],
    derivation: compactionFixtureGeneration,
  })
  if (!('ok' in judged) || judged.ok.role !== 'compaction')
    throw new Error('valid compaction message required')
  const message = judged.ok
  await takeLoop(s, 'compaction-take')
  const retained = await retainedCompaction(
    { ...s, history: s.backend.transactions.history },
    message,
  )
  const request = retained.write
  const transition = request.caller
  if (transition.kind !== 'context-transition') throw new Error('a context transition expected')
  const replacement = judgeMessage({
    ...message,
    blocks: [
      {
        kind: 'text',
        id: 'tampered',
        text: 'not the retained result',
        visibility: { toHuman: true, toModel: true },
      },
    ],
  })
  if (!('ok' in replacement) || replacement.ok.role !== 'compaction')
    throw new Error('valid substituted compaction required')
  const substituted = replacement.ok
  expect(
    await s.view.loopJournal.appendLoop({
      ...request,
      operation: operation('substitute-compaction'),
      caller: { ...transition, value: { ...retained.value, message: substituted } },
    }),
  ).toMatchObject({ failure: { kind: 'invalid', field: 'caller' } })
  expect(
    await s.view.loopJournal.appendLoop({
      ...request,
      operation: operation('substitute-source'),
      caller: { ...transition, value: { ...retained.value, history: evidence('another-input') } },
    }),
  ).toMatchObject({ failure: { kind: 'invalid', field: 'caller' } })
  expect(
    await s.view.loopJournal.appendLoop({
      ...request,
      operation: operation('obsolete-compaction'),
      caller: { ...transition, value: { ...retained.value, epoch: 'obsolete-epoch' } },
    }),
    // The adoption is the transition its hand-off prepared: another epoch is refused before Session.
  ).toMatchObject({ failure: { kind: 'invalid', field: 'caller' } })
  s.view.controls.faultWrite(request, 'appendLoop', 'after-publish')
  expect(await s.view.loopJournal.appendLoop(request)).toMatchObject({
    failure: { kind: 'commit-unknown' },
  })
  expect(
    s.backend.controls
      .entriesOf(s.access.tenant, s.access.session)
      .filter(row => row.kind === 'message.compaction'),
  ).toHaveLength(1)
  const root = s.view.controls.root()
  ok(await s.view.loopJournal.appendLoop(request))
  expect(s.view.controls.root()).toBe(root)
  const read = ok(await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
  // The adopted result is processed and released: nothing of it is open.
  expect(
    resultsOf(s).filter(
      item =>
        item.result.producer.kind === 'compaction' &&
        (item.completion === null || item.release.kind === 'pending'),
    ),
  ).toEqual([])
  expect(
    await s.view.loopJournal.appendLoop({
      ...request,
      operation: operation('compact-again'),
      expected: read.revision,
    }),
  ).toHaveProperty('failure.kind', 'invalid')
})
