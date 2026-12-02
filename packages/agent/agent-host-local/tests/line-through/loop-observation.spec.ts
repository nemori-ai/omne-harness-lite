// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentDirectory, AgentObservation } from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { agentInstancesKey } from '@omne-harness/agent-cordis-contract/cordis'
import { ok } from './world.ts'
import { replyText, type W2World } from './w2-world.ts'
import { loopJournal, openLoop, silent } from './loop-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const reader: LoopScript = async call => {
  await call('take')
  await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
  return call('finish', 'read')
}

describe('the observation of an instance whose execution the loop engine drives', () => {
  it('shows the drive: occupied while it waits on a tool call, idle once the execution ended (Agent SPEC 183)', async () => {
    const hold = Promise.withResolvers<void>()
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: hold.promise }),
    })
    await w.createSession('loop-observed')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const execution = await w.execution()
    const read = ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution }))
    const instance = read.executionAttachment?.instance
    if (instance === undefined) throw new Error('the execution has no attachment')
    const directory = w.ctx.get(agentInstancesKey) as AgentDirectory<unknown> | undefined
    if (directory === undefined) throw new Error('no agent directory is assembled')
    const connected = ok(await directory.connect({ ...w.agentAccess, instance }))
    if (connected.kind !== 'live') throw new Error('the instance has no live route')
    const watch = new AbortController()
    const seen = connected.handle.observe({ ...w.agentAccess, signal: watch.signal })
    const states: AgentObservation[] = []
    const watched = (async () => {
      for await (const observed of seen) states.push(observed)
    })()
    await w.until(() => states.length > 0, 5_000)
    expect(states[0]).toMatchObject({ kind: 'state', value: { kind: 'occupied', execution } })
    hold.resolve()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    const idle = () => {
      const last = states.at(-1)
      return last?.kind === 'state' && last.value.kind === 'idle'
    }
    await w.until(idle, 15_000)
    watch.abort()
    await watched
    expect(states.at(-1)).toEqual({ kind: 'ended', reason: 'closed' })
  }, 60_000)
})
