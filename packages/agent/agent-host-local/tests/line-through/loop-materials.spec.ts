// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentMaterials, DurableEvidence } from '@omne-harness/agent-contract'
import { agentMaterialsKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import type { ContentBlock } from '@omne-harness/content-block'
import { loopJournal, openLoop } from './loop-world.ts'
import { replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Reply = Readonly<{ actions: readonly Readonly<{ id: string }>[] }>
const worker: LoopScript = async call => {
  await call('take')
  let reply = (await call('model')) as Reply
  while (reply.actions.length > 0) {
    await call('act', { ids: reply.actions.map(action => action.id) })
    reply = (await call('model')) as Reply
  }
  return call('finish')
}

type Materials = Pick<AgentMaterials<unknown, ContentBlock>, 'preserve' | 'read'>
type Kept = Readonly<{
  identity: string
  schema: string
  readers: string
  source: DurableEvidence
}>

const ROUNDS = 4
const TOOL_REQUEST = 'fixed-tool-request'
const keyOf = ({ record, digest }: DurableEvidence) => `${record}|${digest}`

// Each material the execution keeps, as it is kept.
function watched(w: W2World) {
  const materials = w.ctx.get(agentMaterialsKey) as unknown as Materials
  const preserve = materials.preserve.bind(materials)
  const kept: Kept[] = []
  materials.preserve = async input => {
    const stored = await preserve(input)
    if ('ok' in stored) {
      const { identity, value } = input
      const schema = value.kind === 'facts' ? value.schema.name : value.kind
      kept.push({ identity, schema, readers: input.readers ?? 'after-release', source: stored.ok })
    }
    return stored
  }
  return { kept, materials }
}

// ROUNDS tool steps; the last model reply waits on `last`, so the execution is still open when it is read.
async function stepping(name: string, last: Promise<void>) {
  let asked = 0
  const w = await openLoop(worlds, worker, {
    model: () =>
      (asked += 1) <= ROUNDS
        ? { parts: [toolCallBlock(`call-${asked}`)], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'done')], reason: 'stop', hold: last },
    tool: index => ({ content: [replyText(`read-${index}`, `file ${index}`)] }),
  })
  const { kept, materials } = watched(w)
  await w.createSession(name)
  await w.accept('in-1', 'read the files')
  await w.until(() => w.modelCalls.length === ROUNDS + 1, 30_000)
  return { w, kept, materials }
}

// Every evidence the record names: an entry, an effect or any value it keeps.
function named(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) named(item, into)
  else if (typeof value === 'object' && value !== null) {
    const { record, digest } = value as Partial<DurableEvidence>
    if (typeof record === 'string' && typeof digest === 'string') into.add(`${record}|${digest}`)
    for (const item of Object.values(value)) named(item, into)
  }
  return into
}

describe('the materials an execution keeps (Agent SPEC 186)', () => {
  it('declares every Tool request it keeps, allowed and handed over, without a reader once its holding ends', async () => {
    const last = Promise.withResolvers<void>()
    const { w, kept } = await stepping('materials-readers', last.promise)
    last.resolve()
    await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
    const requests = kept.filter(item => item.schema === TOOL_REQUEST)
    const kinds = new Set(requests.map(item => item.identity.split('/').at(-1)))
    expect(requests.length).toBeGreaterThanOrEqual(ROUNDS * 2)
    expect(kinds).toEqual(new Set(['allowed', 'request']))
    expect(new Set(requests.map(item => item.readers))).toEqual(new Set(['until-release']))
  })

  it('leaves no material readable that the record does not name: what the record let go reads as reclaimed', async () => {
    const last = Promise.withResolvers<void>()
    try {
      const { w, kept, materials } = await stepping('materials-orphans', last.promise)
      const execution = await w.execution()
      const access = { ...w.agentAccess, execution }
      const read = await loopJournal(w).loadLoop(access)
      if ('failure' in read) throw new Error(`the record is not readable: ${read.failure.kind}`)
      const referenced = named(read.ok)
      const mine = kept.filter(item => item.identity.startsWith(`${execution}/`))
      // Each round keeps the Tool request and its allowed form; the model request lives with its adoption.
      expect(mine.length).toBeGreaterThanOrEqual(ROUNDS * 2)
      const orphans: string[] = []
      for (const item of mine) {
        const answer = await materials.read({ ...access, source: item.source })
        const at = item.identity.slice(execution.length + 1)
        if ('ok' in answer && !referenced.has(keyOf(item.source))) orphans.push(at)
        if ('failure' in answer && answer.failure.kind !== 'reclaimed')
          throw new Error(`${at} reads as ${answer.failure.kind}`)
      }
      expect(orphans).toEqual([])
    } finally {
      last.resolve()
    }
  })
  it('lets a Tool request go in the commit that records Tool took the call: while the call runs it reads as reclaimed', async () => {
    const running = Promise.withResolvers<void>()
    try {
      const w = await openLoop(worlds, worker, {
        model: () => ({ parts: [toolCallBlock('call-1')], reason: 'tool-suggestions' }),
        tool: () => ({ content: [replyText('read', 'file')], hold: running.promise }),
      })
      const { kept, materials } = watched(w)
      await w.createSession('materials-taken')
      await w.accept('in-1', 'read the file')
      await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
      const execution = await w.execution()
      const access = { ...w.agentAccess, execution }
      await w.until(async () => {
        const read = await loopJournal(w).loadLoop(access)
        return (
          'ok' in read &&
          read.ok.effects.some(
            ({ pending }) => pending.kind === 'tool' && pending.acceptance === 'accepted',
          )
        )
      }, 15_000)
      const requests = kept.filter(item => item.schema === TOOL_REQUEST)
      expect(new Set(requests.map(item => item.identity.split('/').at(-1)))).toEqual(
        new Set(['allowed', 'request']),
      )
      const readable: string[] = []
      for (const item of requests) {
        const answer = await materials.read({ ...access, source: item.source })
        if (!('failure' in answer) || answer.failure.kind !== 'reclaimed')
          readable.push(item.identity.slice(execution.length + 1))
      }
      expect(readable).toEqual([])
      expect(await w.lastOutcome()).not.toBe('completed')
    } finally {
      running.resolve()
    }
  })
})
