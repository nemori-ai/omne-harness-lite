// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentDirectory,
  LoopData,
  LoopStandingObservation,
} from '@omne-harness/agent-contract'
import { agentInstancesKey } from '@omne-harness/agent-cordis-contract/cordis'
import { ok } from './world.ts'
import { replyText, type W2World } from './w2-world.ts'
import { loopJournal, openLoop } from './loop-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const leave = { to: 'out', set: { out: 'answer.text' } } as const
const TWO: LoopData = {
  start: 'take',
  vars: { heard: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'both' } } },
    both: {
      kind: 'map',
      over: '["A.md", "B.md"]',
      join: 'settle',
      body: {
        start: 'read',
        vars: { out: null },
        nodes: {
          read: {
            kind: 'tool',
            name: '"read_file"',
            arguments: '{"path": item}',
            exits: { result: leave, failed: leave, blocked: leave },
          },
          out: { kind: 'return', value: 'out' },
        },
      },
      exits: { done: { to: 'end', set: { heard: 'answer.results.map(each, each.value)' } } },
    },
    end: { kind: 'finish', reply: 'json(heard)', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}

describe('where an execution stands, as the instance that drives it shows it (AG-56)', () => {
  it('shows a share that ended while another still runs, though the drive writes nothing after it folded that answer, under the revision the record is at; revisions only rise; absent once the drive left', async () => {
    const hold = Promise.withResolvers<void>()
    const w = await openLoop(worlds, TWO, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: index =>
        index === 0
          ? { content: [replyText('read-0', 'file 0')] }
          : { content: [replyText('read-1', 'file 1')], hold: hold.promise },
    })
    await w.createSession('loop-stood')
    await w.accept('in-1', 'read both')
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    const execution = await w.execution()
    const read = ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution }))
    const directory = w.ctx.get(agentInstancesKey) as AgentDirectory<unknown> | undefined
    if (directory === undefined) throw new Error('no agent directory is assembled')
    const { instance } = read.lastAttachment
    const connected = ok(await directory.connect({ ...w.agentAccess, instance }))
    if (connected.kind !== 'live') throw new Error('the instance has no live route')
    const watch = new AbortController()
    const shown: LoopStandingObservation[] = []
    const watched = (async () => {
      const stream = connected.handle.standing?.({
        ...w.agentAccess,
        execution,
        signal: watch.signal,
      })
      if (stream === undefined) throw new Error('the instance shows no standing')
      for await (const observed of stream) shown.push(observed)
    })()

    const sharesNow = () => {
      const last = shown.at(-1)
      return last?.kind === 'standing' ? (last.value.root.shares ?? []) : []
    }
    const oneEnded = () => {
      const shares = sharesNow()
      return shares.includes('returned') && shares.some(share => typeof share !== 'string')
    }
    await w.until(oneEnded, 15_000)
    const last = shown.at(-1)
    if (last?.kind !== 'standing') throw new Error('no standing is shown')
    expect(last.value.root).toMatchObject({ node: 'both', call: null })
    expect(sharesNow().find(share => typeof share !== 'string')).toMatchObject({
      node: 'read',
      withdrawn: false,
    })
    const settledAt = ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution })).revision
    expect(last.value.revision).toBe(settledAt)

    hold.resolve()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    await w.until(() => shown.at(-1)?.kind === 'absent', 15_000)
    watch.abort()
    await watched
    expect(shown.at(-1)).toEqual({ kind: 'ended', reason: 'closed' })
    const revisions = shown.flatMap(item =>
      item.kind === 'standing' ? [BigInt(item.value.revision)] : [],
    )
    expect(revisions.length).toBeGreaterThan(1)
    expect(revisions.every((revision, at) => at === 0 || revision >= revisions[at - 1]!)).toBe(true)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  }, 90_000)
})
