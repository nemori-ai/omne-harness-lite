// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopRecordEntry } from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { replyText, type W2World } from './w2-world.ts'
import {
  appendedTo,
  cancelRun,
  openLoop,
  recordUntilSettled,
  silent,
  toolTakesControls,
  twoCallsOut,
} from './loop-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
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
