// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentExecutionId,
  AgentLoopJournal,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { agentExecutionRecoveryKey } from '@omne-harness/agent-cordis-contract/cordis'
import { decodeToolDeliveryId, decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import { TENANT, ok } from './world.ts'
import { evidenceOf, replyText, type W2World } from './w2-world.ts'
import { loopJournal, openLoop, silent } from './loop-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const reader: LoopScript = async call => {
  await call('take')
  await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
  return call('finish', 'read')
}

/** Every entry that landed on the record from now on, in order. */
function landedOn(w: W2World): LoopRecordEntry[] {
  const landed: LoopRecordEntry[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  journal.appendLoop = async input => {
    const answer = await append(input)
    if ('ok' in answer) landed.push(...input.append)
    return answer
  }
  return landed
}

async function attachmentOf(w: W2World, execution: AgentExecutionId) {
  const recovery = w.ctx.get(agentExecutionRecoveryKey)
  if (recovery === undefined) throw new Error('no execution recovery is assembled')
  const status = await recovery.status({ ...w.agentAccess, execution })
  return 'ok' in status ? status.ok.executionAttachment : null
}

describe('a loop execution whose live drive is lost with its process', () => {
  it('goes on from its record in the next process: Session takes it back, a new drive resumes it, nothing is asked twice', async () => {
    const unbroken = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
    })
    const straight = landedOn(unbroken)
    await unbroken.createSession('loop-unbroken')
    await unbroken.accept('in-1', 'read it')
    await unbroken.until(() => unbroken.endedRuns().length === 1, 15_000)

    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-resume-')))
    roots.push(root)
    const never = Promise.withResolvers<void>()
    const first = await openLoop([], reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: never.promise }),
      root,
    })
    const before = landedOn(first)
    await first.createSession('loop-resume')
    await first.accept('in-1', 'read it')
    await first.until(() => first.tools.invoke.calls.length === 1, 15_000)
    const execution = await first.execution()
    const lost = await attachmentOf(first, execution)
    if (lost === null) throw new Error('the execution has no attachment')
    // While its drive waits here, the host answers a recovery check that the drive is live.
    const recovery = first.ctx.get(agentExecutionRecoveryKey)
    const contact = await recovery?.contact({ ...first.agentAccess, execution, authority: lost })
    expect(contact).toEqual({ ok: { kind: 'live' } })
    const pending = (await loopJournalRead(first, execution)).effects[0]?.pending
    if (pending?.kind !== 'tool' || pending.association !== 'associated')
      throw new Error('Tool did not take the call before the process went')
    await first.close()

    // The next process starts its business rows: Session's scan finds the held Run, finds its live drive lost,
    // takes the execution back and resumes it on a new drive.
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('again', 'asked again')] }),
      root,
      lostContact: instance => (instance === lost.instance ? evidenceOf('w2/process-gone') : null),
      deployedTenants: [TENANT],
    })
    const after = landedOn(w)
    // Tool does not scan for the calls another process started: the new drive asks it about the call,
    // and Tool takes the call back and settles it, its result going the usual way (Tool SPEC 活体、失联与收场).
    const pushes: Promise<unknown>[] = []
    w.tools.queries.contact.always(async () => {
      pushes.push(settle())
      return { ok: { kind: 'settled' as const } }
    })
    const settle = () =>
      w.toolReceiver.push({
        access: w.agentAccess,
        delivery: {
          kind: 'result',
          key: {
            kind: 'result',
            producer: 'tool',
            reference: pending.reference,
            result: ok(decodeToolResultVersion('result-before-restart')),
          },
          consumer: pending.position,
          delivery: ok(decodeToolDeliveryId('delivery-before-restart')),
          relation: 'original',
          terminal: { kind: 'completed' },
          actualTerminal: null,
          effect: { kind: 'not-occurred', evidence: evidenceOf('w2/tool/effect/restart') },
          source: evidenceOf('w2/tool/result/restart'),
          value: {
            content: [replyText('read', 'read')],
            data: { kind: 'none' },
            original: { kind: 'none' },
            attachments: [],
          },
          account: null,
        },
        signal: new AbortController().signal,
      })
    await w.until(() => w.endedRuns().length === 1, 60_000)
    expect(await Promise.all(pushes)).toContainEqual(
      expect.objectContaining({ ok: expect.anything() }),
    )
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(straight.length).toBeGreaterThan(0)
    expect(before.length).toBeGreaterThan(0)
    expect(after.length).toBeGreaterThan(0)
    expect([...before, ...after].map(entry => entry.kind)).toEqual(
      straight.map(entry => entry.kind),
    )
  }, 150_000)
})

async function loopJournalRead(w: W2World, execution: AgentExecutionId) {
  const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
  if ('failure' in read) throw new Error(`the record is not readable: ${read.failure.kind}`)
  return read.ok
}
