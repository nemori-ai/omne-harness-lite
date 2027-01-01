import { createHash } from 'node:crypto'
import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import { describe, expect, it } from 'vitest'
import {
  decodeActionId,
  decodeConsumptionId,
  type ActionId,
  type HandoffOutcome,
  type InputBatch,
  type LoopJournalCommit,
  type LoopOutcome,
  type LoopRecordEntry,
  type PassageId,
  type PendingCall,
  type PendingHandoff,
  type StepId,
} from '@omne-harness/agent-contract'
import type { ModelInvocationRef } from '@omne-harness/model-contract'

type InputBatchEvent = LoopJournalCommit<string>['events'][number]
import {
  evidence,
  LOOP_ADOPTION,
  ok,
  operation,
  operationId,
  scene,
} from './fixtures/common-journal.ts'
import { assistantMessage } from '@omne-harness/session-contract/testing'
import { toolMessage } from './fixtures/main-reply.ts'
import { accept } from './fixtures/progression.ts'
import { toolCall } from './fixtures/tool-call.ts'
import { rowData } from '../src/testing/session-values.ts'
import { canonical } from '../src/testing/canonical.ts'
import { fullViewOf } from '../src/testing/closed-items.ts'
import {
  projectExecution,
  projectFragments,
  projectReceiving,
} from '../src/testing/journal-records.ts'
import { JOURNAL_OWNER } from '../src/testing/journal-values.ts'

const loopScene = (name: string) => scene(name)
type Scene = Awaited<ReturnType<typeof loopScene>>
type Write = Pick<LoopJournalCommit<string>, 'append'> &
  Partial<
    Pick<
      LoopJournalCommit<string>,
      'events' | 'effects' | 'caller' | 'handoff' | 'replyAdmission' | 'adopted'
    >
  >

const at = (s: Scene) => ({ ...s.access, execution: s.execution })
const read = async (s: Scene) => ok(await s.view.loopJournal.loadLoop(at(s)))
const delivered = (s: Scene) =>
  s.backend.controls
    .entriesOf(s.access.tenant, s.access.session)
    .filter(row => row.kind === 'message.delivered')
    .map(row => rowData(row)['input'])

async function commitOf(s: Scene, name: string, write: Write): Promise<LoopJournalCommit<string>> {
  return {
    ...at(s),
    operation: operation(name),
    authority: s.opened.authority,
    expected: (await read(s)).revision,
    events: [],
    effects: [],
    caller: { kind: 'none' },
    ...write,
  }
}

const append = async (s: Scene, name: string, write: Write) =>
  s.view.loopJournal.appendLoop(await commitOf(s, name, write))

async function taking(s: Scene, call: number): Promise<{ batch: InputBatch; write: Write }> {
  const { inputWatermark } = await read(s)
  const { batch } = ok(await s.view.journal.inputs({ ...at(s), watermark: inputWatermark }))
  return {
    batch,
    write: {
      append: [
        { kind: 'taken', call, batch: batch.id },
        { kind: 'fed', call, answer: { kind: 'inline', value: null } },
      ],
      events: [{ kind: 'input-taken', batch }],
    },
  }
}

// A call as the engine asks it: the request, then its before-call pass with no members.
const asking = (
  call: number,
  target: Extract<LoopRecordEntry, { kind: 'asked' }>['target'],
): LoopRecordEntry[] => [
  { kind: 'asked', call, target, request: { name: 'tool', arguments: null } },
  { kind: 'agent-pass', call, point: 'before_action', action: null, chain: [] },
  { kind: 'agent-passed', call, point: 'before_action', action: null, outcome: 'go', effect: null },
]

const finishing = (call: number): LoopRecordEntry => ({
  kind: 'issued',
  call,
  target: { kind: 'finish', outcome: { kind: 'complete' } },
})

describe('a loop execution in the Session log', () => {
  it('opens with the adoption as its first entry', async () => {
    const s = await loopScene('loop-open')
    const loaded = await read(s)
    expect(loaded.entries).toEqual([{ kind: 'adopted', adoption: LOOP_ADOPTION }])
    expect(loaded.revision).toBe(s.opened.receipt.revision)
    expect(loaded.definition).toEqual(s.input.runtime.definition)
    expect(loaded.executionAttachment).toEqual(s.opened.authority)
    expect(loaded.history.revision).toBe(loaded.revision)
    expect(ok(await s.view.status(at(s)))).toEqual({
      revision: loaded.revision,
      output: { emittedThrough: null, acknowledgedThrough: null },
    })
  })

  it('hands every reader the same frozen entry, which nothing done to what was appended changes', async () => {
    const s = await loopScene('loop-one-entry')
    const { write } = await taking(s, 1)
    const seen = ['a']
    const answer = { kind: 'inline' as const, value: { seen } }
    const fed: LoopRecordEntry = { kind: 'fed', call: 1, answer }
    ok(await append(s, 'take', { ...write, append: [write.append[0]!, fed] }))
    seen.push('b')
    const first = await read(s)
    const second = await read(s)
    expect(first.entries.at(-1)).toMatchObject({ answer: { value: { seen: ['a'] } } })
    // The list itself, not a copy: its reader knows that the next one goes on from it.
    expect(second.entries).toBe(first.entries)
    expect(Object.isFrozen(first.entries)).toBe(true)
    for (const [at, entry] of first.entries.entries()) expect(second.entries[at]).toBe(entry)
    const last = first.entries.at(-1) as unknown as { answer: typeof answer }
    expect([last, last.answer, last.answer.value.seen].every(Object.isFrozen)).toBe(true)
  })

  it('takes a batch: its entries, its input-taken event and the delivery to the Session commit together', async () => {
    const s = await loopScene('loop-take')
    const { batch, write } = await taking(s, 1)
    expect(await append(s, 'bare-take', { append: write.append })).toMatchObject({
      failure: { kind: 'invalid', field: 'events' },
    })
    expect(
      await append(s, 'bare-event', {
        append: [{ kind: 'taken', call: 1, batch: 'another' as InputBatch['id'] }],
        events: [{ kind: 'input-taken', batch }],
      }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'events' } })
    expect(delivered(s)).toEqual([])
    const receipt = ok(await append(s, 'take', write))
    expect(delivered(s)).toEqual(['input-1'])
    const loaded = await read(s)
    expect(loaded.entries.map(entry => entry.kind)).toEqual(['adopted', 'taken', 'fed'])
    expect(loaded.revision).toBe(receipt.revision)
    expect(ok(await s.view.status(at(s))).output.emittedThrough).toBe('1')
  })

  it('commits on the revision it expects, recognizes the same write and refuses another under its operation', async () => {
    const s = await loopScene('loop-revision')
    const { write } = await taking(s, 1)
    const first = await commitOf(s, 'take', write)
    const receipt = ok(await s.view.loopJournal.appendLoop(first))
    expect(ok(await s.view.loopJournal.appendLoop(first))).toEqual(receipt)
    expect(
      await s.view.loopJournal.appendLoop({ ...first, append: [first.append[0]!] }),
    ).toMatchObject({ failure: { kind: 'conflict' } })
    expect(
      await s.view.loopJournal.appendLoop({ ...first, operation: operation('stale') }),
    ).toEqual({ failure: { kind: 'changed' } })
  })

  it('refuses entries that break the record, and nothing changes', async () => {
    const s = await loopScene('loop-broken')
    const before = await read(s)
    expect(
      await append(s, 'skip', {
        append: [{ kind: 'fed', call: 3, answer: { kind: 'inline', value: null } }],
      }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'append' } })
    expect(await read(s)).toEqual(before)
  })

  it('refuses an answer that is not plain data: storage would hand back another value', async () => {
    const s = await loopScene('loop-not-data')
    const before = await read(s)
    const { write } = await taking(s, 1)
    const [taken] = write.append
    expect(
      await append(s, 'not-data', {
        ...write,
        append: [taken!, { kind: 'fed', call: 1, answer: { kind: 'inline', value: Number.NaN } }],
      }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'append' } })
    expect(await read(s)).toEqual(before)
    expect(delivered(s)).toEqual([])
  })

  it('issues a call to the outside only with its effect, and finishes only once every such call is answered or handed over', async () => {
    const s = await loopScene('loop-finish')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    ok(
      await s.backend.controls.interpret({
        ...at(s),
        sequence: '1',
        operation: operationId('interpret-take'),
      }),
    )
    const tool = toolCall(s.access.tenant)
    const effect = {
      pending: tool.pending,
      action: tool.pending.action,
      authority: s.opened.authority,
    }
    const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
    const issued: LoopRecordEntry = { kind: 'issued', call: 2, target }
    expect(await append(s, 'unasked', { append: [issued], effects: [effect] })).toMatchObject({
      failure: { kind: 'invalid', field: 'append' },
    })
    ok(await append(s, 'ask', { append: asking(2, target) }))
    expect(await append(s, 'bare-issue', { append: [issued] })).toMatchObject({
      failure: { kind: 'invalid', field: 'effects' },
    })
    const blocked: LoopRecordEntry = {
      kind: 'blocked',
      call: 2,
      target,
      by: 'admission',
      reason: 'denied',
    }
    expect(await append(s, 'bare-effect', { append: [blocked], effects: [effect] })).toMatchObject({
      failure: { kind: 'invalid', field: 'effects' },
    })
    ok(await append(s, 'issue', { append: [issued], effects: [effect] }))
    const ends: LoopRecordEntry = {
      kind: 'finished',
      standing: NO_STANDING,
      outcome: { kind: 'complete' },
    }
    expect(await append(s, 'early', { append: [finishing(3), ends] })).toMatchObject({
      failure: { kind: 'invalid', field: 'append' },
    })
    expect((await read(s)).state.kind).not.toBe('ended')
    ok(
      await append(s, 'background', {
        append: [
          { kind: 'custody', call: 2, action: null, why: 'background' },
          { kind: 'fed', call: 2, answer: { kind: 'inline', value: 'backgrounded' } },
        ],
      }),
    )
    ok(await append(s, 'finish', { append: [finishing(3), ends] }))
    expect((await read(s)).state).toMatchObject({ kind: 'ended', conclusion: { kind: 'complete' } })
    expect(ok(await s.view.journal.query({ ...at(s), operation: operation('finish') })).kind).toBe(
      'committed',
    )
    const page = ok(await s.view.journal.output.read({ ...at(s), after: null, limit: 20 }))
    expect(page.kind === 'page' && page.events.at(-1)?.body.kind).toBe('ended')
    expect(
      await append(s, 'after', {
        append: [{ kind: 'fed', call: 3, answer: { kind: 'inline', value: null } }],
      }),
    ).toEqual({ failure: { kind: 'terminal' } })
  })

  it('lets an action of a batch out only behind the barrier and in the order named, each with its effect', async () => {
    const s = await loopScene('loop-batch-barrier')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const [a, b] = [toolCall(s.access.tenant, 'a'), toolCall(s.access.tenant, 'b')]
    const effectOf = (tool: ReturnType<typeof toolCall>) => ({
      pending: tool.pending,
      action: tool.pending.action,
      authority: s.opened.authority,
    })
    const [first, second] = [a.pending.action, b.pending.action]
    const judged = (action: ActionId): LoopRecordEntry[] => [
      { kind: 'agent-pass', call: 2, point: 'before_action', action, chain: [] },
      {
        kind: 'agent-passed',
        call: 2,
        point: 'before_action',
        action,
        outcome: 'go',
        effect: null,
      },
      {
        kind: 'judged',
        call: 2,
        action,
        verdict: {
          kind: 'allowed',
          concurrent: false,
          request: null,
          admission: {
            evidence: { owner: 'agent', record: 'admitted', revision: '1', digest: 'sha256:a' },
            notice: null,
          },
        },
      },
    ]
    const batch: LoopRecordEntry = {
      kind: 'asked',
      call: 2,
      target: { kind: 'act', actions: [first, second] },
      request: { model: 1, ids: ['a', 'b'] },
    }
    ok(await append(s, 'ask', { append: [batch, ...judged(first)] }))
    const sent = (action: ActionId): LoopRecordEntry => ({ kind: 'sent', call: 2, action })
    expect(
      await append(s, 'early', { append: [sent(first)], effects: [effectOf(a)] }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'append' } })
    ok(await append(s, 'judge-b', { append: judged(second) }))
    expect(
      await append(s, 'ahead', { append: [sent(second)], effects: [effectOf(b)] }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'append' } })
    expect(await append(s, 'bare', { append: [sent(first)] })).toMatchObject({
      failure: { kind: 'invalid', field: 'effects' },
    })
    ok(await append(s, 'send-a', { append: [sent(first)], effects: [effectOf(a)] }))
    expect((await read(s)).entries.at(-1)).toEqual(sent(first))
  })

  it('keeps what a call of the loop left for a person: its node and the digests of what it was asked and what the graph heard (C311)', async () => {
    const s = await loopScene('loop-recorded')
    const request = { name: 'read_file', arguments: { path: 'NOTES.md' } }
    const answer = { kind: 'heard' as const, value: { ok: false, blocked: true, text: 'no' } }
    const event = { kind: 'call-recorded' as const, call: 1, node: 'fan/read', request, answer }
    const next = { ...event, call: 2, node: 'fan/write' }
    const { write } = await taking(s, 1)
    ok(await append(s, 'take', { ...write, events: [...(write.events ?? []), event, next] }))
    const events = ok(await s.view.journal.output.read({ ...at(s), after: null, limit: 10 }))
    if (events.kind !== 'page') throw new Error('the events are unavailable')
    expect(events.events.map(each => each.body)).toContainEqual(event)
    for (const each of events.events)
      ok(
        await s.backend.controls.interpret({
          ...at(s),
          sequence: each.sequence,
          operation: operationId(`interpret-${each.sequence}`),
        }),
      )
    const digest = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex')
    const records = s.backend.controls
      .entriesOf(s.access.tenant, s.access.session)
      .filter(row => row.kind === 'run.call-recorded')
      .map(row => rowData(row)['record'])
    const kept = { request: digest(request), outcome: { kind: 'heard', answer: digest(answer) } }
    expect(records).toEqual([
      { call: 1, node: 'fan/read', ...kept },
      { call: 2, node: 'fan/write', ...kept },
    ])
  })

  it('ends a failed loop with a reason Session reads as a node failure', async () => {
    const s = await loopScene('loop-fail')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const failure = {
      kind: 'node-failed' as const,
      category: 'rejected' as const,
      failureKind: 'invalid' as const,
      diagnostic: 'call 3 is not the one recorded',
      at: '2026-11-28T09:00:00.000Z',
      cause: { owner: 'agent', record: 'run/loop/stopped', revision: '1', digest: 'sha256:x' },
    }
    const standing = {
      exits: [{ node: 'take', exit: 'taken', to: 'model', times: 1 }],
      shares: [{ node: 'fan', returned: 2, raised: 0, withdrawn: 1 }],
      stopped: [],
    }
    ok(
      await append(s, 'fail', {
        append: [{ kind: 'finished', outcome: { kind: 'fail', failure }, standing }],
      }),
    )
    expect((await read(s)).state).toMatchObject({ kind: 'ended', conclusion: { kind: 'fail' } })
    const events = ok(await s.view.journal.output.read({ ...at(s), after: null, limit: 10 }))
    if (events.kind !== 'page') throw new Error('the events are unavailable')
    for (const event of events.events)
      ok(
        await s.backend.controls.interpret({
          ...at(s),
          sequence: event.sequence,
          operation: operationId(`interpret-${event.sequence}`),
        }),
      )
    const ends = s.backend.controls
      .entriesOf(s.access.tenant, s.access.session)
      .filter(row => row.kind === 'run.terminal')
      .map(row => rowData(row)['end'])
    expect(ends).toMatchObject([
      {
        conclusion: 'fail',
        failure: { kind: 'node-failed', node: 'loop:careful', category: 'rejected' },
        standing,
      },
    ])
  })
})

describe('a loop execution that a call ended as failed', () => {
  async function endedOn(name: string, failure: Readonly<Record<string, unknown>>) {
    const s = await loopScene(name)
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const stamp = {
      diagnostic: 'call 2: the model call failed',
      at: '2026-11-28T09:00:00.000Z',
      cause: { owner: 'agent', record: 'run/step-2/x', revision: '1', digest: 'sha256:x' },
    }
    const outcome = { kind: 'fail', failure: { ...failure, ...stamp } } as unknown as LoopOutcome
    ok(await append(s, 'fail', { append: [{ kind: 'finished', standing: NO_STANDING, outcome }] }))
    const events = ok(await s.view.journal.output.read({ ...at(s), after: null, limit: 10 }))
    if (events.kind !== 'page') throw new Error('the events are unavailable')
    for (const event of events.events)
      ok(
        await s.backend.controls.interpret({
          ...at(s),
          sequence: event.sequence,
          operation: operationId(`interpret-${event.sequence}`),
        }),
      )
    return s.backend.controls
      .entriesOf(s.access.tenant, s.access.session)
      .filter(row => row.kind === 'run.terminal')
      .map(row => rowData(row)['end'])
  }

  it('ends the Run with the node of the graph the loop stopped at, when the failure names one (C307)', async () => {
    const failure = {
      kind: 'node-failed',
      category: 'exception',
      failureKind: 'invalid',
      node: 'fan/give-up',
    }
    expect(await endedOn('loop-failed-at', failure)).toMatchObject([
      {
        conclusion: 'fail',
        failure: { kind: 'node-failed', node: 'fan/give-up', category: 'exception' },
      },
    ])
  })

  it('ends the Run as no-reply with the fault Model gave, and with no fault when Model gave none', async () => {
    const fault = {
      cause: 'upstream-unavailable',
      diagnostic: 'connect-timeout',
      upstreamStatus: null,
    }
    const call = 'mcall_loop_failed'
    expect(await endedOn('loop-no-reply', { kind: 'no-reply', call, fault })).toEqual([
      {
        conclusion: 'fail',
        standing: NO_STANDING,
        failure: {
          kind: 'no-reply',
          cause: 'upstream-unavailable',
          upstreamStatus: null,
          diagnostic: 'connect-timeout',
        },
      },
    ])
    expect(await endedOn('loop-empty-reply', { kind: 'no-reply', call, fault: null })).toEqual([
      {
        conclusion: 'fail',
        standing: NO_STANDING,
        failure: { kind: 'no-reply', cause: null, upstreamStatus: null, diagnostic: null },
      },
    ])
  })

  it('ends the Run as cannot-fit with its reason, and an extension stop as its kind', async () => {
    expect(
      await endedOn('loop-cannot-fit', { kind: 'cannot-fit', reason: 'after-compaction' }),
    ).toEqual([
      {
        conclusion: 'fail',
        standing: NO_STANDING,
        failure: { kind: 'cannot-fit', reason: 'after-compaction' },
      },
    ])
    const rejected = { kind: 'request-rejected', field: '/messages/1', reason: 'orphan-tool-call' }
    expect(await endedOn('loop-rejected', rejected)).toEqual([
      {
        conclusion: 'fail',
        standing: NO_STANDING,
        failure: { ...rejected, diagnostic: 'call 2: the model call failed' },
      },
    ])
    expect(await endedOn('loop-stopped', { kind: 'extension-stop' })).toEqual([
      { conclusion: 'fail', standing: NO_STANDING, failure: { kind: 'extension-stop' } },
    ])
  })
})

describe("the observers of a loop execution's end", () => {
  it('owe the end: after it the record takes what they concluded, at whatever revision, and nothing else', async () => {
    const s = await loopScene('loop-observed')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const failure = {
      kind: 'node-failed' as const,
      category: 'rejected' as const,
      failureKind: 'invalid' as const,
      diagnostic: 'the loop gave up',
      at: '2026-11-28T09:00:00.000Z',
      cause: { owner: 'agent', record: 'run/loop/stopped', revision: '1', digest: 'sha256:x' },
    }
    const outcome = { kind: 'fail' as const, failure }
    const ended = await commitOf(s, 'fail', {
      append: [
        { kind: 'issued', call: 2, target: { kind: 'finish', outcome } },
        { kind: 'agent-pass', call: 2, point: 'after_terminal', action: null, chain: ['witness'] },
        { kind: 'finished', standing: NO_STANDING, outcome },
      ],
    })
    ok(await s.view.loopJournal.appendLoop(ended))
    const events = ok(await s.view.journal.output.read({ ...at(s), after: null, limit: 10 }))
    if (events.kind !== 'page') throw new Error('the events are unavailable')
    for (const event of events.events)
      ok(
        await s.backend.controls.interpret({
          ...at(s),
          sequence: event.sequence,
          operation: operationId(`interpret-${event.sequence}`),
        }),
      )
    const last = events.events.at(-1)?.sequence
    if (last === undefined) throw new Error('the end emitted no event')
    ok(
      await s.view.journal.acknowledge({
        ...at(s),
        operation: operation('acknowledge'),
        through: last,
        receipt: null,
      }),
    )
    const kept = await read(s)
    expect(kept.entries.at(-1)).toEqual({ kind: 'finished', standing: NO_STANDING, outcome })
    // Session revoked the advancement with the Run's end: the holder is refused before the end is.
    expect(await append(s, 'late', (await taking(s, 3)).write)).toEqual({
      failure: { kind: 'stale-advance' },
    })
    expect(await read(s)).toEqual(kept)
    ok(
      await s.view.loopJournal.appendLoop({
        ...ended,
        operation: operation('observed'),
        expected: ended.expected,
        append: [
          {
            kind: 'agent-member',
            call: 2,
            point: 'after_terminal',
            action: null,
            index: 0,
            conclusion: { output: { kind: 'observed' } },
          },
          {
            kind: 'agent-passed',
            call: 2,
            point: 'after_terminal',
            action: null,
            outcome: 'go',
            effect: null,
          },
        ],
      }),
    )
    expect((await read(s)).entries.at(-1)).toMatchObject({ kind: 'agent-passed', outcome: 'go' })
  })
})

describe('what the writer refuses of a loop execution', () => {
  it('opens once: a repeat is the original open whatever instance it chose afresh, the instance its inputs were admitted under included; another loop under its operation conflicts', async () => {
    const s = await loopScene('loop-open-again')
    const again = s.input
    expect(ok(await s.view.loopJournal.openLoop(again))).toEqual(s.opened)
    const elsewhere = 'agent-instance-elsewhere' as typeof again.runtime.instance
    const afresh = {
      ...again,
      runtime: { ...again.runtime, instance: elsewhere },
      originals: again.originals.map(original => ({
        ...original,
        outcome: {
          ...original.outcome,
          origin: { ...original.outcome.origin, instance: elsewhere },
        },
      })) as unknown as typeof again.originals,
    }
    expect(ok(await s.view.loopJournal.openLoop(afresh))).toEqual(s.opened)
    expect(
      await s.view.loopJournal.openLoop({ ...again, adoption: { ...LOOP_ADOPTION, version: '2' } }),
    ).toMatchObject({ failure: { kind: 'conflict' } })
  })

  it('refuses a stale authority, the event bodies it allocates itself and a caller that compacts', async () => {
    const s = await loopScene('loop-refusals')
    const { write } = await taking(s, 1)
    const stale = { ...s.opened.authority, generation: '2' }
    expect(
      await s.view.loopJournal.appendLoop({
        ...(await commitOf(s, 'stale', write)),
        authority: stale,
      }),
    ).toEqual({ failure: { kind: 'stale-advance' } })
    const ended = { kind: 'ended' } as unknown as InputBatchEvent
    expect(
      await append(s, 'allocated', { ...write, events: [...(write.events ?? []), ended] }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'events' } })
    const compacting = {
      kind: 'custody',
      result: { producer: { kind: 'compaction' } },
    } as unknown as LoopJournalCommit<string>['caller']
    expect(await append(s, 'compacting', { ...write, caller: compacting })).toMatchObject({
      failure: { kind: 'invalid', field: 'caller' },
    })
    expect(delivered(s)).toEqual([])
  })

  it("prepares a message's handoff alone, reads it back as pending, and applies only the outcome of that request", async () => {
    const s = await loopScene('loop-handoff')
    const { write } = await taking(s, 1)
    ok(await append(s, 'take', write))
    const message = toolMessage()
    const request: PendingHandoff = {
      kind: 'execution',
      reference: { kind: 'execution', execution: s.execution, operation: operation('message-2') },
      predecessor: (await read(s)).revision,
      position: { step: 'loop-step-2' as StepId, node: 'loop', slot: 'reminder' },
      source: { kind: 'reminder', passage: 'loop-call-2/reminder' as PassageId },
      candidate: message,
      originalAdvance: s.opened.authority,
      predecessorHandoff: null,
    }
    const prepare = { kind: 'prepare' as const, request }
    const entries = asking(2, { kind: 'tool', tool: 'Files', action: 'loop-call-2' as ActionId })
    expect(await append(s, 'prepare-with', { append: entries, handoff: prepare })).toMatchObject({
      failure: { kind: 'invalid', field: 'handoff' },
    })
    ok(await append(s, 'prepare', { append: [], handoff: prepare }))
    expect((await read(s)).handoff).toEqual(request)
    const admission = evidence('admission/message-2')
    const outcomeOf = (of: PendingHandoff): HandoffOutcome => ({
      request: of,
      origin: null,
      provider: { owner: 'test', name: 'admission', revision: '1', digest: 'd' },
      qualification: evidence('qualification'),
      record: evidence('handoff-record'),
      decision: { kind: 'prepared', message: of.candidate, admission },
    })
    const applying = (of: PendingHandoff): Write => ({
      append: entries,
      handoff: { kind: 'resolve', outcome: outcomeOf(of) },
      events: [{ kind: 'message', message: of.candidate, source: admission }],
      caller: {
        kind: 'message',
        message: of.candidate,
        source: evidence('handoff-record'),
        admission,
      },
    })
    const other = { ...request, position: { ...request.position, slot: 'other' } }
    expect(await append(s, 'resolve-other', applying(other))).toMatchObject({
      failure: { kind: 'invalid', field: 'handoff' },
    })
    ok(await append(s, 'resolve', applying(request)))
    expect((await read(s)).handoff).toBeNull()
  })

  it('counts a rejected reply and resets the run on an admitted one, in the fold as in its own ledger', async () => {
    const s = await loopScene('loop-reply-count')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    type ReplySource = Extract<PendingHandoff['source'], { kind: 'model-reply' }>
    const step = 'loop-step-2' as StepId
    const judge = async (call: number, decision: 'admitted' | 'rejected') => {
      const model = `mcall_reply00000000000${call}` as ReplySource['call']
      const action = `loop-call-${call}` as ActionId
      const candidate = assistantMessage(`reply ${call}`)
      const request: PendingHandoff = {
        kind: 'execution',
        reference: {
          kind: 'execution',
          execution: s.execution,
          operation: operation(`reply-${call}`),
        },
        predecessor: (await read(s)).revision,
        position: { step, node: 'loop', slot: 'reply' },
        source: {
          kind: 'model-reply',
          step,
          action,
          call: model,
          result: {
            producer: { kind: 'model', call: model },
            version: 'v1',
            delivery: null,
            source: evidence(`reply-${call}`),
          },
        },
        candidate,
        originalAdvance: s.opened.authority,
        predecessorHandoff: null,
      }
      ok(await append(s, `prepare-${call}`, { append: [], handoff: { kind: 'prepare', request } }))
      const basis = evidence(`${decision}/${call}`)
      const outcome: HandoffOutcome = {
        request,
        origin: null,
        provider: { owner: 'test', name: 'admission', revision: '1', digest: 'd' },
        qualification: evidence('qualification'),
        record: evidence(`record/${call}`),
        decision:
          decision === 'admitted'
            ? { kind: 'prepared', message: candidate, admission: basis }
            : { kind: 'rejected', reason: 'malformed', evidence: basis },
      }
      const applied: Write =
        decision === 'admitted'
          ? {
              append: asking(call, { kind: 'tool', tool: 'Files', action }),
              events: [{ kind: 'message', message: candidate, source: basis }],
              caller: {
                kind: 'message',
                message: candidate,
                source: outcome.record,
                admission: basis,
              },
            }
          : { append: asking(call, { kind: 'tool', tool: 'Files', action }) }
      const replyAdmission = {
        step,
        action,
        call: model,
        resultVersion: 'v1',
        decision,
        source: basis,
      }
      ok(
        await append(s, `resolve-${call}`, {
          ...applied,
          handoff: { kind: 'resolve', outcome },
          replyAdmission,
        }),
      )
    }
    const counts = () => {
      const folded = s.view.controls.facts().view.executions.get(s.execution)?.admitted
      const written = [...s.view.controls.records().values()].find(item => item.id === s.execution)
        ?.admissionLedger.projection
      return [folded, written].map(at => ({ consecutive: at?.consecutive, total: at?.total }))
    }
    await judge(2, 'rejected')
    expect(counts()).toEqual([
      { consecutive: 1, total: 1 },
      { consecutive: 1, total: 1 },
    ])
    await judge(3, 'admitted')
    expect(counts()).toEqual([
      { consecutive: 0, total: 1 },
      { consecutive: 0, total: 1 },
    ])
  })

  it('refuses a compaction result processed without the failure of the compact call it ends', async () => {
    const s = await loopScene('loop-compaction-refusals')
    const { write } = await taking(s, 1)
    ok(await append(s, 'take', write))
    const task = {
      authority: 'test-compaction',
      task: 'compaction/t1',
      requestDigest: 'sha256:r',
    } as unknown as Extract<
      LoopJournalCommit<string>['caller'],
      { kind: 'processed' }
    >['result']['producer'] & {
      kind: never
    }
    const result = {
      producer: { kind: 'compaction', task },
      version: 'v1',
      delivery: null,
      source: evidence('compaction-result'),
    } as unknown as Extract<LoopJournalCommit<string>['caller'], { kind: 'processed' }>['result']
    const processed: LoopJournalCommit<string>['caller'] = {
      kind: 'processed',
      result,
      consumption: 'compaction/c1' as never,
      completion: evidence('completion'),
    }
    const entries = asking(2, { kind: 'tool', tool: 'Files', action: 'loop-call-2' as ActionId })
    expect(await append(s, 'processed', { append: entries, caller: processed })).toMatchObject({
      failure: { kind: 'invalid', field: 'caller' },
    })
    expect((await read(s)).entries.at(-1)?.kind).toBe('fed')
  })

  it('an effect the execution knows under another body conflicts', async () => {
    const s = await loopScene('loop-effect-conflict')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const tool = toolCall(s.access.tenant)
    const effect = {
      pending: tool.pending,
      action: tool.pending.action,
      authority: s.opened.authority,
    }
    const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
    ok(
      await append(s, 'issue', {
        append: [...asking(2, target), { kind: 'issued', call: 2, target }],
        effects: [effect],
      }),
    )
    const other = { ...effect, authority: { ...effect.authority, generation: '9' } }
    const again = { ...target, action: 'loop-call-3' as never }
    expect(
      await append(s, 'again', {
        append: [...asking(3, again), { kind: 'issued', call: 3, target: again }],
        effects: [other],
      }),
    ).toMatchObject({ failure: { kind: 'conflict' } })
  })

  it('refuses a card released for a submit that is no urgent input of the execution', async () => {
    const s = await loopScene('loop-stray-release')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const action = 'loop-call-2' as ActionId
    const round = 'round-1' as Extract<LoopRecordEntry, { kind: 'card-opened' }>['round']
    const card: LoopRecordEntry = {
      kind: 'card-opened',
      call: 2,
      action: null,
      point: 'before_action',
      passage: 'passage-1' as Extract<LoopRecordEntry, { kind: 'card-opened' }>['passage'],
      round,
      request: { ask: 'read it?' },
    }
    ok(
      await append(s, 'card', {
        append: [...asking(2, { kind: 'tool', tool: 'Files', action }), card],
      }),
    )
    const stray: LoopRecordEntry = {
      kind: 'card-closed',
      round,
      why: 'released',
      control: operation('take'),
    }
    expect(await append(s, 'released', { append: [stray] })).toMatchObject({
      failure: {
        kind: 'invalid',
        field: 'append',
        reason: expect.stringContaining('urgent input'),
      },
    })
    expect((await read(s)).entries.at(-1)).toEqual(card)
  })

  it('Session refuses a complete end while it holds an input the loop has not taken', async () => {
    const s = await loopScene('loop-end-untaken')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    await accept(s, 'input-2')
    const ends: LoopRecordEntry = {
      kind: 'finished',
      standing: NO_STANDING,
      outcome: { kind: 'complete' },
    }
    expect(await append(s, 'finish', { append: [finishing(2), ends] })).toMatchObject({
      failure: { kind: 'changed' },
    })
    expect((await read(s)).state.kind).not.toBe('ended')
  })

  it('records that Tool accepted an issued call: only the association moves, and it reads back', async () => {
    const s = await loopScene('loop-accepted')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const tool = toolCall(s.access.tenant)
    const { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending
    const intent = { ...rest, association: 'intent' as const }
    const issued = {
      pending: intent,
      action: tool.pending.action,
      authority: s.opened.authority,
    }
    const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
    ok(
      await append(s, 'issue', {
        append: [...asking(2, target), { kind: 'issued', call: 2, target }],
        effects: [issued],
      }),
    )
    expect(await append(s, 'nothing', { append: [] })).toMatchObject({
      failure: { kind: 'invalid', field: 'append' },
    })
    const accepted = { ...issued, pending: tool.pending }
    const moved = { ...accepted, pending: { ...tool.pending, consumption: 'elsewhere' as never } }
    expect(await append(s, 'moved', { append: [], effects: [moved] })).toMatchObject({
      failure: { kind: 'conflict' },
    })
    ok(await append(s, 'accepted', { append: [], effects: [accepted] }))
    expect((await read(s)).effects).toEqual([accepted])
  })

  it('takes an association back when Tool never took the call: the intent reads back, the writer allocates the unassociated event and the next association binds anew', async () => {
    const s = await loopScene('loop-unassociated')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const tool = toolCall(s.access.tenant)
    const { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending
    const intent = {
      pending: { ...rest, association: 'intent' as const },
      action: tool.pending.action,
      authority: s.opened.authority,
    }
    const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
    ok(
      await append(s, 'issue', {
        append: [...asking(2, target), { kind: 'issued', call: 2, target }],
        effects: [intent],
      }),
    )
    ok(await append(s, 'accepted', { append: [], effects: [{ ...intent, pending: tool.pending }] }))
    const allocated = {
      kind: 'unassociated' as const,
      consumption: rest.consumption,
      basis: evidence('x'),
    }
    expect(
      await append(s, 'carried', { append: [], effects: [intent], events: [allocated] }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'events' } })
    ok(await append(s, 'unbound', { append: [], effects: [intent] }))
    expect((await read(s)).effects).toEqual([intent])
    const page = ok(await s.view.journal.output.read({ ...at(s), after: null, limit: 50 }))
    const heard = page.kind === 'page' ? page.events.map(event => event.body) : []
    expect(heard.filter(body => body.kind === 'unassociated')).toEqual([
      { kind: 'unassociated', consumption: rest.consumption, basis: expect.anything() },
    ])
    const facts = s.view.controls.facts().log.flatMap(batch => batch.facts)
    expect(facts.filter(fact => fact.kind === 'target.unbound')).toEqual([
      expect.objectContaining({ reference: tool.pending.reference, consumption: rest.consumption }),
    ])
    const again = toolCall(s.access.tenant, 'again').pending.reference
    expect(again).not.toBe(tool.pending.reference)
    const rebound = { ...intent, pending: { ...tool.pending, reference: again } }
    ok(await append(s, 'accepted-again', { append: [], effects: [rebound] }))
    expect((await read(s)).effects).toEqual([rebound])
  })
})

describe('the Session reading of a tool call whose association is taken back', () => {
  // Tool derives its reference from the call, so the call it is asked again comes back under the one it had.
  const AGAIN = [
    ['another reference', 'again'],
    ['the reference it had', undefined],
  ] as const
  it.each(AGAIN)(
    'unbinds the call and binds it again under %s; read again, an earlier association changes nothing',
    async (_name, call) => {
      const s = await loopScene(`loop-rebound-${String(call)}`)
      ok(await append(s, 'take', (await taking(s, 1)).write))
      const tool = toolCall(s.access.tenant)
      const { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending
      const intent = {
        pending: { ...rest, association: 'intent' as const },
        action: tool.pending.action,
        authority: s.opened.authority,
      }
      const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
      ok(
        await append(s, 'issue', {
          append: [...asking(2, target), { kind: 'issued', call: 2, target }],
          effects: [intent],
        }),
      )
      const waiting = (pending: PendingCall) => [
        { kind: 'waiting' as const, waits: [{ kind: 'producer' as const, pending }] },
      ]
      const associate = async (name: string, pending: PendingCall) =>
        ok(
          await append(s, name, {
            append: [],
            effects: [{ ...intent, pending }],
            events: waiting(pending),
          }),
        )
      await associate('accepted', tool.pending)
      ok(await append(s, 'unbound', { append: [], effects: [intent] }))
      const again = {
        ...tool.pending,
        reference: toolCall(s.access.tenant, call).pending.reference,
      }
      await associate('accepted-again', again)
      const interpret = (sequence: string, time = 'first') =>
        s.backend.controls.interpret({
          ...at(s),
          sequence,
          operation: operationId(`read-${sequence}-${time}`),
        })
      for (const sequence of ['1', '2', '3']) ok(await interpret(sequence))
      const unbound = ok(await s.backend.transactions.readWork(s.access))
      expect(unbound.consumptions.map(item => String(item.id))).not.toContain(rest.consumption)
      expect(unbound.callRegistrations).toMatchObject([{ registration: { kind: 'tool-intent' } }])
      ok(await interpret('4'))
      const rebound = ok(await s.backend.transactions.readWork(s.access))
      const producer = rebound.consumptions.find(item => String(item.id) === rest.consumption)
        ?.binding.producer
      expect(producer).toEqual({ kind: 'tool', call: again.reference })
      const root = s.view.controls.root()
      for (const sequence of ['2', '4']) ok(await interpret(sequence, 'again'))
      expect(s.view.controls.root()).toBe(root)
    },
  )

  it.each(AGAIN)(
    'bound again under %s, projects from its facts what the writer holds: the effect, the events, the binding and the origin',
    async (_name, call) => {
      const s = await loopScene(`loop-rebound-projected-${String(call)}`)
      ok(await append(s, 'take', (await taking(s, 1)).write))
      const tool = toolCall(s.access.tenant)
      const { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending
      const intent = {
        pending: { ...rest, association: 'intent' as const },
        action: tool.pending.action,
        authority: s.opened.authority,
      }
      const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
      ok(
        await append(s, 'issue', {
          append: [...asking(2, target), { kind: 'issued', call: 2, target }],
          effects: [intent],
        }),
      )
      const waits = (pending: PendingCall) => [
        { kind: 'waiting' as const, waits: [{ kind: 'producer' as const, pending }] },
      ]
      const accepted = (pending: PendingCall) => ({ ...intent, pending })
      ok(
        await append(s, 'a', {
          append: [],
          effects: [accepted(tool.pending)],
          events: waits(tool.pending),
        }),
      )
      ok(await append(s, 'unbound', { append: [], effects: [intent] }))
      const again = {
        ...tool.pending,
        reference: toolCall(s.access.tenant, call).pending.reference,
      }
      ok(await append(s, 'b', { append: [], effects: [accepted(again)], events: waits(again) }))
      const { view, closed, blobs, namespace } = s.view.controls.facts()
      const open = view.executions.get(s.execution)
      const written = [...s.view.controls.records().values()].find(item => item.id === s.execution)
      if (open === undefined || written === undefined) throw new Error('no record of the execution')
      const context = {
        tenant: s.access.tenant,
        blobs,
        mint: { owner: JOURNAL_OWNER, session: namespace },
        eventSchema: {
          owner: JOURNAL_OWNER,
          name: 'agent-event',
          revision: '1',
          digest: 'memory:agent-event',
        },
        admissionRule: { owner: JOURNAL_OWNER, name: 'rule', revision: '1', digest: 'memory:rule' },
      }
      const folded = fullViewOf(open, closed)
      const projected = projectExecution(folded, context)
      expect(projected.effects).toEqual(written.effects)
      expect(projected.events?.map(event => event.body)).toEqual(
        written.events.map(event => event.body),
      )
      const execution = projected as Parameters<typeof projectFragments>[0]
      const texts = (map: ReadonlyMap<string, unknown>) => canonical([...map.entries()].sort())
      const origins = projectFragments(execution, folded, context).callOrigins
      expect(texts(origins)).toBe(texts(s.view.controls.fragments().callOrigins))
      const receiving = projectReceiving([{ view: folded, execution }], context)
      const writer = s.view.controls.receiving()
      expect(texts(receiving.pendingBindings)).toBe(texts(writer.pendingBindings))
      expect(texts(receiving.toolTargets)).toBe(texts(writer.toolTargets))
    },
  )
})

describe('a main model call of a loop execution that the Model did not take or lost', () => {
  // Call 2 of the scene as the engine sends it, at an attempt: its own action, reference and adopted request.
  const attemptOf = (s: Scene, attempt: number) => {
    const text = attempt === 0 ? 'loop-call-2' : `loop-call-2-a${attempt}`
    const action = ok(decodeActionId(text))
    const reference = `model:${s.execution}:2:${attempt}` as ModelInvocationRef
    const pending: PendingCall = {
      kind: 'model',
      purpose: 'main',
      action,
      consumption: ok(decodeConsumptionId(`${s.execution}/consumption/main-2-${attempt}`)),
      position: { owner: 'agent', work: s.execution, position: action, purpose: 'main' },
      fixed: evidence(`fixed-${attempt}`),
      reference,
    }
    const schema = { owner: 'request-context', name: 'record', revision: '1', digest: 'rc:1' }
    return {
      action,
      reference,
      target: { kind: 'model' as const, action },
      effect: { action, pending, authority: s.opened.authority },
      adopted: {
        request: {
          reference,
          fixed: pending.fixed,
          schema,
          record: { kind: 'string' as const, value: `record-${attempt}` },
        },
        coverage: null,
      },
    }
  }
  const passed: LoopRecordEntry[] = [
    { kind: 'agent-pass', call: 2, point: 'before_model_call', action: null, chain: [] },
    {
      kind: 'agent-passed',
      call: 2,
      point: 'before_model_call',
      action: null,
      outcome: 'go',
      effect: null,
    },
  ]

  async function sent(s: Scene) {
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const interpret = { ...at(s), sequence: '1', operation: operationId('interpret-take') }
    ok(await s.backend.controls.interpret(interpret))
    const first = attemptOf(s, 0)
    const asked: LoopRecordEntry = { kind: 'asked', call: 2, target: first.target, request: null }
    ok(await append(s, 'ask', { append: [asked, ...passed] }))
    const issued: LoopRecordEntry = { kind: 'issued', call: 2, target: first.target }
    ok(
      await append(s, 'issue', {
        append: [issued],
        effects: [first.effect],
        adopted: first.adopted,
      }),
    )
    return first
  }
  const executionOf = (s: Scene) => s.view.controls.facts().view.executions.get(s.execution)

  it('hears the void, drops its effect, and keeps the request each attempt adopted', async () => {
    const s = await loopScene('loop-voided-again')
    const first = await sent(s)
    const second = attemptOf(s, 1)
    const voided: LoopRecordEntry = {
      kind: 'voided',
      call: 2,
      action: first.action,
      cause: 'not-accepted',
      again: second.action,
      basis: evidence('not-accepted'),
    }
    ok(await append(s, 'void', { append: [voided] }))
    expect((await read(s)).effects).toEqual([])
    // The writer allocates the void's event, as it does the end's: Session reads the call out of its open work by it.
    const page = ok(await s.view.journal.output.read({ ...at(s), after: null, limit: 50 }))
    const heard = page.kind === 'page' ? page.events.map(event => event.body) : []
    expect(heard.filter(body => body.kind === 'voided')).toEqual([
      expect.objectContaining({
        consumption: first.effect.pending.consumption,
        cause: 'not-accepted',
      }),
    ])
    const issued: LoopRecordEntry = { kind: 'issued', call: 2, target: second.target }
    ok(
      await append(s, 'issue-1', {
        append: [issued],
        effects: [second.effect],
        adopted: second.adopted,
      }),
    )
    const execution = executionOf(s)
    expect(execution?.voided).toEqual([
      expect.objectContaining({
        intent: 'model',
        attempt: 0,
        action: first.action,
        reference: first.reference,
        cause: 'not-accepted',
      }),
    ])
    // The request the void ended is released; the one the next attempt adopted is the current one.
    expect(execution?.requests.map(item => [item.attempt, item.reference])).toEqual([
      [1, second.reference],
    ])
    expect(execution?.adopted?.reference).toBe(second.reference)
    expect((await read(s)).effects).toEqual([second.effect])
  })

  it('hears a lost call voided with its answer, and owes it no more', async () => {
    const s = await loopScene('loop-voided-lost')
    const first = await sent(s)
    const voided: LoopRecordEntry = {
      kind: 'voided',
      call: 2,
      action: first.action,
      cause: 'lost',
      again: null,
      basis: evidence('lost'),
    }
    const fed: LoopRecordEntry = { kind: 'fed', call: 2, answer: { kind: 'inline', value: null } }
    ok(await append(s, 'lost', { append: [voided, fed] }))
    expect(executionOf(s)?.voided).toEqual([
      expect.objectContaining({
        intent: 'model',
        attempt: 0,
        reference: first.reference,
        cause: 'lost',
      }),
    ])
    const ends: LoopRecordEntry = {
      kind: 'finished',
      standing: NO_STANDING,
      outcome: { kind: 'complete' },
    }
    ok(await append(s, 'finish', { append: [finishing(3), ends] }))
  })
})

describe('a tool call of a loop execution that Tool refused for good', () => {
  it('hears the void written with the refusal and drops its effect', async () => {
    const s = await loopScene('loop-tool-voided')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const interpret = { ...at(s), sequence: '1', operation: operationId('interpret-take') }
    ok(await s.backend.controls.interpret(interpret))
    const tool = toolCall(s.access.tenant)
    const { action } = tool.pending
    const effect = { pending: tool.pending, action, authority: s.opened.authority }
    const target = { kind: 'tool' as const, tool: 'tool', action }
    ok(await append(s, 'ask', { append: asking(2, target) }))
    const issued: LoopRecordEntry = { kind: 'issued', call: 2, target }
    ok(await append(s, 'issue', { append: [issued], effects: [effect] }))
    const voided: LoopRecordEntry = {
      kind: 'voided',
      call: 2,
      action,
      cause: 'not-accepted',
      again: null,
      basis: evidence('refused'),
    }
    const fed: LoopRecordEntry = { kind: 'fed', call: 2, answer: { kind: 'inline', value: null } }
    ok(await append(s, 'refused', { append: [voided, fed] }))
    const execution = s.view.controls.facts().view.executions.get(s.execution)
    expect(execution?.voided).toEqual([
      expect.objectContaining({ intent: 'tool', action, cause: 'not-accepted' }),
    ])
    expect((await read(s)).effects).toEqual([])
  })
})
