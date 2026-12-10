// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopJournalCommit } from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import {
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolInvocationRef,
} from '@omne-harness/tool-contract'
import { TENANT, ok } from './world.ts'
import { cancelRun, loopJournal, openLoop, recordUntilSettled, silent } from './loop-world.ts'
import { replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
  finish: 'read',
})

const lost = ok(
  encodeToolInvocationRef({
    tenant: TENANT,
    call: ok(decodeToolCallId('tcall_w2_lost')),
    admission: ok(decodeToolOperationId('top_w2_lost')),
  }),
)

/** Every commit that landed on the record from now on. */
function committedTo(w: W2World): LoopJournalCommit<unknown>[] {
  const landed: LoopJournalCommit<unknown>[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  journal.appendLoop = async input => {
    const answer = await append(input)
    if ('ok' in answer) landed.push(input)
    return answer
  }
  return landed
}

describe('a tool call Tool never took though the record holds its reference', () => {
  it('goes to Tool again as it was and keeps the new reference: its result comes in and the round ends', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
    })
    w.tools.invoke.once(async () => ({ kind: 'commit-unknown', reference: lost }))
    w.tools.queries.contact.always(async ({ reference }) => ({
      ok: { kind: reference === lost ? 'not-accepted' : 'holding' },
    }))
    await w.createSession('reassociated')
    await w.runRound(1, 'read it', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    const [first, again] = w.tools.invoke.calls
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(again).toEqual(first)
  })

  it('takes a definite refusal of the call it hands over again as the refusal of the call: the loop hears it and ends', async () => {
    const w = await openLoop(worlds, reader, { model: silent, tool: () => ({ content: [] }) })
    w.tools.invoke.once(async () => ({ kind: 'commit-unknown', reference: lost }))
    w.tools.invoke.once(async () => ({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'arguments', reason: 'refused' },
    }))
    w.tools.queries.contact.always(async () => ({ ok: { kind: 'not-accepted' } }))
    const commits = committedTo(w)
    await w.createSession('rehanded-refused')
    await w.runRound(1, 'read it', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(commits.flatMap(commit => commit.append)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'voided', call: 2, cause: 'not-accepted' }),
        expect.objectContaining({
          kind: 'fed',
          call: 2,
          answer: expect.objectContaining({ kind: 'inline' }),
        }),
      ]),
    )
  })

  it('once the Run is cancelled, is answered not taken with its association taken back in that commit, and not sent again', async () => {
    const w = await openLoop(worlds, reader, { model: silent, tool: () => ({ content: [] }) })
    let cancelled = false
    w.tools.invoke.once(async () => ({ kind: 'commit-unknown', reference: lost }))
    w.tools.queries.contact.always(async () => ({
      ok: { kind: cancelled ? 'not-accepted' : 'unknown' },
    }))
    const commits = committedTo(w)
    await w.createSession('unassociated-on-cancel')
    await w.accept('in-1', 'read it')
    await w.until(
      () =>
        commits.some(
          commit =>
            commit.effects.length > 0 &&
            commit.effects.every(
              effect =>
                effect.pending.kind === 'tool' && effect.pending.association === 'associated',
            ),
        ),
      15_000,
    )
    const execution = await w.execution()
    await cancelRun(w, 'cancel-1')
    cancelled = true
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const { settled } = await recordUntilSettled(w, execution, 5000)
    expect(settled).toBe(true)
    expect(w.tools.invoke.calls).toHaveLength(1)
    const answered = commits.find(commit =>
      commit.append.some(entry => entry.kind === 'fed' && entry.call === 2),
    )
    expect(answered?.append).toMatchObject([
      { kind: 'fed', call: 2, answer: { kind: 'inline', value: { ok: false } } },
    ])
    expect(answered?.effects).toMatchObject([{ pending: { kind: 'tool', association: 'intent' } }])
    expect(answered?.effects[0]?.pending).not.toHaveProperty('reference')
    const entries = commits.flatMap(commit => commit.append)
    expect(entries.slice(-2)).toMatchObject([
      { kind: 'cancelled' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
    expect(entries.some(entry => entry.kind === 'custody')).toBe(false)
  })
})

describe('the slot a tool call is handed to', () => {
  const intents = (commits: readonly LoopJournalCommit<unknown>[]) =>
    commits.flatMap(commit =>
      commit.effects.flatMap(effect =>
        effect.pending.kind === 'tool' && effect.pending.association === 'intent'
          ? [effect.pending]
          : [],
      ),
    )

  it('is named in the intent as Tool said it when asked for this request, and the call is handed over with that name', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
    })
    w.tools.placing.always(async () => 'worker-2')
    const commits = committedTo(w)
    await w.createSession('placed')
    await w.runRound(1, 'read it', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(intents(commits).map(intent => intent.slot)).toEqual(['worker-2'])
    expect(w.tools.placing.calls).toHaveLength(1)
    const [handed] = w.tools.invoke.calls
    expect(handed?.slot).toBe('worker-2')
    expect(w.tools.placing.calls[0]?.request).toEqual(handed?.request)
  })

  it('is named by neither the intent nor the hand-over where Tool names none', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
    })
    const commits = committedTo(w)
    await w.createSession('unplaced')
    await w.runRound(1, 'read it', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    const [intent] = intents(commits)
    expect(intent).toBeDefined()
    expect(intent).not.toHaveProperty('slot')
    expect(w.tools.invoke.calls[0]).not.toHaveProperty('slot')
  })

  it('goes to the same slot when the call is handed over again, without asking Tool where a second time', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
    })
    w.tools.placing.once(async () => 'worker-2')
    w.tools.placing.always(async () => 'worker-3')
    w.tools.invoke.once(async () => ({ kind: 'association-unknown' }))
    await w.createSession('placed-again')
    await w.runRound(1, 'read it', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls.map(call => call.slot)).toEqual(['worker-2', 'worker-2'])
    expect(w.tools.placing.calls).toHaveLength(1)
  })
})
