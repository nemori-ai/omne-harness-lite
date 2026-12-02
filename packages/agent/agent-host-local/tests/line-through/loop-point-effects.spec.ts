// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { ExtensionInput, LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import {
  agentModelSelectionKey,
  agentRequestsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { succeed } from '@omne-harness/operation-result'
import { openLoop, resolvedBy } from './loop-world.ts'
import {
  replyText,
  toolCallBlock,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }
const VERSION = { owner: 'test', name: 'member', revision: '1', digest: 'test:member' }

type Reply = Readonly<{ actions?: readonly Readonly<{ id: string }>[] }>
const worker: LoopScript = async call => {
  await call('take')
  let reply = (await call('model')) as Reply
  while ((reply.actions ?? []).length > 0) {
    await call('act', { ids: (reply.actions ?? []).map(action => action.id) })
    reply = (await call('model')) as Reply
  }
  return call('finish')
}

const said: ModelScript = () => ({ parts: [replyText('said', 'said')], reason: 'stop' })
const readsOnce: ModelScript = a =>
  a.index === 0
    ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
    : { parts: [replyText('said', 'done')], reason: 'stop' }

// A world whose tenant has one member, declared as `declaration`, answering as `answer` says.
async function withMember(
  declaration: Omit<LoopExtensionDeclaration, 'name' | 'implementation'>,
  answer: (input: ExtensionInput) => unknown,
  model: ModelScript,
) {
  const member = {
    ...declaration,
    name: 'member',
    implementation: { kind: 'builtin', builtinName: 'member' },
  } as LoopExtensionDeclaration
  const enabled: W2Options['enabledExtensions'] = {
    async read(input) {
      const members =
        input.position === member.position ? [{ declaration: member, implementation: VERSION }] : []
      return succeed({ members, basis: BASIS })
    },
  }
  const w = await openLoop(worlds, worker, {
    model,
    tool: () => ({ content: [replyText('result', 'result 0')] }),
    enabledExtensions: enabled,
  })
  w.extensions.always(async () =>
    succeed({
      implementation: VERSION,
      invoke: async (input: ExtensionInput) => ({
        kind: 'output' as const,
        value: answer(input),
      }),
    }),
  )
  return w
}

// Every input a service of the host is called with from now on, by method.
function heardBy<T>(w: W2World, key: string, method: string): T[] {
  const service = w.ctx.get(key) as Record<string, (input: T) => unknown>
  const original = service[method]!.bind(service)
  const heard: T[] = []
  service[method] = input => {
    heard.push(input)
    return original(input)
  }
  return heard
}

type Prepared = Readonly<{ previous: unknown; alterations: readonly unknown[] }>

describe('before_model_call on the new loop (Agent SPEC 199, 293)', () => {
  it('rewrite: the request is prepared from the rewritten input, and the rewrite is named as an alteration', async () => {
    const system = [replyText('brief', 'be brief')]
    const w = await withMember(
      { position: 'before_model_call', power: 'rewrite' },
      input => {
        const subject = input.subject as { preparation: { input: object } }
        const preparation = {
          ...subject.preparation,
          input: { ...subject.preparation.input, system },
        }
        return { kind: 'rewrite', subject: { ...subject, preparation } }
      },
      said,
    )
    const prepared = heardBy<Prepared>(w, agentRequestsKey as string, 'prepare')
    await w.createSession('loop-before-model-rewrite')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(prepared).toHaveLength(2)
    expect(prepared[0]).toMatchObject({ previous: null, alterations: [] })
    expect(prepared[1]?.previous).toMatchObject({ kind: 'assembled', input: { system } })
    expect(prepared[1]?.alterations).toHaveLength(1)
  })

  it('select_model: the selection is read again with the conclusion as its alteration', async () => {
    const w = await withMember(
      { position: 'before_model_call', power: 'rewrite' },
      () => ({ kind: 'select_model', route: 'cheap' }),
      said,
    )
    const selected = heardBy<Prepared>(w, agentModelSelectionKey as string, 'select')
    await w.createSession('loop-before-model-select')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    // Each read before the pass ends carries no alteration; the read after it carries the member's conclusion.
    const counts = selected.map(input => input.alterations.length)
    expect(counts.at(-1)).toBe(1)
    expect(counts.slice(0, -1).every(count => count === 0)).toBe(true)
  })
})

describe('after_model_call on a complete reply on the new loop (Agent SPEC 293)', () => {
  it('stop: the execution ends failed with the extension as its cause, and the reply is not admitted', async () => {
    const w = await withMember(
      { position: 'after_model_call', dimension: { ending: 'complete_reply' }, power: 'veto' },
      () => ({ kind: 'stop', terminal: 'failed', reason: 'enough' }),
      said,
    )
    const resolved = resolvedBy(w)
    await w.createSession('loop-after-model-stop')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toEqual({
      conclusion: 'fail',
      failure: { kind: 'extension-stop' },
    })
    expect(w.modelCalls).toHaveLength(1)
    expect((await w.modelView()).filter(message => message.role === 'assistant')).toEqual([])
    expect(resolved.filter(item => item.source === 'model-reply')).toEqual([])
  })
})

describe('after_action on each result on the new loop (Agent SPEC 293)', () => {
  it('rewrite: the rewritten blocks are what message admission takes, not the original result', async () => {
    const w = await withMember(
      { position: 'after_action', dimension: { scope: 'each' }, power: 'rewrite' },
      input => {
        const subject = input.subject as { candidate: { blocks: readonly unknown[] } }
        const blocks = [subject.candidate.blocks[0], replyText('redacted', 'redacted')]
        return {
          kind: 'rewrite',
          subject: { ...subject, candidate: { ...subject.candidate, blocks } },
        }
      },
      readsOnce,
    )
    await w.createSession('loop-after-action-rewrite')
    await w.runRound(1, 'read it', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    const told = JSON.stringify((await w.modelView()).filter(message => message.role === 'tool'))
    expect(told).toContain('redacted')
    expect(told).not.toContain('result 0')
  })
})
