// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentExecutionId, LoopData } from '@omne-harness/agent-contract'
import { agentJournalEntriesKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
} from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { appendedTo, openLoop, resolvedBy } from './loop-world.ts'
import { ok } from './world.ts'
import { replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

describe('a message a loop execution writes', () => {
  it('goes through message admission: the reply, the tool message and the last reply, each admitted once', async () => {
    const heard: LoopData[] = []
    const worker: LoopScript = async call => {
      heard.splice(0)
      await call('take')
      let reply = (await call('model')) as Readonly<{ actions: readonly { id: string }[] }>
      while (reply.actions.length > 0) {
        heard.push(await call('act', { ids: reply.actions.map(action => action.id) }))
        reply = (await call('model')) as Readonly<{ actions: readonly { id: string }[] }>
      }
      return call('finish')
    }
    let asked = 0
    const model: ModelScript = () =>
      ++asked === 1
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'done')], reason: 'stop' }
    const w = await openLoop(worlds, worker, {
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
    })
    const judged = resolvedBy(w)
    await w.createSession('loop-messages')
    await w.runRound(1, 'read it', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(judged).toEqual([
      { source: 'model-reply', decision: 'prepared' },
      { source: 'tool-result', decision: 'prepared' },
      { source: 'model-reply', decision: 'prepared' },
    ])
    const roles = (await w.modelView()).map(message => message.role)
    expect(roles.slice(-4)).toEqual(['user', 'assistant', 'tool', 'assistant'])
  })
})

describe('a reply message admission rejects', () => {
  it('is rejected whole: model() answers rejected, the reply stays out of history, and the next call waits the backoff', async () => {
    const heard: LoopData[] = []
    const asker: LoopScript = async call => {
      heard.splice(0)
      await call('take')
      heard.push(await call('model'))
      heard.push(await call('model'))
      return call('finish')
    }
    // The backoff is a wait of the engine, on the clock the assembly gives it: it is measured on that clock.
    const at: number[] = []
    const model: ModelScript = () => {
      at.push(Date.parse(w.clock.now()))
      return at.length === 1
        ? {
            parts: [replyText('rough', 'rough'), toolCallBlock('call-rough')],
            reason: 'tool-suggestions',
          }
        : { parts: [replyText('said', 'fine')], reason: 'stop' }
    }
    const w = await openLoop(worlds, asker, {
      model,
      tool: () => ({ content: [] }),
      denialBackoffMs: 600,
      handoff: 'scripted',
    })
    const fallback = createScriptedMessageHandoff<unknown>().port.prepare
    const admit = w.handoff.prepare
    let rejecting = true
    let atSecond: Promise<unknown> | undefined
    admit.always(async input => {
      const { principal: _principal, tenant: _tenant, ...rest } = input
      const request = rest.request
      const reply = request.kind === 'execution' && request.source.kind === 'model-reply'
      if (reply && !rejecting) atSecond ??= keptAfterRejection(request.reference.execution)
      if (!reply || !rejecting) return fallback(input)
      rejecting = false
      return succeed({
        request,
        origin: null,
        provider: testAdoption('message-handoff'),
        qualification: testEvidence('qualification/reply'),
        record: testEvidence('handoff-record/reply'),
        decision: { kind: 'rejected', reason: 'shape', evidence: testEvidence('rejected/reply') },
      })
    })
    const landed = appendedTo(w)
    const judged = resolvedBy(w)
    // When the second reply is judged, the rejected reply's result is still received in the record, with its material.
    const keptAfterRejection = async (execution: AgentExecutionId) => {
      const rejected = landed.find(
        entry => entry.kind === 'fed' && entry.answer.kind === 'rejected',
      )
      if (rejected?.kind !== 'fed' || rejected.answer.kind !== 'rejected')
        throw new Error('the rejected reply is not fed yet')
      const entries = w.ctx.get(agentJournalEntriesKey)
      if (entries === undefined) throw new Error('no journal entries are assembled')
      const kept = await entries.receivedOf({
        ...w.agentAccess,
        execution,
        consumption: rejected.answer.consumption,
      })
      return ok(kept).map(entry => ({ kind: entry.delivery.key.kind, material: entry.material }))
    }
    await w.createSession('loop-rejected')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    // The rejected reply's well-formed tool call does not become an action either.
    expect(heard).toMatchObject([
      { ok: false, rejected: 'reply', text: expect.any(String) },
      { ok: true, text: 'fine' },
    ])
    expect(heard[0]).not.toHaveProperty('actions')
    expect(judged).toEqual([
      { source: 'model-reply', decision: 'rejected' },
      { source: 'model-reply', decision: 'prepared' },
    ])
    expect(at).toHaveLength(2)
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(600)
    expect(landed.filter(entry => entry.kind === 'fed')).toMatchObject([
      { answer: { kind: 'inline' } },
      { answer: { kind: 'rejected', consumption: expect.any(String) } },
      { answer: { kind: 'received' } },
    ])
    const assistant = (await w.modelView()).filter(message => message.role === 'assistant')
    expect(assistant.map(message => message.blocks.map(block => block.kind))).toEqual([['text']])
    expect(await atSecond).toMatchObject([{ kind: 'result', material: expect.anything() }])
  })
})
