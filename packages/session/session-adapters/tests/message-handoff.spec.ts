import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  decodeAgentExecutionId,
  decodeInputId,
  decodeActionId,
  decodeStepId,
  judgeEvidence,
  judgeHandoffPrepare,
  judgeInputOrigin,
  type AgentAccessCheck,
  type LoopRecordRead,
  type HandoffOutcome,
  type MessageHandoff,
  type PendingHandoff,
} from '@omne-harness/agent-contract'
import {
  AgentAccessCheckService,
  agentMessageHandoffKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { decodeModelCallId } from '@omne-harness/model-contract'
import type { CommitRejectReason, SessionDomainLookup } from '@omne-harness/sql-contract'
import { SessionDomainLookupService } from '@omne-harness/sql-contract/cordis'
import * as messageContract from '@omne-harness/message'
import { succeed } from '@omne-harness/operation-result'
import { assistantMessage, memoryOtherAccess } from '@omne-harness/session-contract/testing'
import {
  EXECUTION_RECORD_HANDLERS,
  EXECUTION_RECORD_PROTOCOL,
  decodePreadmissionRecord,
} from '@omne-harness/session-storage-sql/participants'
import { sessionScopeEvidence } from '../src/cordis/agent-drive.ts'
import { createSessionMessageHandoffPlugin } from '../src/cordis/message-handoff.ts'
import { encodeState } from '../src/cordis/durable-codec.ts'
import {
  evidence,
  instance,
  ok,
  operation,
  operationId,
  submitAcceptance,
} from './fixtures/common-journal.ts'
import { cordisScene, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const PROVIDER = {
  owner: '@omne-harness/session-adapters',
  name: 'session-message-handoff',
  revision: '1',
  digest: 'session-adapters:session-message-handoff/1',
}

const agentAccess = (s: SqlScene) => ({ principal: s.access.principal, tenant: s.access.tenant })

const scenes: SqlScene[] = []
const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  for (const s of scenes.splice(0)) await s.close()
})

async function provided(
  name: string,
  decision: 'allowed' | 'denied' = 'allowed',
  refuse?: CommitRejectReason,
  sessionDomains?: (s: SqlScene) => SessionDomainLookup['lookup'],
) {
  const s = await sqlScene(name)
  scenes.push(s)
  const commitReplies: unknown[] = []
  const commit = s.storage.commit.bind(s.storage)
  s.storage.commit = async request => {
    if (refuse !== undefined)
      return {
        kind: 'rejected_before_accept',
        identity: request.identity,
        reason: refuse,
        diagnostic: null,
      } as never
    const result = await commit(request)
    if (request.commands.length === 1 && request.commands[0]?.participant === 'execution-record')
      commitReplies.push(result)
    return result
  }
  const c = await cordisScene(s)
  disposers.push(() => c.dispose())
  const checked: string[] = []
  class AgentAccess extends AgentAccessCheckService<unknown> {
    readonly check: AgentAccessCheck<unknown>['check'] = input => {
      checked.push(input.operation)
      return Promise.resolve(
        decision === 'allowed'
          ? { kind: 'allowed', evidence: evidence(`agent-access/${input.operation}`) }
          : { kind: 'denied' },
      )
    }
  }
  await c.mount(AgentAccess)
  if (sessionDomains !== undefined) {
    const lookup = sessionDomains(s)
    class Sessions extends SessionDomainLookupService {
      readonly lookup = lookup
    }
    await c.mount(Sessions)
  }
  const fiber = await c.mount(
    createSessionMessageHandoffPlugin<string>({
      coordinator: async () => succeed(s.access.principal),
      principalIdentity: principal => `principal:${principal}`,
      provider: PROVIDER,
    }),
    s.combination,
  )
  const handoff = () => {
    const found = c.ctx.get(agentMessageHandoffKey)
    if (found === undefined) throw new Error('agentMessageHandoff is not provided')
    return found as MessageHandoff<string>
  }
  return { s, c, handoff, checked, fiber, commitReplies }
}

function largeText(): string {
  let text = ''
  for (let index = 0; ; index += 1) {
    const line = `candidate-${String(index).padStart(4, '0')} 中文 🚀 ${index * 7919} "quoted" \\slash\n\t`
    if (Buffer.byteLength(text + line) > 65536) break
    text += line
  }
  return text + 'x'.repeat(65536 - Buffer.byteLength(text))
}

const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

function rewriteOutcome(f: Awaited<ReturnType<typeof provided>>, outcome: unknown) {
  f.s.rewriteReads.current = (request, answer) => {
    if (request.handler !== EXECUTION_RECORD_HANDLERS.preadmission || answer.kind !== 'read')
      return answer
    const record = decodePreadmissionRecord(answer.output)
    if (record === null || record === 'malformed') throw new Error('no record to rewrite')
    return { ...answer, output: { ...record, outcome: encodeState(outcome) } }
  }
}

const lookupInput = (s: SqlScene, input: ReturnType<typeof submit>) => ({
  ...agentAccess(s),
  kind: 'input-entry' as const,
  execution: s.execution,
  operation: input.request.reference.entry,
  input: input.request.reference.input,
})

function invoke(
  s: SqlScene,
  scope = sessionScopeEvidence(s.tenantText(s.access.tenant), s.access.session),
) {
  const request = s.openInput.originals[0].outcome.request
  if (request.kind !== 'input') throw new Error('fixture: an external request')
  return {
    ...agentAccess(s),
    kind: 'invoke' as const,
    request,
    runtime: { ...s.openInput.runtime, scope },
  }
}

function submit(s: SqlScene, execution = s.execution) {
  const value = {
    id: ok(decodeInputId('input-2')),
    content: assistantMessage('second'),
    source: evidence('input-2-source'),
    priority: 'ordinary' as const,
  }
  const request = submitAcceptance(execution, operation('submit-2'), value).outcome.request
  if (request.kind !== 'input') throw new Error('fixture: an external request')
  return { ...agentAccess(s), kind: 'submit' as const, request }
}

async function recordOf(s: SqlScene, entry: string) {
  const read = await s.storage.read({
    domain: s.domain,
    handler: EXECUTION_RECORD_HANDLERS.preadmission,
    protocol: EXECUTION_RECORD_PROTOCOL,
    requestKey: `read-${entry}`,
    input: { tenant: s.tenantText(s.access.tenant), entry },
  })
  if (read.kind !== 'read') throw new Error('the preadmission record is not readable')
  return decodePreadmissionRecord(read.output)
}

const writes = (s: SqlScene) =>
  s.commits.filter(item => item.length === 1 && item[0] === 'execution-record').length

describe('where the preadmission records live', () => {
  it('with owner domains mounted, the record is read and written in the domain of its session', async () => {
    const asked: { tenant: string; session: string }[] = []
    const f = await provided('handoff-owner-domain', 'allowed', undefined, s => input => {
      asked.push({ tenant: input.tenant, session: input.session })
      return Promise.resolve({ kind: 'ready', domain: s.domain })
    })
    const input = invoke(f.s)
    ok(await f.handoff().prepare(input))
    const at = { tenant: f.s.tenantText(f.s.access.tenant), session: f.s.access.session }
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every(one => one.tenant === at.tenant && one.session === at.session)).toBe(true)
    expect(writes(f.s)).toBe(2)
  })

  it('a session with no domain of its own answers unavailable and writes nothing to the tenant domain', async () => {
    const f = await provided(
      'handoff-no-owner-domain',
      'allowed',
      undefined,
      () => () => Promise.resolve({ kind: 'unregistered' }),
    )
    const before = writes(f.s)
    expect(await f.handoff().prepare(invoke(f.s))).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'session-adapters/message-handoff',
        diagnostic: 'the session has no transaction domain',
      },
    })
    expect(writes(f.s)).toBe(before)
  })
})

describe('the invoke and submit branches', () => {
  it('stores one 64 KiB candidate and restores the complete outcome after provider replacement', async () => {
    const f = await provided('handoff-large')
    const original = submit(f.s)
    if (original.request.entry.kind !== 'submit') throw new Error('a submit entry is expected')
    const message = assistantMessage(largeText())
    const input = {
      ...original,
      request: {
        ...original.request,
        entry: {
          ...original.request.entry,
          value: { ...original.request.entry.value, content: message },
        },
      },
    }
    const first = ok(await f.handoff().prepare(input))
    const record = await recordOf(
      f.s,
      JSON.stringify([f.s.execution, input.request.reference.entry, input.request.reference.input]),
    )
    if (record === null || record === 'malformed') throw new Error('no record')
    console.info(
      'handoff-storage-bytes',
      JSON.stringify({
        candidateText: Buffer.byteLength(largeText()),
        intent: jsonBytes(record.intent),
        outcome: jsonBytes(record.outcome),
        commitReply: jsonBytes(f.commitReplies.at(-1)),
        publicOutcome: jsonBytes(first),
      }),
    )
    expect(first.request).toEqual(input.request)
    expect(first.decision).toEqual({
      kind: 'prepared',
      message,
      admission: evidence('agent-access/submit'),
    })
    expect(JSON.stringify([record.intent, record.outcome]).match(/candidate-0000/g)).toHaveLength(1)
    expect(record.outcome).toMatchObject({ format: 'intent-relative-v1' })
    expect(jsonBytes(record.outcome)).toBeLessThan(1024)
    await f.fiber.dispose()
    await f.c.mount(
      createSessionMessageHandoffPlugin<string>({
        coordinator: async () => succeed(f.s.access.principal),
        principalIdentity: principal => `principal:${principal}`,
        provider: { ...PROVIDER, revision: '2', digest: 'replacement' },
      }),
      f.s.combination,
    )
    const before = writes(f.s)
    expect(ok(await f.handoff().lookup(lookupInput(f.s, input)))).toEqual({
      kind: 'recorded',
      outcome: first,
    })
    expect(ok(await f.handoff().prepare(input))).toEqual(first)
    expect(writes(f.s)).toBe(before)
  })

  it('a repeated entry with changed content conflicts without a new write', async () => {
    const f = await provided('handoff-conflict')
    const input = submit(f.s)
    ok(await f.handoff().prepare(input))
    if (input.request.entry.kind !== 'submit') throw new Error('a submit entry is expected')
    const before = writes(f.s)
    expect(
      await f.handoff().prepare({
        ...input,
        request: {
          ...input.request,
          entry: {
            ...input.request.entry,
            value: {
              ...input.request.entry.value,
              content: assistantMessage('changed'),
            },
          },
        },
      }),
    ).toMatchObject({ failure: { kind: 'conflict' } })
    expect(writes(f.s)).toBe(before)
  })

  it('records the provider that fixes the outcome after an earlier provider saved the intent', async () => {
    const f = await provided('handoff-intent-provider')
    const input = submit(f.s)
    if (f.s.controls === null) throw new Error('the storage double is expected')
    f.s.controls.loseNextReply()
    expect(await f.handoff().prepare(input)).toMatchObject({ failure: { kind: 'unavailable' } })
    const record = await recordOf(
      f.s,
      JSON.stringify([f.s.execution, input.request.reference.entry, input.request.reference.input]),
    )
    if (record === null || record === 'malformed') throw new Error('the intent was not saved')
    expect(record.outcome).toBeNull()
    await f.fiber.dispose()
    const provider = { ...PROVIDER, revision: '2', digest: 'fixed-after-restart' }
    await f.c.mount(
      createSessionMessageHandoffPlugin<string>({
        coordinator: async () => succeed(f.s.access.principal),
        principalIdentity: principal => `principal:${principal}`,
        provider,
      }),
      f.s.combination,
    )
    const fixed = ok(await f.handoff().prepare(input))
    expect(fixed.provider).toEqual(provider)
    expect(fixed.qualification).toEqual(evidence('agent-access/submit'))
  })

  it('reads a legacy complete outcome without rewriting it', async () => {
    const f = await provided('handoff-legacy')
    const input = submit(f.s)
    const first = ok(await f.handoff().prepare(input))
    rewriteOutcome(f, { kind: first.decision.kind, outcome: first })
    const before = writes(f.s)
    expect(ok(await f.handoff().lookup(lookupInput(f.s, input)))).toEqual({
      kind: 'recorded',
      outcome: first,
    })
    expect(ok(await f.handoff().prepare(input))).toEqual(first)
    expect(writes(f.s)).toBe(before)
  })

  for (const field of ['request', 'origin', 'qualification', 'record', 'message'] as const)
    it(`refuses a legacy outcome whose ${field} differs from its intent without judging or writing`, async () => {
      const f = await provided(`handoff-legacy-damaged-${field}`)
      const input = submit(f.s)
      const judge = vi.spyOn(messageContract, 'judgeMessage')
      const first = ok(await f.handoff().prepare(input))
      expect(judge).toHaveBeenCalled()
      if (
        first.request.kind !== 'input' ||
        first.request.entry.kind !== 'submit' ||
        first.origin?.kind !== 'submit' ||
        first.decision.kind !== 'prepared'
      )
        throw new Error('a prepared submit outcome is expected')
      const damaged: HandoffOutcome = {
        ...first,
        ...{
          request: {
            request: {
              ...first.request,
              entry: {
                ...first.request.entry,
                value: {
                  ...first.request.entry.value,
                  content: assistantMessage('another request'),
                },
              },
            },
          },
          origin: { origin: { ...first.origin, executionBinding: evidence('another binding') } },
          qualification: { qualification: evidence('another qualification') },
          record: { record: evidence('another record') },
          message: {
            decision: { ...first.decision, message: assistantMessage('another message') },
          },
        }[field],
      }
      expect(judgeHandoffPrepare({ kind: 'submit', request: damaged.request })).toHaveProperty('ok')
      expect(judgeInputOrigin(damaged.origin)).toHaveProperty('ok')
      expect(judgeEvidence(damaged.qualification)).toHaveProperty('ok')
      expect(judgeEvidence(damaged.record)).toHaveProperty('ok')
      if (damaged.decision.kind !== 'prepared') throw new Error('a prepared decision is expected')
      expect(messageContract.judgeMessage(damaged.decision.message)).toHaveProperty('ok')
      rewriteOutcome(f, { kind: damaged.decision.kind, outcome: damaged })
      const before = writes(f.s)
      const refusal = {
        failure: {
          kind: 'unavailable',
          diagnostic: expect.stringContaining(
            field === 'message'
              ? 'the prepared preadmission outcome is malformed'
              : 'the preadmission outcome does not match its intent',
          ),
        },
      }
      judge.mockClear()
      expect(await f.handoff().lookup(lookupInput(f.s, input))).toMatchObject(refusal)
      expect(judge).not.toHaveBeenCalled()
      judge.mockRestore()
      expect(await f.handoff().prepare(input)).toMatchObject(refusal)
      expect(writes(f.s)).toBe(before)
    })

  it('does not interpret an explicit unknown format as a legacy outcome', async () => {
    const f = await provided('handoff-future-format')
    const input = submit(f.s)
    const first = ok(await f.handoff().prepare(input))
    rewriteOutcome(f, { format: 'future-v2', kind: first.decision.kind, outcome: first })
    const before = writes(f.s)
    expect(await f.handoff().lookup(lookupInput(f.s, input))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(await f.handoff().prepare(input)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(writes(f.s)).toBe(before)
  })

  for (const format of ['legacy', 'intent-relative-v1'] as const)
    it(`restores a fixed ${format} rejection with its original reason and evidence`, async () => {
      const f = await provided(`handoff-fixed-rejection-${format}`)
      const input = submit(f.s)
      const first = ok(await f.handoff().prepare(input))
      const decision: HandoffOutcome['decision'] = {
        kind: 'rejected',
        reason: 'the original rejection 中文 🚫',
        evidence: evidence('original-rejection'),
      }
      rewriteOutcome(
        f,
        format === 'legacy'
          ? { kind: 'rejected', outcome: { ...first, decision } }
          : { kind: decision.kind, format, provider: first.provider, decision },
      )
      const before = writes(f.s)
      expect(ok(await f.handoff().lookup(lookupInput(f.s, input)))).toEqual({
        kind: 'recorded',
        outcome: { ...first, decision },
      })
      expect(ok(await f.handoff().prepare(input))).toEqual({ ...first, decision })
      expect(writes(f.s)).toBe(before)
    })

  for (const outcome of [
    { format: 'future-v2', outcome: {} },
    {
      kind: 'prepared',
      format: 'intent-relative-v1',
      provider: PROVIDER,
      decision: { kind: 'prepared' },
    },
    {
      kind: 'rejected',
      format: 'intent-relative-v1',
      provider: {},
      decision: { kind: 'rejected', reason: 'bad', evidence: evidence('bad') },
    },
    { kind: 'prepared', outcome: false },
  ])
    it(`refuses an unknown or malformed outcome ${JSON.stringify(outcome)}`, async () => {
      const f = await provided('handoff-malformed')
      const input = submit(f.s)
      ok(await f.handoff().prepare(input))
      rewriteOutcome(f, outcome)
      const before = writes(f.s)
      expect(await f.handoff().lookup(lookupInput(f.s, input))).toMatchObject({
        failure: { kind: 'unavailable' },
      })
      expect(await f.handoff().prepare(input)).toMatchObject({ failure: { kind: 'unavailable' } })
      expect(writes(f.s)).toBe(before)
    })

  it('invoke: the intent is saved with the request, origin, principal, basis and adoption, then the prepared outcome', async () => {
    const f = await provided('handoff-invoke')
    const input = invoke(f.s)
    const outcome = ok(await f.handoff().prepare(input))
    expect(outcome.decision).toEqual({
      kind: 'prepared',
      message: input.request.entry.kind === 'invoke' ? input.request.entry.initial.content : null,
      admission: evidence('agent-access/invoke'),
    })
    expect(outcome.origin).toEqual({ kind: 'invoke', ...input.runtime })
    expect(outcome.provider).toEqual(PROVIDER)
    const record = await recordOf(
      f.s,
      JSON.stringify([f.s.execution, input.request.reference.entry, input.request.reference.input]),
    )
    if (record === null || record === 'malformed') throw new Error('no record')
    expect(record.session).toBe(f.s.access.session)
    expect(record.intent).toMatchObject({
      principal: `principal:${f.s.access.principal}`,
    })
    expect(record.outcome).not.toBeNull()
    expect(f.checked).toEqual(['invoke'])
  })

  it.each([
    [
      'command_limit',
      { kind: 'invalid', field: 'storage', reason: 'command_limit', disclosed: 'command_limit' },
    ],
    ['combination_unregistered', { kind: 'unsupported' }],
  ] as const)(
    'a preadmission write the storage refuses for the definite reason %s is a definite failure',
    async (reason, failure) => {
      const f = await provided(`handoff-refused-${reason}`, 'allowed', reason)
      expect(await f.handoff().prepare(invoke(f.s))).toEqual({ failure })
    },
  )

  it('a preadmission write the storage refuses for a temporary reason is unavailable and names it', async () => {
    const f = await provided('handoff-refused-queue-full', 'allowed', 'queue_full')
    expect(await f.handoff().prepare(invoke(f.s))).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('queue_full') },
    })
  })

  it('each input an invoke carries has its own outcome, and each is recalled by its own reference', async () => {
    const f = await provided('handoff-batch')
    const first = invoke(f.s)
    if (first.request.entry.kind !== 'invoke') throw new Error('an invoke entry is expected')
    const other = ok(decodeInputId('input-other'))
    const second = {
      ...first,
      request: {
        ...first.request,
        reference: { ...first.request.reference, input: other },
        entry: {
          ...first.request.entry,
          initial: {
            ...first.request.entry.initial,
            id: other,
            content: assistantMessage('the other input of the batch'),
          },
        },
        source: { kind: 'external-input' as const, input: other },
      },
    }
    const outcomes = [ok(await f.handoff().prepare(first)), ok(await f.handoff().prepare(second))]
    expect(outcomes.map(outcome => outcome.decision.kind)).toEqual(['prepared', 'prepared'])
    expect(outcomes[1]?.request).toEqual(second.request)
    const before = writes(f.s)
    expect(ok(await f.handoff().prepare(first))).toEqual(outcomes[0])
    expect(ok(await f.handoff().prepare(second))).toEqual(outcomes[1])
    expect(writes(f.s)).toBe(before)
    for (const [at, input] of [first, second].entries())
      expect(
        ok(
          await f.handoff().lookup({
            ...agentAccess(f.s),
            kind: 'input-entry',
            execution: f.s.execution,
            operation: input.request.reference.entry,
            input: input.request.reference.input,
          }),
        ),
      ).toEqual({ kind: 'recorded', outcome: outcomes[at] })
  })

  it('the same Ki again recalls the original H and outcome, and writes nothing', async () => {
    const f = await provided('handoff-recall')
    const first = ok(await f.handoff().prepare(invoke(f.s)))
    const before = writes(f.s)
    expect(ok(await f.handoff().prepare(invoke(f.s)))).toEqual(first)
    expect(writes(f.s)).toBe(before)
  })

  it('a later call through another instance recalls the original origin; it does not rewrite it', async () => {
    const f = await provided('handoff-origin')
    const first = ok(await f.handoff().prepare(invoke(f.s)))
    const later = invoke(f.s)
    const moved = { ...later, runtime: { ...later.runtime, instance: instance('instance-2') } }
    expect(ok(await f.handoff().prepare(moved))).toEqual(first)
    expect(first.origin).toMatchObject({ kind: 'invoke', instance: later.runtime.instance })
  })

  it('a forged scope and the scope of another tenant are denied, and nothing is written', async () => {
    const f = await provided('handoff-forged')
    const other = memoryOtherAccess('handoff-forged')
    const foreign = sessionScopeEvidence(f.s.tenantText(other.tenant), f.s.access.session)
    const forged = {
      ...sessionScopeEvidence(f.s.tenantText(f.s.access.tenant), f.s.access.session),
      digest: '0'.repeat(64),
    }
    for (const scope of [foreign, forged])
      expect(await f.handoff().prepare(invoke(f.s, scope))).toEqual({
        failure: { kind: 'denied', action: 'invoke' },
      })
    expect(writes(f.s)).toBe(0)
  })

  it('submit binds the original execution by the execution index; an execution of no Run is denied', async () => {
    const f = await provided('handoff-submit')
    const outcome = ok(await f.handoff().prepare(submit(f.s)))
    expect(outcome.decision.kind).toBe('prepared')
    expect(outcome.origin).toMatchObject({ kind: 'submit', delivery: { kind: 'durable-view' } })
    const before = writes(f.s)
    const never = ok(decodeAgentExecutionId('run_never/execution'))
    expect(await f.handoff().prepare(submit(f.s, never))).toEqual({
      failure: { kind: 'denied', action: 'submit' },
    })
    expect(writes(f.s)).toBe(before)
  })

  for (const branch of ['invoke', 'submit'] as const)
    it(`${branch}: an execution the index holds but no active Run holds is denied, and nothing is written`, async () => {
      const f = await provided(`handoff-ended-${branch}`)
      const snapshot = ok(await f.s.port.readWork(f.s.sessionAccess))
      if (snapshot.run.kind !== 'active') throw new Error('fixture: an active Run is expected')
      ok(
        await f.s.port.commit({
          access: f.s.sessionAccess,
          command: {
            kind: 'control',
            input: {
              tenant: f.s.access.tenant,
              session: f.s.access.session,
              operation: operationId('cancel-run'),
              intent: { kind: 'cancel-run', run: snapshot.run.run, urgency: 'force' },
            },
          },
          guards: [],
        }),
      )
      expect(ok(await f.s.port.readWork(f.s.sessionAccess)).run.kind).toBe('terminal')
      const before = writes(f.s)
      expect(await f.handoff().prepare(branch === 'invoke' ? invoke(f.s) : submit(f.s))).toEqual({
        failure: { kind: 'denied', action: branch },
      })
      expect(f.checked).toEqual([])
      expect(writes(f.s)).toBe(before)
    })

  it('a qualification that is denied answers denied and writes nothing', async () => {
    const f = await provided('handoff-denied', 'denied')
    expect(await f.handoff().prepare(invoke(f.s))).toEqual({
      failure: { kind: 'denied', action: 'invoke' },
    })
    expect(writes(f.s)).toBe(0)
  })

  it('a malformed candidate is invalid, and nothing is written', async () => {
    const f = await provided('handoff-rejected')
    const input = submit(f.s)
    const bad = {
      ...input,
      request: {
        ...input.request,
        entry:
          input.request.entry.kind === 'submit'
            ? {
                ...input.request.entry,
                value: { ...input.request.entry.value, content: { role: 'assistant' } as never },
              }
            : input.request.entry,
      },
    }
    expect(await f.handoff().prepare(bad)).toMatchObject({ failure: { kind: 'invalid' } })
    expect(writes(f.s)).toBe(0)
  })
})

describe('the execution branch', () => {
  async function prepared(name: string) {
    const f = await provided(name)
    const opened = ok(await f.c.ports().loopJournal.openLoop(f.s.openInput))
    const ports = f.c.ports()
    const loaded = ok(
      await ports.loopJournal.loadLoop({ ...agentAccess(f.s), execution: f.s.execution }),
    )
    const request = replyRequest(f.s, loaded, 'reply-01')
    ok(
      await ports.loopJournal.appendLoop({
        ...agentAccess(f.s),
        execution: f.s.execution,
        operation: operation('prepare-h'),
        authority: opened.authority,
        expected: loaded.revision,
        append: [],
        events: [],
        effects: [],
        caller: { kind: 'none' },
        handoff: { kind: 'prepare', request },
      }),
    )
    return { ...f, request, advance: opened.authority }
  }

  it('the P of the Journal with the current advance is prepared, and the same call recalls it', async () => {
    const f = await prepared('handoff-p')
    const input = {
      ...agentAccess(f.s),
      kind: 'execution' as const,
      request: f.request,
      advance: f.advance,
    }
    const outcome = ok(await f.handoff().prepare(input))
    expect(outcome.decision).toMatchObject({ kind: 'prepared', message: f.request.candidate })
    expect(outcome.origin).toBeNull()
    expect(f.checked).toEqual([])
    expect(ok(await f.handoff().prepare(input))).toEqual(outcome)
  })

  it('a superseded advance is stale-advance before the outcome, and the fixed outcome is recalled before the advance afterwards', async () => {
    const f = await prepared('handoff-stale')
    const stale = { ...f.advance, executionAttachment: 'attachment-superseded' as never }
    const input = {
      ...agentAccess(f.s),
      kind: 'execution' as const,
      request: f.request,
      advance: stale,
    }
    const before = writes(f.s)
    expect(await f.handoff().prepare(input)).toEqual({ failure: { kind: 'stale-advance' } })
    expect(writes(f.s)).toBe(before)
    const fixed = ok(await f.handoff().prepare({ ...input, advance: f.advance }))
    expect(ok(await f.handoff().prepare(input))).toEqual(fixed)
  })

  it('a request that is not the P the Journal saved is invalid', async () => {
    const f = await prepared('handoff-not-p')
    const input = {
      ...agentAccess(f.s),
      kind: 'execution' as const,
      request: { ...f.request, candidate: assistantMessage('another candidate') },
      advance: f.advance,
    }
    expect(await f.handoff().prepare(input)).toMatchObject({
      failure: { kind: 'invalid', field: 'request' },
    })
  })
})

describe('lookup', () => {
  it('reads the recorded outcome, answers unknown for an entry it never saw, and writes nothing', async () => {
    const f = await provided('handoff-lookup')
    const input = invoke(f.s)
    const outcome = ok(await f.handoff().prepare(input))
    const before = writes(f.s)
    expect(
      ok(
        await f.handoff().lookup({
          ...agentAccess(f.s),
          kind: 'input-entry',
          execution: f.s.execution,
          operation: input.request.reference.entry,
          input: input.request.reference.input,
        }),
      ),
    ).toEqual({ kind: 'recorded', outcome })
    expect(
      ok(
        await f.handoff().lookup({
          ...agentAccess(f.s),
          kind: 'input-entry',
          execution: f.s.execution,
          operation: operation('never'),
          input: input.request.reference.input,
        }),
      ),
    ).toEqual({ kind: 'unknown', original: null })
    expect(writes(f.s)).toBe(before)
  })

  it('another tenant does not read the record of the same Ki', async () => {
    const f = await provided('handoff-other')
    const input = invoke(f.s)
    ok(await f.handoff().prepare(input))
    const other = memoryOtherAccess('handoff-other')
    const answer = await f.handoff().lookup({
      principal: other.principal,
      tenant: other.tenant,
      kind: 'input-entry',
      execution: f.s.execution,
      operation: input.request.reference.entry,
      input: input.request.reference.input,
    })
    expect('ok' in answer && answer.ok.kind === 'recorded').toBe(false)
  })
})

const STEP = ok(decodeStepId('loop-step-2'))

function replyRequest(s: SqlScene, snapshot: LoopRecordRead, name: string): PendingHandoff {
  const call = ok(decodeModelCallId(`mcall_${'0'.repeat(20)}${name.slice(-2).padStart(2, '0')}`))
  return {
    kind: 'execution',
    reference: { kind: 'execution', execution: s.execution, operation: operation(name) },
    predecessor: snapshot.revision,
    position: { step: STEP, node: 'loop', slot: 'reply' },
    source: {
      kind: 'model-reply',
      step: STEP,
      action: ok(decodeActionId(`action-${name}`)),
      call,
      result: {
        producer: { kind: 'model', call },
        version: 'v1',
        delivery: null,
        source: evidence(`result/${name}`),
      },
    },
    candidate: assistantMessage(`reply ${name}`),
    originalAdvance: snapshot.executionAttachment ?? (null as never),
    predecessorHandoff: null,
  }
}
