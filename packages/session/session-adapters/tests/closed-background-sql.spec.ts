import { expect, it } from 'vitest'
import type { PendingCall, ReceivedEntry } from '@omne-harness/agent-contract'
import { resolveToolInvocationRef, type ToolInvocationRef } from '@omne-harness/tool-contract'
import { decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import { evidence } from '@omne-harness/session-contract/testing'
import { resultKey } from '../src/journal/index.ts'
import { ok, operation } from './fixtures/common-journal.ts'
import { endOpened, refusedByModel } from './fixtures/finish.ts'
import {
  append,
  askedOf,
  callOf,
  issue,
  nextCall,
  read,
  type LoopScene,
  type LoopWrite,
} from './fixtures/loop-writes.ts'
import { handed, sqlScene } from './fixtures/sql-scene.ts'
import { keptToolCall, toolCall } from './fixtures/tool-call.ts'

const MATERIAL = {
  kind: 'facts' as const,
  schema: { owner: 'suite', name: 'payload', revision: '1', digest: 'fixture' },
  value: { kind: 'string' as const, value: 'delivered' },
}

async function background(s: LoopScene, pending: PendingCall, reference: ToolInvocationRef) {
  const call = await callOf(s, pending.action)
  const processed = {
    kind: 'producer' as const,
    result: {
      producer: {
        kind: 'tool' as const,
        call: ok(resolveToolInvocationRef(reference, s.access.tenant)).call,
      },
      version: 'placeholder',
      delivery: 'tdel_0',
      source: evidence('placeholder'),
    },
    consumption: pending.consumption,
  }
  ok(
    await append(s, 'placeholder-processed', {
      append: [
        { kind: 'custody', call, action: null, why: 'background' },
        { kind: 'fed', call, answer: { kind: 'inline', value: 'backgrounded' } },
      ],
      events: [processed],
    }),
  )
}

it('the outcome of a backgrounded call is kept as a result of its own, after the placeholder closed', async () => {
  const s = await sqlScene('closed-background')
  try {
    ok(await s.view.loopJournal.openLoop(s.openInput))
    const commit = async (name: string) =>
      ok(await append(s, name, { append: [askedOf(nextCall(await read(s)), name)] }))
    const tool = toolCall(s.access.tenant, 'background')
    const { pending } = tool
    if (tool.entry.delivery.producer !== 'tool') throw new Error('fixture: a Tool entry')
    const { reference } = tool.entry.delivery.key
    const placeholder: ReceivedEntry = {
      ...tool.entry,
      delivery: { producer: 'tool', key: { kind: 'placeholder', producer: 'tool', reference } },
    }
    const outcome: ReceivedEntry = {
      ...tool.entry,
      delivery: {
        producer: 'tool',
        key: {
          kind: 'result',
          producer: 'tool',
          reference,
          result: ok(decodeToolResultVersion('tres_1')),
        },
        account: null,
      },
    }
    const waits = [{ kind: 'producer' as const, pending }]
    await issue(s, 'wait', [pending], { events: [{ kind: 'waiting', waits }] })
    const receive = async (name: string, entry: ReceivedEntry, view = s.view) => {
      const { material: _material, ...draft } = entry
      const answer = ok(
        await view.received!.commit({
          ...s.access,
          execution: s.execution,
          operation: operation(name),
          entry: draft,
          material: MATERIAL,
        }),
      )
      if (answer.kind !== 'committed') throw new Error(`received ${answer.kind}`)
      return answer.value
    }
    const placed = await receive('placeholder', placeholder)
    // The record hands the call over with its placeholder processed, and moves on.
    await background(s, pending, reference)
    for (const step of [1, 2, 3]) await commit(`later-${String(step)}`)
    const open = (family: string, item: string) =>
      s.controls
        ?.select(`SELECT open FROM er_item WHERE family = '${family}' AND item = '${item}'`)
        .rows.map(row => Number(row[0]))
    // The step is done with the call: the placeholder it took and the route of the call are closed.
    const taken = resultKey(pending.consumption, 'placeholder')
    expect(open('result', taken)).toEqual([0])
    expect(open('binding', reference)).toEqual([0])

    // The outcome comes to the same place, to a provider that has only the store. It is another
    // result of the consumption: kept, closed from the start, and the placeholder is as it was.
    const before = s.controls?.select(`SELECT pub FROM er_item WHERE item = '${taken}'`).rows
    const final = await receive('outcome', outcome, s.fresh())
    expect(open('result', resultKey(pending.consumption, 'tres_1'))).toEqual([0])
    expect(s.controls?.select(`SELECT pub FROM er_item WHERE item = '${taken}'`).rows).toEqual(
      before,
    )
    const receivedOf = async (view = s.view) =>
      ok(
        await view.entries.receivedOf({
          ...s.access,
          execution: s.execution,
          consumption: pending.consumption,
        }),
      )
    expect(await receivedOf()).toEqual([placed.entry, final.entry])
    expect(await receivedOf(s.fresh())).toEqual([placed.entry, final.entry])
    // Each delivery is recognized again by its own key, and a late account is one more result.
    expect(await receive('outcome-again', outcome, s.fresh())).toEqual(final)
    expect(await receive('placeholder-again', placeholder, s.fresh())).toEqual(placed)
    const account = await receive('account', tool.entry, s.fresh())
    expect(await receivedOf(s.fresh())).toEqual([placed.entry, final.entry, account.entry])
  } finally {
    await s.close()
  }
})

// A call that went to the background: its placeholder is received and processed, and the call has
// left the checkpoint. What the tests need to go on from there.
async function backgrounded(name: string) {
  const s = await sqlScene(name)
  const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  const load = () => read(s)
  const commit = async (step: string, write: Partial<LoopWrite> = {}) =>
    ok(await append(s, step, { append: [askedOf(nextCall(await read(s)), step)], ...write }))
  const tool = toolCall(s.access.tenant, 'background')
  const { pending } = tool
  if (tool.entry.delivery.producer !== 'tool') throw new Error('fixture: a Tool entry')
  const { reference } = tool.entry.delivery.key
  const entryOf = (key: object): ReceivedEntry =>
    ({ ...tool.entry, delivery: { producer: 'tool', key } }) as ReceivedEntry
  const versioned = (version: string) =>
    entryOf({
      kind: 'result',
      producer: 'tool',
      reference,
      result: ok(decodeToolResultVersion(version)),
      account: null,
    })
  const waits = [{ kind: 'producer' as const, pending }]
  await issue(s, 'wait', [pending], { events: [{ kind: 'waiting', waits }] })
  const receive = async (step: string, entry: ReceivedEntry, view = s.view) => {
    const { material: _material, ...draft } = entry
    const committed = ok(
      await view.received!.commit({
        ...s.access,
        execution: s.execution,
        operation: operation(step),
        entry: draft,
        material: MATERIAL,
      }),
    )
    if (committed.kind !== 'committed') throw new Error(`received ${committed.kind}`)
    return committed.value
  }
  const placed = await receive(
    'placeholder',
    entryOf({ kind: 'placeholder', producer: 'tool', reference }),
  )
  await background(s, pending, reference)
  const receivedOf = async (view = s.view) =>
    ok(
      await view.entries.receivedOf({
        ...s.access,
        execution: s.execution,
        consumption: pending.consumption,
      }),
    )
  return { s, load, commit, receive, versioned, placed, receivedOf }
}

it('results that come after the execution ended each take the next place, whichever replica keeps them', async () => {
  const b = await backgrounded('closed-background-ended')
  const { s } = b
  try {
    await endOpened(s, s.view, refusedByModel())
    expect((await b.load()).state.kind).toBe('ended')
    // The call ends after its execution did, and reports twice. Each report reaches a replica
    // that has only the store: the second must not take the place of the first.
    const first = await b.receive('outcome', b.versioned('tres_1'), s.fresh())
    const second = await b.receive('late-version', b.versioned('tres_2'), s.fresh())
    expect(await b.receivedOf(s.fresh())).toEqual([b.placed.entry, first.entry, second.entry])
  } finally {
    await s.close()
  }
})

const WIDE = 40

it('the outcome of a backgrounded call is read with its placeholder after a step that waits on many calls', async () => {
  const b = await backgrounded('closed-background-wide')
  const { s } = b
  try {
    for (const step of [1, 2, 3]) await b.commit(`later-${String(step)}`)
    const closed = s.controls
      ?.select(`SELECT open FROM er_item WHERE family = 'result' AND execution = '${s.execution}'`)
      .rows.map(row => Number(row[0]))
    expect(new Set(closed)).toEqual(new Set([0]))
    // The Run goes on to a step that waits on many calls at once: what the record holds is still
    // known, whatever its size.
    const tools = []
    for (let at = 0; at < WIDE; at += 1)
      tools.push(
        await keptToolCall(
          { view: s.view, access: s.access, execution: s.execution },
          `wide-${String(at)}`,
        ),
      )
    const waits = tools.map(tool => ({ kind: 'producer' as const, pending: tool.pending }))
    const pendings = tools.map(tool => tool.pending)
    await issue(s, 'wide-wait', pendings, { events: [{ kind: 'waiting', waits }] })
    // The store keeps one open intent for each call the record still waits on.
    const openIntents = () =>
      Number(
        s.controls?.select(
          `SELECT count(*) FROM er_item WHERE family = 'intent' AND open = 1 AND execution = '${s.execution}'`,
        ).rows[0]?.[0],
      )
    expect(openIntents()).toBe(WIDE)

    const final = await b.receive('outcome', b.versioned('tres_1'), s.fresh())
    expect(await b.receivedOf(s.fresh())).toEqual([b.placed.entry, final.entry])
    expect(await b.receivedOf()).toEqual([b.placed.entry, final.entry])

    // The record answers every call: what it held closes with that append, on whichever replica.
    const answered = await Promise.all(
      pendings.map(async pending => ({
        kind: 'fed' as const,
        call: await callOf(s, pending.action),
        answer: { kind: 'inline' as const, value: null },
      })),
    )
    ok(await append(s, 'wide-done', { append: answered }))
    expect(openIntents()).toBe(0)
    const cold = ok(await s.fresh().loopJournal.loadLoop({ ...s.access, execution: s.execution }))
    expect(cold).toEqual(await b.load())
  } finally {
    await s.close()
  }
})
