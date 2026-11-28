// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentActionQualification } from '@omne-harness/agent'
import type {
  ActionAdmission,
  ExtensionInput,
  LoopData,
  LoopExtensionDeclaration,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import {
  agentJournalEntriesKey,
  agentJournalKey,
  agentLoopJournalKey,
  agentMaterialsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { ok } from './world.ts'
import {
  openW2World,
  replyText,
  toolCallBlock,
  type ModelScript,
  type ToolScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const README = 'the readme says hello'
const slowRead: ToolScript = () => ({ content: [replyText('readme', README)], delayMs: 800 })

const silent: ModelScript = () => {
  throw new Error('a session that chose a loop asks the Model nothing here')
}

async function openLooped(
  scripts: Readonly<Record<string, LoopScript>>,
  chosen: string,
  model: ModelScript = silent,
  wrapModels?: W2Options['wrapModels'],
  enabledExtensions?: W2Options['enabledExtensions'],
  systemExtensions?: W2Options['systemExtensions'],
) {
  const loops = scriptedLoops<unknown>(scripts)
  const w = await openW2World({
    reception: 'routed',
    model,
    ...(wrapModels === undefined ? {} : { wrapModels }),
    ...(enabledExtensions === undefined ? {} : { enabledExtensions }),
    ...(systemExtensions === undefined ? {} : { systemExtensions }),
    tool: slowRead,
    loops,
  })
  worlds.push(w)
  loops.choose(chosen)
  return w
}

async function recordOf(w: W2World) {
  const journal = w.ctx.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('no loop journal is assembled')
  return ok(await journal.loadLoop({ ...w.agentAccess, execution: await w.execution() }))
}

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const GUARD_VERSION = { owner: 'test', name: 'guard', revision: '1', digest: 'test:guard' }

/** The tenant has one extension enabled at before_action; the implementation answers as `answer` says. */
async function guarded(w: W2World, answer: (input: ExtensionInput) => unknown) {
  w.extensions.always(async () =>
    succeed({
      implementation: GUARD_VERSION,
      invoke: async (input: ExtensionInput) => ({ kind: 'output' as const, value: answer(input) }),
    }),
  )
}

const enabledGuard: W2Options['enabledExtensions'] = {
  async read(input) {
    const members =
      input.position === 'before_action'
        ? [{ declaration: GUARD, implementation: GUARD_VERSION }]
        : []
    const basis = { owner: 'test', record: 'enabled/guard', revision: '1', digest: 'test:enabled' }
    return succeed({ members, basis })
  },
}

describe('a session that chose a loop', () => {
  it('is driven by its decider: one input taken, one tool call, the reply in history', async () => {
    const answers: LoopData[] = []
    const reader: LoopScript = async call => {
      const taken = await call('take')
      const read = await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      answers.splice(0, answers.length, taken, read)
      return call('finish', `read: ${(read as { text: string }).text}`)
    }
    const w = await openLooped({ reader }, 'reader')
    await w.createSession('loop-reader')
    const round = w.runRound(1, 'read the readme', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const pending = await recordOf(w)
    expect(pending.entries.map(entry => entry.kind)).toEqual([
      'adopted',
      'agent-pass',
      'agent-passed',
      'taken',
      'fed',
      'asked',
      'agent-pass',
      'agent-passed',
      'issued',
    ])
    expect(pending.entries[5]).toMatchObject({
      call: 2,
      target: { kind: 'tool', tool: 'read_file', action: 'loop-call-2' },
      request: { name: 'read_file', arguments: { path: 'README.md' } },
    })
    expect(pending.entries[0]).toMatchObject({
      kind: 'adopted',
      adoption: { name: 'reader', version: '1' },
    })
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toEqual([])
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(answers).toMatchObject([
      { inputs: [{ text: 'read the readme' }] },
      { ok: true, text: README },
    ])
    const replies = (await w.modelView()).filter(message => message.role === 'assistant')
    expect(replies.at(-1)?.blocks).toMatchObject([{ kind: 'text', text: `read: ${README}` }])
  })

  it('asks admission only for the request its record holds, and asks again by the record when admission could not answer', async () => {
    const reader: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('finish', 'read')
    }
    const w = await openLooped({ reader }, 'reader')
    const present = <T>(value: T | undefined): T => {
      if (value === undefined) throw new Error('a port the qualification reads is not assembled')
      return value
    }
    type Admit = Parameters<ActionAdmission<unknown>['admit']>[0]
    const seen: Record<string, unknown>[] = []
    async function observe(input: Admit) {
      const record = await recordOf(w)
      const qualifier = createAgentActionQualification({
        journal: present(w.ctx.get(agentJournalKey)),
        entries: present(w.ctx.get(agentJournalEntriesKey)),
        materials: present(w.ctx.get(agentMaterialsKey)),
        loops: present(w.ctx.get(agentLoopJournalKey)),
        toolRequests: w.toolRequestSource,
      })
      const other = JSON.stringify({ path: 'LICENSE' })
      seen.push({
        kinds: record.entries.map(entry => entry.kind),
        definition: record.definition,
        asked: await qualifier.qualify(input),
        other: await qualifier.qualify({ ...input, effectiveArguments: other }),
      })
    }
    w.admission.once(async input => {
      await observe(input)
      return { ok: { kind: 'unavailable', diagnostic: 'the policy is not readable now' } }
    })
    w.admission.once(async input => {
      await observe(input)
      return { ok: { kind: 'allow', evidence: testEvidence('admission/loop-call-2') } }
    })
    await w.createSession('loop-asked')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(seen).toHaveLength(2)
    for (const at of seen) {
      expect(at['kinds']).toEqual([
        'adopted',
        'agent-pass',
        'agent-passed',
        'taken',
        'fed',
        'asked',
        'agent-pass',
        'agent-passed',
      ])
      expect(at['asked']).toMatchObject({
        ok: { version: 1, agentDefinition: at['definition'], request: { action: 'loop-call-2' } },
      })
      expect(at['other']).toEqual({ failure: { kind: 'denied', action: 'qualify-action' } })
    }
  })

  it('asks the model on the session history: its reply enters history and the decider hears its text', async () => {
    const heard: LoopData[] = []
    const talker: LoopScript = async call => {
      heard.splice(0)
      await call('take')
      heard.push(await call('model'))
      return call('finish')
    }
    const w = await openLooped({ talker }, 'talker', () => ({
      parts: [replyText('hello', 'hello back')],
      reason: 'stop',
    }))
    await w.createSession('loop-talker')
    await w.runRound(1, 'hello there', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toHaveLength(1)
    expect(heard).toEqual([{ ok: true, text: 'hello back', actions: [] }])
    const view = await w.modelView()
    expect(view.map(message => message.role).slice(-2)).toEqual(['user', 'assistant'])
    expect(view.at(-1)?.blocks).toMatchObject([{ kind: 'text', text: 'hello back' }])
  })

  it('acts the action the model proposed: the tool message pairs it in history and the model hears it next', async () => {
    type Reply = Readonly<{ text: string; actions: readonly Readonly<{ id: string }>[] }>
    const heard: LoopData[] = []
    const worker: LoopScript = async call => {
      heard.splice(0)
      await call('take')
      let reply = (await call('model')) as Reply
      heard.push(reply)
      while (reply.actions.length > 0) {
        for (const action of reply.actions) heard.push(await call('act', action))
        reply = (await call('model')) as Reply
        heard.push(reply)
      }
      return call('finish')
    }
    let asked = 0
    const w = await openLooped({ worker }, 'worker', () => {
      asked += 1
      return asked === 1
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'the readme says hello')], reason: 'stop' }
    })
    await w.createSession('loop-worker')
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toHaveLength(2)
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(heard).toMatchObject([
      { ok: true, actions: [{ id: 'call-read', name: 'read_file' }] },
      { ok: true, text: README },
      { ok: true, text: 'the readme says hello', actions: [] },
    ])
    const view = await w.modelView()
    expect(view.map(message => message.role).slice(-4)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ])
    expect(view.at(-3)?.blocks).toMatchObject([{ kind: 'tool_call', callId: 'call-read' }])
    expect(view.at(-2)?.blocks[0]).toMatchObject({ kind: 'tool_result', callId: 'call-read' })
  })

  it('a model call whose acceptance is not known is recognized by the original call, not asked again', async () => {
    const heard: LoopData[] = []
    const talker: LoopScript = async call => {
      heard.splice(0)
      await call('take')
      heard.push(await call('model'))
      return call('finish')
    }
    const admits: unknown[] = []
    const contacts: unknown[] = []
    const w = await openLooped(
      { talker },
      'talker',
      () => ({ parts: [replyText('late', 'it did arrive')], reason: 'stop', delayMs: 800 }),
      models => ({
        ...models,
        calls: {
          ...models.calls,
          async admit(input) {
            admits.push(await models.calls.admit(input))
            throw new Error('the answer of admission was lost on the way back')
          },
          async contact(input) {
            const answer = await models.calls.contact(input)
            contacts.push(answer)
            return answer
          },
        },
      }),
    )
    await w.createSession('loop-unknown')
    await w.runRound(1, 'are you there', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(admits).toHaveLength(1)
    expect(contacts[0]).toEqual({ ok: { kind: 'holding' } })
    expect(w.modelCalls).toHaveLength(1)
    expect(heard).toEqual([{ ok: true, text: 'it did arrive', actions: [] }])
  })

  it('runs before_action ahead of admission: a tenant extension that vetoes blocks the call, admission is not asked and the tool does not run', async () => {
    const heard: LoopData[] = []
    const reader: LoopScript = async call => {
      heard.splice(0)
      await call('take')
      heard.push(await call('tool', { name: 'read_file', arguments: { path: 'README.md' } }))
      return call('finish')
    }
    const w = await openLooped({ reader }, 'reader', silent, undefined, enabledGuard)
    await guarded(w, () => ({ kind: 'veto', reason: 'not this file' }))
    await w.createSession('loop-guarded')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heard).toEqual([{ ok: false, blocked: 'extension', text: 'not this file' }])
    expect(w.admission.calls).toHaveLength(0)
    expect(w.tools.invoke.calls).toHaveLength(0)
  })

  it('admission judges the arguments a before_action member rewrote', async () => {
    const reader: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('finish')
    }
    const w = await openLooped({ reader }, 'reader', silent, undefined, enabledGuard)
    await guarded(w, input => ({
      kind: 'rewrite',
      subject: { ...(input.subject as object), effectiveArguments: '{"path":"LICENSE"}' },
    }))
    await w.createSession('loop-rewritten')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.admission.calls.map(call => call.effectiveArguments)).toEqual(['{"path":"LICENSE"}'])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('runs the members of a pass in chain order: the tenant member rewrites, the system member after it hears that and admission judges the rewrite', async () => {
    const reader: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('finish')
    }
    const WARDEN: LoopExtensionDeclaration = { ...GUARD, name: 'warden', power: 'observe' }
    const WARDEN_VERSION = { ...GUARD_VERSION, name: 'warden', digest: 'test:warden' }
    const heardEarlier: unknown[] = []
    const system: NonNullable<W2Options['systemExtensions']> = {
      async read(input) {
        const members =
          input.position === 'before_action'
            ? [{ declaration: WARDEN, implementation: WARDEN_VERSION }]
            : []
        return succeed(members)
      },
      async resolve() {
        return succeed({
          implementation: WARDEN_VERSION,
          invoke: async (input: ExtensionInput) => {
            heardEarlier.push(input.earlier.map(item => item.output?.kind))
            return { kind: 'output' as const, value: { kind: 'observed' } }
          },
        })
      },
    }
    const w = await openLooped({ reader }, 'reader', silent, undefined, enabledGuard, system)
    await guarded(w, input => ({
      kind: 'rewrite',
      subject: { ...(input.subject as object), effectiveArguments: '{"path":"LICENSE"}' },
    }))
    await w.createSession('loop-ordered')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardEarlier.at(-1)).toEqual(['rewrite'])
    expect(w.admission.calls.map(call => call.effectiveArguments)).toEqual(['{"path":"LICENSE"}'])
  })

  it('a finish vetoed before_terminal is answered to the script, which goes on and finishes again', async () => {
    const heard: LoopData[] = []
    const closer: LoopScript = async call => {
      heard.splice(0)
      await call('take')
      heard.push(await call('finish', 'first try'))
      return call('finish', 'second try')
    }
    let asked = 0
    const atTerminal: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'before_terminal'
            ? [
                {
                  declaration: { ...GUARD, position: 'before_terminal' as const },
                  implementation: GUARD_VERSION,
                },
              ]
            : []
        return succeed({
          members,
          basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
        })
      },
    }
    const w = await openLooped({ closer }, 'closer', silent, undefined, atTerminal)
    await guarded(w, () => {
      asked += 1
      return asked === 1 ? { kind: 'veto', reason: 'not done yet' } : { kind: 'observed' }
    })
    await w.createSession('loop-closer')
    await w.runRound(1, 'wrap up', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heard).toMatchObject([{ veto: 'not done yet' }])
    const replies = (await w.modelView()).filter(message => message.role === 'assistant')
    expect(
      replies.map(message => message.blocks.map(block => (block as { text?: string }).text)),
    ).toEqual([['first try'], ['second try']])
  })

  it('a return vetoed before_terminal ends the execution failed, saying the loop did not take the veto', async () => {
    const returner: LoopScript = async call => {
      await call('take')
      return 'done'
    }
    const atTerminal: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'before_terminal'
            ? [
                {
                  declaration: { ...GUARD, position: 'before_terminal' as const },
                  implementation: GUARD_VERSION,
                },
              ]
            : []
        return succeed({
          members,
          basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
        })
      },
    }
    const w = await openLooped({ returner }, 'returner', silent, undefined, atTerminal)
    await guarded(w, () => ({ kind: 'veto', reason: 'not done yet' }))
    await w.createSession('loop-returner')
    await w.runRound(1, 'wrap up', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(JSON.stringify(await w.runEnd(ended.run))).toContain('did not take the veto')
  })

  it('stops at the call where a replay asks otherwise than the record holds', async () => {
    let runs = 0
    const drifting: LoopScript = async call => {
      runs += 1
      await call('take')
      const name = runs >= 3 ? 'list_files' : 'read_file'
      await call('tool', { name, arguments: { path: 'README.md' } })
      return call('finish', 'never reached on the record')
    }
    const w = await openLooped({ drifting }, 'drifting')
    await w.createSession('loop-drift')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toMatchObject({
      conclusion: 'fail',
      failure: { kind: 'node-failed', node: 'loop:drifting', category: 'invariant' },
    })
    expect(JSON.stringify(await w.runEnd(ended.run))).toContain(
      'call 2: the record has tool read_file, not tool list_files',
    )
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})
