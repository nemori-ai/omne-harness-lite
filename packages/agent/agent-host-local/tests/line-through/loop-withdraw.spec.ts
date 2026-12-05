// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentExecutionId,
  AgentJournal,
  AgentLoopJournal,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { agentJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { evidenceOf, replyText, type W2World } from './w2-world.ts'
import { TENANT } from './world.ts'
import {
  appendedTo,
  cancelRun,
  loopJournal,
  nextAfter,
  openLoop,
  recordOf,
  settleLostCall,
  type AssociatedToolCall,
  recordUntilSettled,
  silent,
  toolTakesControls,
  twoCallsOut,
} from './loop-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const dispatcher = straightLoop(['take', ['tool', 'read_file', { path: 'CHILD.md' }]], {
  finish: 'never reached',
})

async function heldInBackground(closing?: 'withdraw', seen?: (intent: unknown) => void) {
  const child = Promise.withResolvers<void>()
  const w = await openLoop(worlds, dispatcher, {
    model: silent,
    tool: () => ({
      content: [replyText('child', 'the child is done')],
      background: true,
      hold: child.promise,
    }),
  })
  const told: { reference: string; intent: string }[] = []
  const landed = appendedTo(w)
  toolTakesControls(w, told, intent => seen?.({ intent, caused: landed.some(isCause) }))
  await w.createSession('loop-withdraw', closing === undefined ? {} : { closing })
  await w.accept('in-1', 'dispatch and wait')
  await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
  const execution = await w.execution()
  await cancelRun(w, 'cancel-1')
  return { w, child, told, landed, execution }
}

const isCause = (entry: LoopRecordEntry) => entry.kind === 'stopping' && entry.call === 2

const after = (entries: readonly LoopRecordEntry[], kind: LoopRecordEntry['kind']) =>
  entries.slice(entries.findIndex(entry => entry.kind === kind))

describe('a loop execution whose closing disposition is withdraw, cancelled with a call out in the background', () => {
  it('records why it stops the call, then withdraws it wherever it runs, and ends only once its outcome is in (AG-54, AG-37)', async () => {
    const seen: unknown[] = []
    const { w, child, landed, execution } = await heldInBackground('withdraw', item =>
      seen.push(item),
    )
    await w.until(() => seen.length > 0, 15_000)
    // The cause is on the record when the withdrawal reaches Tool, and the withdrawal reaches the background.
    expect(seen).toEqual([{ intent: { kind: 'withdraw', reach: 'all' }, caused: true }])
    const held = await recordUntilSettled(w, execution, 1500)
    expect(held.settled).toBe(false)
    expect(held.entries.some(entry => entry.kind === 'finished')).toBe(false)
    expect(after(held.entries, 'cancelled')).toMatchObject([
      { kind: 'cancelled' },
      { kind: 'stopping', call: 2 },
    ])

    child.resolve()
    // The Run is cancelled once the cancel stands; the execution ends after, once the call is in.
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 15_000)
    expect(after(landed, 'cancelled')).toMatchObject([
      { kind: 'cancelled' },
      { kind: 'stopping', call: 2 },
      { kind: 'custody', call: 2, why: 'cancel' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
  })

  it('a session that says nothing hands the call to custody at once, as before: no cause, no withdrawal (C303)', async () => {
    const seen: unknown[] = []
    const { w, execution } = await heldInBackground(undefined, item => seen.push(item))
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const settled = await recordUntilSettled(w, execution, 1500)
    expect(after(settled.entries, 'cancelled')).toMatchObject([
      { kind: 'cancelled' },
      { kind: 'custody', call: 2, why: 'cancel' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
    expect(settled.entries.some(isCause)).toBe(false)
    // Custody tells the call it is no longer held, as before: a withdrawal that does not reach the background.
    expect(seen).toEqual([
      { intent: { kind: 'withdraw', reach: 'foreground-and-unadmitted' }, caused: false },
    ])
  })

  it('with two calls out: each withdrawal reaches Tool after its cause, no call starts after the cancel, and it ends once both are in (CauseBeforeStop, NoLaunchAfterInterrupt, NoOrphanAfterEnd)', async () => {
    const pair = twoCallsOut()
    const w = await openLoop(worlds, pair.loop, { model: silent, tool: pair.tool })
    const landed = appendedTo(w)
    const seen: { intent: unknown; caused: boolean }[] = []
    toolTakesControls(w, [], intent => {
      const calls = landed.flatMap(entry => (entry.kind === 'stopping' ? [entry.call] : []))
      seen.push({ intent, caused: calls.length > seen.length })
      if (seen.length === 2) pair.open()
    })
    await w.createSession('loop-withdraw-two', { closing: 'withdraw' })
    await w.accept('in-1', 'read both')
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    await cancelRun(w, 'cancel-1')
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 15_000)
    expect(seen).toEqual([
      { intent: { kind: 'withdraw', reach: 'all' }, caused: true },
      { intent: { kind: 'withdraw', reach: 'all' }, caused: true },
    ])
    const closing = after(landed, 'cancelled')
    expect(closing.some(entry => entry.kind === 'asked' || entry.kind === 'issued')).toBe(false)
    expect(closing.map(entry => [entry.kind, 'call' in entry ? entry.call : null])).toEqual([
      ['cancelled', null],
      ['stopping', 2],
      ['stopping', 3],
      ['custody', 2],
      ['custody', 3],
      ['finished', null],
    ])
    expect(await Promise.all(w.toolPushes)).toHaveLength(2)
  })
})

type Stop = 'cancelled' | 'stopping' | 'withdrawal'

// The entries one execution lands, in order: a Run the conversation starts after it lands its own elsewhere.
function landedFor(w: W2World, execution: () => AgentExecutionId | null): LoopRecordEntry[] {
  const landed: LoopRecordEntry[] = []
  const loops = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = loops.appendLoop.bind(loops)
  loops.appendLoop = async input => {
    const answer = await append(input)
    const mine = execution()
    if ('ok' in answer && (mine === null || input.execution === mine)) landed.push(...input.append)
    return answer
  }
  return landed
}
const never = () => new Promise<never>(() => {})

// From the named step on the process writes nothing more: its record and its controls stay as they were.
function frozenAfter(w: W2World, stop: Stop): () => boolean {
  let frozen = false
  const loops = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = loops.appendLoop.bind(loops)
  loops.appendLoop = async input => {
    if (frozen) return never()
    const answer = await append(input)
    if ('ok' in answer && input.append.some(entry => entry.kind === stop)) frozen = true
    return answer
  }
  const journal = w.ctx.get(agentJournalKey) as { control: AgentJournal<unknown>['control'] }
  const control = journal.control.bind(journal)
  journal.control = async input => {
    if (frozen) return never()
    const answer = await control(input)
    const reaches = input.command.kind === 'withdraw-tool' && input.command.reach === 'all'
    if ('ok' in answer && stop === 'withdrawal' && reaches) frozen = true
    return answer
  }
  return () => frozen
}

describe('AG-55: a withdrawing cancel loses its live drive part way', () => {
  for (const stop of ['cancelled', 'stopping', 'withdrawal'] as const)
    it(`after the ${stop} the next process goes on from the record: one cause, the call withdrawn, the execution ends cancelled without a new attempt`, async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-withdraw-')))
      roots.push(root)
      const child = Promise.withResolvers<void>()
      const held = () => ({
        content: [replyText('child', 'the child is done')],
        background: true as const,
        hold: child.promise,
      })
      const first = await openLoop(worlds, dispatcher, { model: silent, tool: held, root })
      toolTakesControls(first, [])
      let ours: AgentExecutionId | null = null
      const before = landedFor(first, () => ours)
      const frozen = frozenAfter(first, stop)
      await first.createSession('loop-withdraw-lost', { closing: 'withdraw' })
      await first.accept('in-1', 'dispatch and wait')
      await first.until(() => first.tools.invoke.calls.length === 1, 15_000)
      await cancelRun(first, 'cancel-1')
      await first.until(frozen, 15_000)
      ours = await first.execution()
      // Tool outlives the process: the call it holds ends and its result is saved before the process goes.
      child.resolve()
      await Promise.all(first.toolPushes)

      let after: LoopRecordEntry[] = []
      const { next, execution, attached } = await nextAfter(worlds, first, async gone => {
        const opened = await openLoop(worlds, dispatcher, {
          model: silent,
          tool: held,
          root,
          lostContact: instance => (instance === gone ? evidenceOf('w2/process-gone') : null),
          deployedTenants: [TENANT],
        })
        after = landedFor(opened, () => ours)
        return opened
      })
      const seen: unknown[] = []
      toolTakesControls(next, [], intent => seen.push(intent))
      const { settled } = await recordUntilSettled(next, execution, 15_000)
      expect(settled).toBe(true)
      const landed = [...before, ...after]
      expect(landed.filter(entry => entry.kind === 'stopping')).toEqual([
        { kind: 'stopping', call: 2, action: expect.any(String) },
      ])
      expect(after.at(-1)).toEqual({ kind: 'finished', outcome: { kind: 'cancelled' } })
      expect(attached.count).toBe(0)
      if (stop !== 'withdrawal') expect(seen).toContainEqual({ kind: 'withdraw', reach: 'all' })
    }, 60_000)

  for (const unsure of [0, 1])
    it(`after the withdrawal, the next process asks Tool about the call that went to the background, again while Tool cannot say (${unsure} times): Tool takes it back and settles it, and its result ends the execution cancelled`, async () => {
      const pushes: Promise<Awaited<ReturnType<typeof settleLostCall>>>[] = []
      let asked = 0
      const { settled, after, seen, attached } = await backgroundedThenLost(
        'withdrawal',
        (opened, pending) =>
          opened.tools.queries.contact.always(async () => {
            asked += 1
            if (asked <= unsure) return { ok: { kind: 'unknown' as const } }
            pushes.push(settleLostCall(opened, pending, 'withdrawn'))
            return { ok: { kind: 'settled' as const } }
          }),
      )
      expect(settled).toBe(true)
      expect(asked).toBeGreaterThan(unsure)
      expect(await Promise.all(pushes)).toContainEqual(
        expect.objectContaining({ ok: expect.anything() }),
      )
      expect(seen).toEqual([])
      expect(after.filter(entry => entry.kind === 'fed')).toEqual([])
      expect(after).toContainEqual({
        kind: 'custody',
        call: 2,
        action: null,
        why: 'cancel',
      })
      expect(after.at(-1)).toEqual({ kind: 'finished', outcome: { kind: 'cancelled' } })
      expect(attached.count).toBe(0)
    }, 60_000)

  it('when the Tool that takes over says it never took the call, that answer is its outcome: the execution ends cancelled without handing it over again', async () => {
    const { settled, before, after, next, seen, attached } = await backgroundedThenLost(
      'stopping',
      opened => opened.tools.queries.contact.always(async () => ({ ok: { kind: 'not-accepted' } })),
    )
    expect(settled).toBe(true)
    expect([...before, ...after].filter(entry => entry.kind === 'stopping')).toHaveLength(1)
    expect(seen).toContainEqual({ kind: 'withdraw', reach: 'all' })
    expect(after).toContainEqual({
      kind: 'fed',
      call: 2,
      answer: { kind: 'inline', value: expect.objectContaining({ ok: false }) },
    })
    expect(after.at(-1)).toEqual({ kind: 'finished', outcome: { kind: 'cancelled' } })
    expect(next.tools.invoke.calls).toHaveLength(0)
    expect(attached.count).toBe(0)
  }, 60_000)
})

// The call goes to the background as the cancel lands; the process is lost after `stop`, before it took the placeholder in.
async function backgroundedThenLost(
  stop: Stop,
  tool: (opened: W2World, pending: AssociatedToolCall) => void,
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-withdraw-')))
  roots.push(root)
  const held = () => ({
    content: [replyText('child', 'never')],
    background: true as const,
    hold: never(),
  })
  const first = await openLoop(worlds, dispatcher, { model: silent, tool: held, root })
  toolTakesControls(first, [])
  const placed = heldPlaceholders(first)
  let ours: AgentExecutionId | null = null
  const before = landedFor(first, () => ours)
  const frozen = frozenAfter(first, stop)
  await first.createSession('loop-withdraw-backgrounded', { closing: 'withdraw' })
  await first.accept('in-1', 'dispatch and wait')
  await first.until(() => first.tools.invoke.calls.length === 1, 15_000)
  await cancelRun(first, 'cancel-1')
  await first.until(frozen, 15_000)
  const execution = await first.execution()
  ours = execution
  await placed()
  if (stop === 'withdrawal')
    await first.until(async () => withdrawn(await recordOf(first, execution)), 15_000)
  const pending = (await recordOf(first, execution)).effects[0]?.pending
  if (pending?.kind !== 'tool' || pending.association !== 'associated')
    throw new Error('Tool did not take the call before the process went')

  let after: LoopRecordEntry[] = []
  const seen: unknown[] = []
  const { next, attached } = await nextAfter(worlds, first, async gone => {
    const opened = await openLoop(worlds, dispatcher, {
      model: silent,
      tool: held,
      root,
      lostContact: instance => (instance === gone ? evidenceOf('w2/process-gone') : null),
      deployedTenants: [TENANT],
    })
    after = landedFor(opened, () => ours)
    tool(opened, pending)
    toolTakesControls(opened, [], intent => seen.push(intent))
    return opened
  })
  const { settled } = await recordUntilSettled(next, execution, 15_000)
  return { settled, before, after, next, seen, attached }
}

// Placeholders wait until released; the release resolves once the first one is saved.
function heldPlaceholders(w: W2World): () => Promise<void> {
  const gate = Promise.withResolvers<void>()
  const saved = Promise.withResolvers<void>()
  const receiver = w.toolReceiver as { push: W2World['toolReceiver']['push'] }
  const push = receiver.push.bind(receiver)
  receiver.push = async input => {
    if (input.delivery.kind !== 'placeholder') return push(input)
    await gate.promise
    const answer = await push(input)
    if ('ok' in answer) saved.resolve()
    return answer
  }
  return () => {
    gate.resolve()
    return saved.promise
  }
}

const withdrawn = ({ controls }: Awaited<ReturnType<typeof recordOf>>) =>
  controls.some(
    control =>
      control.command.kind === 'withdraw-tool' &&
      control.stages['producer-confirmed']?.state === 'reached',
  )
