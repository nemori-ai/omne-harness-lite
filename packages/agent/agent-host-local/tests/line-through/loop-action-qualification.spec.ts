// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentActionQualification } from '@omne-harness/agent'
import {
  decodeActionId,
  decodePassageId,
  type ActionAdmission,
  type ActionQualificationRequest,
} from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import {
  agentJournalEntriesKey,
  agentJournalKey,
  agentLoopJournalKey,
  agentMaterialsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { testAdoption, testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { loopJournal, openLoop } from './loop-world.ts'
import { ok } from './world.ts'
import { replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
const gates: PromiseWithResolvers<void>[] = []
afterEach(async () => {
  for (const gate of gates.splice(0)) gate.resolve()
  for (const world of worlds.splice(0)) await world.close()
})

type Admit = Parameters<ActionAdmission<unknown>['admit']>[0]
type Sources = Parameters<typeof createAgentActionQualification<unknown>>[0]

const worker: LoopScript = async call => {
  await call('take')
  let reply = (await call('model')) as Readonly<{ actions?: readonly { id: string }[] }>
  while ((reply.actions ?? []).length > 0) {
    await call('act', { ids: (reply.actions ?? []).map(action => action.id) })
    reply = (await call('model')) as Readonly<{ actions?: readonly { id: string }[] }>
  }
  return call('finish')
}

const present = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('a port the qualification reads is not assembled')
  return value
}

// A batch action the record asked, held in admission: no verdict is recorded while the gate is shut.
async function askedAndHeld() {
  const gate = Promise.withResolvers<void>()
  gates.push(gate)
  const w = await openLoop(worlds, worker, {
    model: a =>
      a.index === 0
        ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'done')], reason: 'stop' },
    tool: () => ({ content: [replyText('read', 'the readme says hello')] }),
  })
  const asked: Admit[] = []
  w.admission.always(async input => {
    asked.push(input)
    await gate.promise
    return succeed({ kind: 'allow', evidence: testEvidence('admission/allow') })
  })
  await w.createSession('loop-qualification')
  await w.accept('in-1', 'read the readme')
  await w.until(() => asked.length === 1, 15_000)
  const input = asked[0]!
  const sources: Sources = {
    journal: present(w.ctx.get(agentJournalKey)),
    entries: present(w.ctx.get(agentJournalEntriesKey)),
    materials: present(w.ctx.get(agentMaterialsKey)),
    loops: present(w.ctx.get(agentLoopJournalKey)),
    toolRequests: w.toolRequestSource,
  }
  const record = async () =>
    ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution: input.execution }))
  return { w, input, sources, record, release: () => gate.resolve() }
}

describe('the qualification of an action a loop record asked (Agent SPEC 70, 343)', () => {
  it('answers the asked request, the definition and revision of the record, no principal, from one read of the record', async () => {
    const { input, sources, record } = await askedAndHeld()
    let reads = 0
    const loops = present(sources.loops)
    const counted = createAgentActionQualification<unknown>({
      ...sources,
      loops: {
        loadLoop: request => {
          reads += 1
          return loops.loadLoop(request)
        },
      },
    })
    const result = ok(await counted.qualify(input))
    const now = await record()
    expect(result).toMatchObject({
      version: 1,
      agentDefinition: now.definition,
      revision: now.revision,
      request: {
        execution: input.execution,
        action: input.action,
        passage: input.passage,
        advance: input.advance,
        original: input.original,
        definition: input.definition,
        effectiveArguments: input.effectiveArguments,
      },
    })
    expect(result.request).not.toHaveProperty('principal')
    expect(reads).toBe(1)
  })

  it('answers a failure for each of its seven fields that is not the asked one', async () => {
    const { input, sources } = await askedAndHeld()
    const qualifier = createAgentActionQualification(sources)
    const wrong: [string, ActionQualificationRequest<unknown>][] = [
      ['action', { ...input, action: ok(decodeActionId('another-action')) }],
      ['passage', { ...input, passage: ok(decodePassageId('another-passage')) }],
      ['effectiveArguments', { ...input, effectiveArguments: '{"changed":true}' }],
      ['advance', { ...input, advance: { ...input.advance, generation: 'another-generation' } }],
      ['original.callId', { ...input, original: { ...input.original, callId: 'another-call' } }],
      ['original.name', { ...input, original: { ...input.original, name: 'another-tool' } }],
      ['definition', { ...input, definition: testAdoption('another-tool') }],
    ]
    for (const [field, request] of wrong)
      expect(await qualifier.qualify(request), field).toHaveProperty('failure')
    expect(await qualifier.qualify(input)).toHaveProperty('ok')
  })

  it('stops at a read that is refused: nothing deeper is read', async () => {
    const { input, sources } = await askedAndHeld()
    let deeper = 0
    const read = async (): Promise<never> => {
      deeper += 1
      throw new Error('must not be read')
    }
    const unread = {
      entries: { receivedOf: read },
      materials: { read },
      toolRequests: { describe: read },
    }
    const refusedLoad = createAgentActionQualification<unknown>({
      ...sources,
      ...unread,
      journal: { load: async () => ({ failure: { kind: 'denied', action: 'load' } }) },
      loops: { loadLoop: read },
    })
    expect(await refusedLoad.qualify(input)).toEqual({
      failure: { kind: 'denied', action: 'load' },
    })
    const refusedRecord = createAgentActionQualification<unknown>({
      ...sources,
      ...unread,
      loops: { loadLoop: async () => ({ failure: { kind: 'denied', action: 'loadLoop' } }) },
    })
    expect(await refusedRecord.qualify(input)).toEqual({
      failure: { kind: 'denied', action: 'loadLoop' },
    })
    expect(deeper).toBe(0)
  })

  it('answers unavailable without a tool request source', async () => {
    const { input, sources } = await askedAndHeld()
    const missing = createAgentActionQualification({ ...sources, toolRequests: undefined })
    expect(await missing.qualify(input)).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('answers a named unavailable without the body when a read throws', async () => {
    const { input, sources } = await askedAndHeld()
    const broken = createAgentActionQualification<unknown>({
      ...sources,
      materials: {
        read: async () => {
          throw new Error('secret storage detail')
        },
      },
    })
    expect(await broken.qualify(input).catch((error: unknown) => String(error))).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'agentActionQualification',
        diagnostic: 'The original action source is unavailable.',
      },
    })
  })

  it('keeps the request it was given: what changes in the input while it reads does not reach the result', async () => {
    const { input, sources } = await askedAndHeld()
    const reading = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    gates.push(reading)
    const loops = present(sources.loops)
    const slow = createAgentActionQualification<unknown>({
      ...sources,
      loops: {
        loadLoop: async request => {
          reached.resolve()
          await reading.promise
          return loops.loadLoop(request)
        },
      },
    })
    const mutable = { ...input, advance: { ...input.advance }, original: { ...input.original } }
    const pending = slow.qualify(mutable)
    await Promise.race([reached.promise, pending])
    Object.assign(mutable.advance, { generation: 'changed-during-read' })
    Object.assign(mutable.original, { name: 'changed-during-read' })
    reading.resolve()
    expect(ok(await pending).request).toMatchObject({
      advance: input.advance,
      original: input.original,
    })
  })

  it('answers denied once the action has its verdict', async () => {
    const { w, input, sources, release } = await askedAndHeld()
    const qualifier = createAgentActionQualification(sources)
    expect(await qualifier.qualify(input)).toHaveProperty('ok')
    release()
    await w.until(async () => {
      const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution: input.execution })
      return 'failure' in read || read.ok.entries.some(entry => entry.kind === 'judged')
    }, 15_000)
    expect(await qualifier.qualify(input)).toMatchObject({ failure: { kind: 'denied' } })
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })
})
