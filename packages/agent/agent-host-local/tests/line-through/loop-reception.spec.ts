// @module-tag slow
// The properties of `agent/verification/model-reception` for a model call the engine made on the official loop.
import { afterEach, describe, expect, it } from 'vitest'
import {
  createAgentModelReceiver,
  createModelReceiverState,
  type AgentModelReceiver,
  type ModelReceiverState,
} from '@omne-harness/agent'
import type {
  AgentExecutionId,
  ConsumptionId,
  LoopExtensionDeclaration,
} from '@omne-harness/agent-contract'
import {
  agentExecutionRecoveryKey,
  agentJournalEntriesKey,
  agentModelReceptionTargetsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { openOfficial } from './loop-world.ts'
import { ok, strangerAccess } from './world.ts'
import { evidenceOf, replyText, type W2Options, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const ROOMY = { records: 10000, bytes: 64 * 1024 * 1024, attachments: 10000, inFlight: 64 }
const SAID = 'said it'
const saying = () => ({ parts: [replyText('said', SAID)], reason: 'stop' as const })
type Delivery = Parameters<AgentModelReceiver<unknown>['push']>[0]['delivery']
type Pushed = Readonly<{ delivery: Delivery; answer: unknown }>
type Committed = Readonly<{
  operation: string
  execution: AgentExecutionId
  consumption: ConsumptionId
}>

/** A member at after_model_call that holds the step until released: the reply is saved and not yet taken. */
function holdAfterReply() {
  const gate = Promise.withResolvers<void>()
  let invoked = 0
  const declaration = {
    name: 'hold',
    position: 'after_model_call',
    dimension: { ending: 'complete_reply' },
    power: 'observe',
    implementation: { kind: 'builtin', builtinName: 'hold' },
  } as LoopExtensionDeclaration
  const implementation = { owner: 'test', name: 'hold', revision: '1', digest: 'test:hold' }
  const basis = { owner: 'test', record: 'enabled/hold', revision: '1', digest: 'test:hold' }
  const enabledExtensions: W2Options['enabledExtensions'] = {
    read: async input =>
      succeed({
        members: input.position === 'after_model_call' ? [{ declaration, implementation }] : [],
        basis,
      }),
  }
  const install = (w: W2World) =>
    w.extensions.always(async () =>
      succeed({
        implementation,
        invoke: async () => {
          invoked += 1
          await gate.promise
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
  return { enabledExtensions, install, held: () => invoked > 0, release: () => gate.resolve() }
}

/** A session whose one reply the receiver saved while the execution holds on after it; `seen` runs around its commit. */
async function heldReply(
  name: string,
  seen: (w: W2World, input: Committed, at: 'before' | 'after') => Promise<void> = async () =>
    undefined,
) {
  const hold = holdAfterReply()
  const pushed: Pushed[] = []
  const commits: Committed[] = []
  const world: { w?: W2World } = {}
  const w = await openOfficial(worlds, {
    model: saying,
    tool: () => ({ content: [] }),
    enabledExtensions: hold.enabledExtensions,
    wrapModelReceiver: receiver => ({
      ...receiver,
      push: async input => {
        const answer = await receiver.push(input)
        pushed.push({ delivery: input.delivery, answer })
        return answer
      },
    }),
    receivedCommit: async (commit, input) => {
      const { operation, execution, entry } = input as {
        operation: string
        execution: AgentExecutionId
        entry: { consumption: ConsumptionId }
      }
      const committed = { operation, execution, consumption: entry.consumption }
      commits.push(committed)
      await seen(world.w!, committed, 'before')
      const answer = await commit(input)
      await seen(world.w!, committed, 'after')
      return answer
    },
  })
  world.w = w
  hold.install(w)
  await w.createSession(name)
  await w.accept(`${name}-in`, 'say something')
  await w.until(() => hold.held(), 15_000)
  const saved = pushed.find(item => 'ok' in (item.answer as object))
  const [committed] = commits
  if (saved === undefined || committed === undefined) throw new Error('the reply was not saved')
  return { w, hold, saved, committed }
}

/** Another receiver over the world's Journal and ports: what the host assembles, with its own state and room. */
function receiverOver(
  w: W2World,
  state: ModelReceiverState<unknown> = w.receiverState,
  room = ROOMY,
  provider = w.receivedProvider,
): AgentModelReceiver<unknown> {
  const targets = () => {
    const found = w.ctx.get(agentModelReceptionTargetsKey)
    if (found === undefined) throw new Error('agentModelReceptionTargets is not provided')
    return found
  }
  return ok(
    createAgentModelReceiver(
      {
        provider,
        access: w.access.port,
        targets: {
          resolve: input => targets().resolve(input),
          forExecution: input => targets().forExecution(input),
        },
        models: w.scripted.provider.runtime.calls,
        capacity: () => room,
      },
      state,
    ),
  )
}

const pushOf = (receiver: AgentModelReceiver<unknown>, w: W2World, delivery: Delivery) =>
  receiver.push({ access: w.agentAccess, delivery, signal: new AbortController().signal })

async function entriesFor(w: W2World, { execution, consumption }: Committed) {
  const entries = w.ctx.get(agentJournalEntriesKey)
  if (entries === undefined) throw new Error('agentJournalEntries is not provided')
  return ok(await entries.receivedOf({ ...w.agentAccess, execution, consumption }))
}

async function completes(w: W2World, release: () => void) {
  release()
  await w.until(() => w.endedRuns().length === 1, 30_000)
  expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  const assistant = (await w.modelView()).filter(message => message.role === 'assistant')
  expect(JSON.stringify(assistant)).toContain(SAID)
}

describe('ModelReception for a model call of the engine', () => {
  it('AtomicVisibility: the reply is saved with its entry and its material at once: before the commit nothing of it reads, after it the entry names a material that reads back', async () => {
    const seen: unknown[] = []
    const visible = async (w: W2World, committed: Committed) => {
      const entries = await entriesFor(w, committed)
      const material =
        entries[0] === undefined
          ? null
          : await w.receivedProvider.materials.read({
              ...w.agentAccess,
              source: entries[0].material,
            })
      return { entries: entries.length, material: material !== null && 'ok' in material }
    }
    const { w, hold } = await heldReply('reception-atomic', async (world, committed, at) => {
      seen.push({ at, ...(await visible(world, committed)) })
    })
    expect(seen).toEqual([
      { at: 'before', entries: 0, material: false },
      { at: 'after', entries: 1, material: true },
    ])
    await completes(w, hold.release)
  })

  it('IdentityStable: pushed again, the saved reply is recognised under its original operation with the receipt it was saved with, and no second entry is written', async () => {
    const { w, hold, saved, committed } = await heldReply('reception-identity')
    const operations: string[] = []
    const received = w.receivedProvider.received!
    const provider = {
      ...w.receivedProvider,
      received: {
        ...received,
        commit: (input: Parameters<typeof received.commit>[0]) => {
          operations.push(String(input.operation))
          return received.commit(input)
        },
      },
    }
    const again = await pushOf(
      receiverOver(w, createModelReceiverState(), ROOMY, provider),
      w,
      saved.delivery,
    )
    expect(again).toEqual(saved.answer)
    expect(operations).toEqual([committed.operation])
    expect(await entriesFor(w, committed)).toHaveLength(1)
    await completes(w, hold.release)
  })

  it('TenantIsolation: pushed by another tenant, the saved reply is refused and its record keeps its one entry', async () => {
    const { w, hold, saved, committed } = await heldReply('reception-tenant')
    const other = { principal: strangerAccess.principal, tenant: strangerAccess.tenant }
    const refused = await receiverOver(w).push({
      access: other,
      delivery: saved.delivery,
      signal: new AbortController().signal,
    })
    expect(refused).toEqual({ failure: { kind: 'denied' } })
    expect(await entriesFor(w, committed)).toHaveLength(1)
    await completes(w, hold.release)
  })

  it('DetachPreservesSaved: once the engine hands its execution over, a receiver assembled again over the host state recognises the saved reply with its original receipt', async () => {
    const { w, hold, saved, committed } = await heldReply('reception-detach')
    const recovery = w.ctx.get(agentExecutionRecoveryKey)
    if (recovery === undefined) throw new Error('no execution recovery is assembled')
    const { execution } = committed
    const { executionAttachment } = ok(await recovery.status({ ...w.agentAccess, execution }))
    const handed = recovery.handOver({
      ...w.agentAccess,
      execution,
      operation: 'hand-over-reception' as never,
      authority: executionAttachment as never,
      reason: evidenceOf('w2/reception/reload'),
    })
    hold.release()
    expect(await handed).toMatchObject({ ok: expect.anything() })
    const again = await pushOf(receiverOver(w, w.receiverState), w, saved.delivery)
    expect(again).toEqual(saved.answer)
    expect(await entriesFor(w, committed)).toHaveLength(1)
  })

  it('FreshValidationBeforeSaved: pushed again, the saved reply is checked anew: with receiving revoked it is refused, not answered from what was saved', async () => {
    const { w, hold, saved } = await heldReply('reception-fresh')
    const receiver = receiverOver(w)
    w.access.check.always(input =>
      input.operation === 'receive-result'
        ? { kind: 'denied' }
        : { kind: 'allowed', evidence: testEvidence(`access/${input.operation}`) },
    )
    expect(await pushOf(receiver, w, saved.delivery)).toEqual({ failure: { kind: 'denied' } })
    w.access.check.always(input => ({
      kind: 'allowed',
      evidence: testEvidence(`access/${input.operation}`),
    }))
    expect(await pushOf(receiver, w, saved.delivery)).toEqual(saved.answer)
    await completes(w, hold.release)
  })

  it('CapacityBound: a reply larger than the bytes the receiver may keep is refused as backpressured and nothing is saved; with room it is pushed again, saved and read', async () => {
    const answers: unknown[] = []
    const narrow: { receiver?: AgentModelReceiver<unknown> } = {}
    let asked = 0
    const w = await openOfficial(worlds, {
      model: () => {
        asked += 1
        return saying()
      },
      tool: () => ({ content: [] }),
      wrapModelReceiver: receiver => ({
        ...receiver,
        push: async input => {
          const answer = await (answers.length < 3 ? narrow.receiver! : receiver).push(input)
          answers.push(answer)
          return answer
        },
      }),
    })
    narrow.receiver = receiverOver(w, createModelReceiverState(), { ...ROOMY, bytes: 64 })
    await w.createSession('reception-capacity')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(answers.slice(0, 3)).toEqual(
      Array.from({ length: 3 }, () => ({
        failure: { kind: 'backpressured', resource: 'bytes' },
      })),
    )
    expect(answers.at(-1)).toHaveProperty('ok')
    expect(w.receivedEntries).toHaveLength(1)
    expect(asked).toBe(1)
  })
})
