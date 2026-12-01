// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentMaterials, DurableEvidence } from '@omne-harness/agent-contract'
import { agentMaterialsKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import type { ContentBlock } from '@omne-harness/content-block'
import { openLoop } from './loop-world.ts'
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
  await w.createSession(name)
  await w.accept('in-1', 'read the files')
  await w.until(() => w.modelCalls.length === ROUNDS + 1, 30_000)
  return { w, kept, materials }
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
})
