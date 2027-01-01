import { describe, expect, it } from 'vitest'
import {
  decodeFormSecretRef,
  type CommandResult,
  type InvalidateWait,
  type RegisterRequest,
} from '@omne-harness/human-intervention'
import { hitlCommandBinding } from '@omne-harness/human-intervention-local'
import { hitlBackgroundWait, hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { ASKS_A_PERSON, PERSON_CALL_CONSUMER } from '../../../src/rows/tool-runtime/person-call.ts'
import { inProcessPrincipalAuthority, standingPrincipalRef } from '@omne-harness/identity'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { succeed } from '@omne-harness/operation-result'
import { createSchemaProvider, validate } from '@omne-harness/schema-provider'
import { canonicalDigest } from '@omne-harness/tool'
import {
  readSecretReference,
  type ToolCallId,
  type ToolOperationId,
  type ToolWaitId,
} from '@omne-harness/tool-contract'
import { testingTenant } from '@omne-harness/tool-contract/testing'
import { hitlCardAudience, hitlEntryRef } from '../../../src/entry/hitl-entry-principals.ts'
import { createToolHitlBridge } from '../../../src/rows/tool-hitl/bridge.ts'
import type { ToolHitlHost } from '../../../src/rows/tool-hitl/host.ts'
import type { HitlAudience } from '../../../src/rows/tool-hitl/holder.ts'
import { SESSION_WORK_COMPONENT } from '../../../src/rows/tool-runtime/session-work.ts'

const tenant = testingTenant(`org_${'1'.repeat(26)}`, `acc_${'2'.repeat(26)}`)
const authority = inProcessPrincipalAuthority()
const unwrap = <T>(value: { ok: T } | { failure: unknown }): T => {
  if ('failure' in value) throw new Error(JSON.stringify(value.failure))
  return value.ok
}
const issue = (component: string, work: Readonly<{ owner: string; work: string }>) =>
  unwrap(
    authority.issuer.issueActingForTenant({
      actor: unwrap(authority.issuer.issueSystem({ component })),
      tenant,
      work,
    }),
  )
const caller = issue(SESSION_WORK_COMPONENT, { owner: 'session', work: 'session-1' })
const registrar = issue('toolDecisions', { owner: 'harness.tool-decisions', work: 'ask' })
const reader = 'principal/1/reader'

const call = 'call-1' as ToolCallId
const wait = 'call-1/start/1/wait' as ToolWaitId
const duty = `${wait}/ensure` as ToolOperationId
const undo = `${wait}/invalidate` as ToolOperationId
const evidence = (record: string) => ({
  owner: 'test',
  record,
  revision: '1',
  digest: `sha256:${record}`,
})
const terminal = evidence('terminal')
const card = {
  cardId: 'q1',
  kind: 'question',
  title: 'Which port?',
  description: 'Pick one.',
  options: [
    { id: 'o1', label: '8081', description: 'Free.' },
    { id: 'o2', label: '3000', description: 'Default.' },
  ],
  declineConsequence: '跳过此题，不作答',
}
const ORIGINAL = JSON.stringify({ questions: [card] })
const requestEvidence = { ...evidence('request'), digest: canonicalDigest(ORIGINAL) }

type Registered = Extract<CommandResult<'registerRequest'>, { kind: 'registered' }>

function world(
  options: Readonly<{
    kept?: string | null
    contract?: unknown
    layer?: 'official' | 'tenant'
    digest?: string
    audience?: HitlAudience | undefined
    register?: CommandResult<'registerRequest'>
    prepared?: unknown
    cards?: readonly unknown[]
    consume?: (command: { decisionRef: unknown }) => unknown
    closed?: 'cancelled' | 'terminal' | 'continued' | null
    tool?: string
    original?: string
    consumer?: Readonly<Record<string, string>>
    attendance?: 'attended' | 'unattended'
  }> = {},
) {
  const original = options.original ?? ORIGINAL
  const asked = { ...requestEvidence, digest: options.digest ?? canonicalDigest(original) }
  const calls = {
    prepared: [] as unknown[],
    registered: [] as RegisterRequest[],
    bound: [] as Record<string, unknown>[],
    consumed: [] as Record<string, unknown>[],
    invalidated: [] as Record<string, unknown>[],
    acknowledged: [] as Record<string, unknown>[],
    operations: [] as unknown[],
  }
  const operationRef = {
    tenantRef: 't',
    actorRef: standingPrincipalRef(registrar),
    operationId: 'x',
  }
  const answer = (options.register ?? {
    kind: 'registered',
    operationRef,
    requestRef: { tenantRef: 't', requestId: 'request-1' },
    revision: '0',
    cards: [{ request: { tenantRef: 't', requestId: 'request-1' }, cardId: 'q1' }],
  }) as CommandResult<'registerRequest'>
  let inspected: unknown = { kind: 'unknown', operationRef }
  let invalidation: unknown = { kind: 'invalidated', affected: 1, revision: '3', operationRef }
  const request = {
    ref: { tenantRef: 't', requestId: 'request-1' },
    revision: '1',
    cards: options.cards ?? [{ ref: cardRef('q1'), kind: 'pending' }],
  }
  const application = {
    registerRequest: async (_access: unknown, command: RegisterRequest) => {
      calls.registered.push(command)
      return answer
    },
    getOperation: async (_access: unknown, query: unknown) => {
      calls.operations.push(query)
      return inspected
    },
    getRequest: async () => ({ kind: 'found', request }),
    bindReceiver: async (_access: unknown, command: Record<string, unknown>) => {
      calls.bound.push(command)
      return { kind: 'bound', receiverGeneration: '1', operationRef }
    },
    consumeDecision: async (_access: unknown, command: Record<string, unknown>) => {
      calls.consumed.push(command)
      return (
        options.consume?.(command as { decisionRef: unknown }) ?? {
          kind: 'accepted',
          operationRef,
          receipt: { decision: command['decisionRef'], outcome: 'accepted' },
        }
      )
    },
    acknowledgeDelivery: async (_access: unknown, command: Record<string, unknown>) => {
      calls.acknowledged.push(command)
      return { kind: 'acknowledged', operationRef }
    },
    invalidateWait: async (_access: unknown, command: Record<string, unknown>) => {
      calls.invalidated.push(command)
      return invalidation
    },
  }
  const host = {
    tenant: async () => ({ kind: 'ready', tenant: { domain: {}, application, destination: {} } }),
    prepare: async (_at: unknown, command: unknown) => {
      calls.prepared.push(command)
      return options.prepared ?? { kind: 'committed' }
    },
  } as unknown as ToolHitlHost
  const bridge = createToolHitlBridge({
    host: () => host,
    audience: () =>
      'audience' in options
        ? options.audience
        : () => ({ readers: [reader], responders: [reader] }),
    registrar: () => registrar,
    recoveryOf: async () =>
      succeed({
        request: {
          consumer: options.consumer ?? {
            owner: 'agent',
            work: 'exec-1',
            position: 'a1',
            purpose: 'action',
          },
          availability: {
            kind: 'available',
            definition: { name: options.tool ?? 'Ask' },
            layer: { kind: options.layer ?? 'official' },
          },
        },
        waitRequest: options.kept === null ? null : { wait, request: options.kept ?? original },
        waits: [
          {
            intent: {
              kind: 'ask',
              wait,
              request: asked,
              schemas: { contract: options.contract ?? hitlDecisionWait.adoption },
            },
            ...(options.closed === null
              ? { phase: 'open' }
              : { phase: 'closed', cause: options.closed ?? 'cancelled' }),
          },
        ],
        tasks: [
          {
            kind: 'wait-registration',
            action: 'ensure',
            operation: duty,
            wait,
            evidence: asked,
          },
          {
            kind: 'wait-registration',
            action: 'invalidate',
            operation: undo,
            wait,
            evidence: terminal,
          },
        ],
      } as never),
    readWork: async () =>
      succeed({
        run: { kind: 'active', run: 'run-1', execution: { execution: 'exec-1' } },
        ...(options.attendance === undefined ? {} : { attendance: options.attendance }),
      } as never),
  })
  const access = { principal: caller, tenant, call, operation: duty }
  return {
    bridge,
    calls,
    answer,
    ensure: () => bridge.ensure({ ...access, wait, request: asked }),
    inspect: (value: unknown, operation: ToolOperationId = duty) => {
      inspected = value
      return bridge.inspectOperation({ ...access, operation })
    },
    committed: () => {
      inspected = { kind: 'committed', method: 'registerRequest', result: answer }
    },
    request,
    invalidating: (value: unknown) => {
      invalidation = value
    },
    access,
  }
}

const cardRef = (cardId: string) => ({
  request: { tenantRef: 't', requestId: 'request-1' },
  cardId,
})
const decided = (cardId: string, reply: unknown, operationId = cardId) => ({
  ref: cardRef(cardId),
  kind: 'decided',
  decision: {
    ref: {
      card: cardRef(cardId),
      decisionId: `decision-${cardId}`,
      submission: { operationId },
    },
    reply,
    basisRef: 'basis',
    commitReceipt: 'commit',
  },
})
const plain = (value: JsonValue): unknown => JSON.parse(writeJsonText(value))
const schemas = createSchemaProvider({
  maxSnapshots: 4,
  maxConstructDepth: 16,
  maxConstructNodes: 512,
  failureBackoffMs: 0,
  maxAttempts: 1,
})
const ANSWER_READ_LIMITS = {
  maxBytes: 65536,
  maxDepth: 8,
  maxItems: 1024,
  maxMembers: 16,
  maxStringLength: 8192,
  maxNumberLength: 32,
}

describe('the Tool decision owner over HITL', () => {
  it('registers the kept batch under a tool origin of the call, its session and its Run', async () => {
    const w = world()
    const answer = unwrap(await w.ensure())
    expect(answer).toMatchObject({ record: 'hitl-request/request-1', revision: '0' })
    expect(w.calls.registered).toHaveLength(1)
    const registered = w.calls.registered[0]
    expect(registered?.origin).toMatchObject({
      kind: 'tool',
      toolCallRef: call,
      sessionRef: 'session-1',
      runRef: 'run-1',
      wait: { owner: 'tool', waitId: wait },
    })
    expect(registered?.questions).toEqual([card])
    expect(registered?.displayContext).toBe('Ask')
    expect(w.calls.prepared).toMatchObject([
      {
        kind: 'prepare',
        preparation: {
          registration: registered,
          readers: [standingPrincipalRef(registrar), reader],
          responders: [reader],
        },
      },
    ])
    unwrap(await w.ensure())
    expect(w.calls.registered[1]).toEqual(registered)
    expect(w.calls.prepared[1]).toEqual(w.calls.prepared[0])
  })

  it('keeps that a card may be answered outside where the tool came with the deployment, and drops it where a tenant brought it', async () => {
    const original = JSON.stringify({ questions: [{ ...card, answerableOutside: true }] })
    const ofDeployment = world({ original })
    unwrap(await ofDeployment.ensure())
    expect(ofDeployment.calls.registered[0]?.questions).toEqual([
      { ...card, answerableOutside: true },
    ])
    const ofTenant = world({ original, layer: 'tenant', tool: 'TheirAsk' })
    unwrap(await ofTenant.ensure())
    expect(ofTenant.calls.registered[0]?.questions).toEqual([card])
  })

  it('takes a wait registered under the revision of its contract before this one', async () => {
    const before = {
      ...hitlDecisionWait.adoption,
      revision: '4',
      digest: 'sha256:e2f694783f6cd20f5c6811b15ffe77d83cb821ae5167998e728d5bda2e98ade5',
    }
    const w = world({ contract: before })
    unwrap(await w.ensure())
    expect(w.calls.registered[0]?.questions).toEqual([card])
  })

  it('registers one that waits in the background under its session alone, so it outlives the Run', async () => {
    const w = world({ contract: hitlBackgroundWait.adoption, tool: 'LongRun' })
    unwrap(await w.ensure())
    const origin = w.calls.registered[0]?.origin
    expect(origin).toMatchObject({ kind: 'tool', toolCallRef: call, sessionRef: 'session-1' })
    expect(origin).not.toHaveProperty('runRef')
    w.committed()
    expect(unwrap(await w.bridge.inspect({ ...w.access, wait }))).toMatchObject({ decision: null })
  })

  it('leaves no card in the background of a session that nobody attends', async () => {
    const w = world({ contract: hitlBackgroundWait.adoption, attendance: 'unattended' })
    expect(await w.ensure()).toMatchObject({
      failure: { kind: 'unsupported', reason: 'nobody attends this session' },
    })
    expect([w.calls.prepared, w.calls.registered]).toEqual([[], []])
  })

  it('with the release audience the tenant entry principal reads and answers, the registrar only reads', async () => {
    const given: unknown[] = []
    const w = world({
      audience: input => {
        given.push(input)
        return hitlCardAudience(input)
      },
    })
    unwrap(await w.ensure())
    expect(given).toEqual([{ tenant, origin: w.calls.registered[0]?.origin }])
    expect(w.calls.prepared).toMatchObject([
      {
        preparation: {
          readers: [standingPrincipalRef(registrar), hitlEntryRef(tenant)],
          responders: [hitlEntryRef(tenant)],
        },
      },
    ])
  })

  it('refuses a kept request that the request evidence of the wait does not bind, or a call that keeps none, without writing to HITL', async () => {
    for (const kept of [JSON.stringify({ questions: [] }), null]) {
      const w = world({ kept })
      expect(await w.ensure()).toMatchObject({ failure: { kind: 'invalid', field: 'request' } })
      expect(w.calls.prepared).toEqual([])
      expect(w.calls.registered).toEqual([])
    }
  })

  it('refuses the decision a call of a person asks for partway through: not done now, no card (806)', async () => {
    const person = { ...PERSON_CALL_CONSUMER, work: 'acc', position: 'p1' }
    const w = world({ consumer: person })
    expect(await w.ensure()).toEqual({
      failure: { kind: 'unsupported', adoption: hitlDecisionWait.adoption, reason: ASKS_A_PERSON },
    })
    expect([w.calls.prepared, w.calls.registered]).toEqual([[], []])
  })

  it('refuses an ask wait under another contract, without writing to HITL', async () => {
    const w = world({ contract: { ...hitlDecisionWait.adoption, owner: 'another-tool' } })
    expect(await w.ensure()).toMatchObject({ failure: { kind: 'invalid', field: 'wait' } })
    expect(w.calls.prepared).toEqual([])
    expect(w.calls.registered).toEqual([])
  })

  it('refuses a kept request that is not a decision request, without writing to HITL', async () => {
    for (const kept of [
      JSON.stringify({ questions: [{ ...card, kind: 'extension' }] }),
      JSON.stringify({ questions: [card], extra: 1 }),
      '{not json',
    ]) {
      const w = world({ kept, digest: canonicalDigest(kept) })
      expect(await w.ensure()).toMatchObject({ failure: { kind: 'invalid', field: 'request' } })
      expect(w.calls.registered).toEqual([])
    }
  })

  it('answers unavailable while no audience is installed, without writing to HITL', async () => {
    const w = world({ audience: undefined })
    expect(await w.ensure()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(w.calls.prepared).toEqual([])
  })

  it('reads a rejection by the original work guard as a definite conflict', async () => {
    const w = world({
      register: {
        kind: 'conflict',
        reason: 'guard-rejected',
        operationRef: { tenantRef: 't', actorRef: 'a', operationId: 'x' },
      } as never,
    })
    expect(await w.ensure()).toMatchObject({ failure: { kind: 'conflict', operation: duty } })
  })

  it.each([
    [{ kind: 'unknown', diagnostic: 'worker exited' }, 'worker exited'],
    [
      { kind: 'rejected_before_accept', reason: 'queue_full', diagnostic: 'domain queue_full' },
      'domain queue_full',
    ],
    [{ kind: 'rejected_before_accept', reason: 'domain_quarantined' }, 'domain_quarantined'],
  ])(
    'asks again later, with the reason, when the storage did not settle the preparation: %o',
    async (prepared, said) => {
      const w = world({ prepared })
      expect(await w.ensure()).toMatchObject({
        failure: { kind: 'unavailable', diagnostic: `the HITL preparation: ${said}` },
      })
      expect(w.calls.registered).toEqual([])
    },
  )

  it('refuses a request the storage will never take the preparation of, with the reason', async () => {
    const said = 'command_limit: maxCommandBytes 9 > 8'
    const w = world({
      prepared: { kind: 'rejected_before_accept', reason: 'command_limit', diagnostic: said },
    })
    expect(await w.ensure()).toMatchObject({
      failure: { kind: 'invalid', reason: `the HITL preparation was refused: ${said}` },
    })
    expect(w.calls.registered).toEqual([])
  })

  it('a registration the storage did not take is asked again later, never a refusal of the call', async () => {
    const w = world({
      register: { kind: 'unavailable', reason: 'storage: domain queue_full' } as never,
    })
    expect(await w.ensure()).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the HITL registration is unavailable: storage: domain queue_full',
      },
    })
  })

  it('recalls the original registration by the duty of the call, with the evidence that ensure gave', async () => {
    const w = world()
    const given = unwrap(await w.ensure())
    const committed = await w.inspect({
      kind: 'committed',
      method: 'registerRequest',
      result: w.answer as Registered,
    })
    expect(committed).toEqual(succeed({ kind: 'committed', operation: duty, receipt: given }))
    const registration = hitlCommandBinding('registerRequest', w.calls.registered[0]!)
    expect(w.calls.operations[0]).toEqual({ protocol: 'hitl/1', ...registration })
    expect(unwrap(await w.inspect({ kind: 'not-committed', sealReceipt: 's' }))).toMatchObject({
      kind: 'excluded',
      operation: duty,
    })
    expect(unwrap(await w.inspect({ kind: 'unknown' }))).toMatchObject({ kind: 'unknown' })
  })

  it('inspect recalls the original registration and gives no decision while a card waits', async () => {
    const w = world()
    const given = unwrap(await w.ensure())
    w.committed()
    expect(unwrap(await w.bridge.inspect({ ...w.access, wait }))).toEqual({
      registration: given,
      decision: null,
    })
  })

  it('inspect gives the same decision evidence for the decided batch, also after the revision moved', async () => {
    const w = world({ cards: [decided('q1', { kind: 'decline' })] })
    w.committed()
    const first = unwrap(await w.bridge.inspect({ ...w.access, wait }))
    expect(first.decision).toMatchObject({ record: 'hitl-decisions/request-1', revision: '1' })
    w.request.revision = '7'
    expect(unwrap(await w.bridge.inspect({ ...w.access, wait }))).toEqual(first)
  })

  it('inspect answers unavailable while the original registration is not found', async () => {
    const w = world({ cards: [decided('q1', { kind: 'decline' })] })
    expect(await w.bridge.inspect({ ...w.access, wait })).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('resolve takes the batch over in HITL and gives the answers in card order as a JSON tree', async () => {
    const w = world({
      register: {
        kind: 'registered',
        operationRef: {
          tenantRef: 't',
          actorRef: standingPrincipalRef(registrar),
          operationId: 'x',
        },
        requestRef: { tenantRef: 't', requestId: 'request-1' },
        revision: '0',
        cards: [cardRef('q1'), cardRef('q2'), cardRef('q3')],
      } as never,
      cards: [
        decided('q3', { kind: 'decline' }),
        decided('q1', { kind: 'selection', optionId: 'o2' }),
        decided('q2', { kind: 'text', text: 'my words' }),
      ],
    })
    w.committed()
    const { decision } = unwrap(await w.bridge.inspect({ ...w.access, wait }))
    const resolved = unwrap(await w.bridge.resolve({ ...w.access, wait, decision: decision! }))
    expect(resolved.kind).toBe('answer')
    expect(plain((resolved as { value: JsonValue }).value)).toEqual({
      answers: [
        { cardId: 'q1', kind: 'selection', optionId: 'o2' },
        { cardId: 'q2', kind: 'text', text: 'my words' },
        { cardId: 'q3', kind: 'no-answer' },
      ],
    })
    expect(w.calls.bound).toMatchObject([{ expectedGeneration: '0', waitRef: { waitId: wait } }])
    expect(w.calls.consumed.map(command => command['decisionRef'])).toEqual(
      ['q1', 'q2', 'q3'].map(id => ({
        card: cardRef(id),
        decisionId: `decision-${id}`,
        submission: { operationId: id },
      })),
    )
    const ids = w.calls.consumed.map(command => command['consumeOperationId'])
    expect(new Set(ids).size).toBe(3)
    expect(w.calls.acknowledged.map(command => command['consumerReceipt'])).toEqual(
      w.calls.consumed.map(command => ({ decision: command['decisionRef'], outcome: 'accepted' })),
    )
    unwrap(await w.bridge.resolve({ ...w.access, wait, decision: decision! }))
    expect(w.calls.bound[1]).toEqual(w.calls.bound[0])
    expect(w.calls.consumed.slice(3)).toEqual(w.calls.consumed.slice(0, 3))
  })

  it('resolve gives a form answer field by field, with a token in place of each secret value and the remember tick', async () => {
    const w = world({
      register: {
        kind: 'registered',
        operationRef: {
          tenantRef: 't',
          actorRef: standingPrincipalRef(registrar),
          operationId: 'x',
        },
        requestRef: { tenantRef: 't', requestId: 'request-1' },
        revision: '0',
        cards: [cardRef('f1')],
      } as never,
      cards: [
        decided(
          'f1',
          {
            kind: 'form',
            fields: [
              { name: 'account', value: { kind: 'text', text: 'ada' } },
              { name: 'password', value: { kind: 'secret' } },
              { name: 'note', value: { kind: 'empty' } },
            ],
            secretFields: ['password', 'note'],
            remember: true,
          },
          'submission-7',
        ),
      ],
    })
    w.committed()
    const { decision } = unwrap(await w.bridge.inspect({ ...w.access, wait }))
    const resolved = unwrap(await w.bridge.resolve({ ...w.access, wait, decision: decision! }))
    const value = plain((resolved as { value: JsonValue }).value) as {
      answers: { fields: { name: string; value: { reference?: string } }[] }[]
    }
    const [answer] = value.answers
    const [account, password, note] = answer!.fields
    expect(answer).toEqual({
      cardId: 'f1',
      kind: 'form',
      fields: [account, password, note],
      remember: true,
    })
    expect(account).toEqual({ name: 'account', value: { kind: 'text', text: 'ada' } })
    expect(note).toEqual({ name: 'note', value: { kind: 'empty' } })
    expect(password).toEqual({
      name: 'password',
      value: { kind: 'secret', reference: expect.any(String) },
    })
    const token = readSecretReference(password!.value.reference ?? '')
    expect(token?.keeper).toBe('human-intervention')
    expect(decodeFormSecretRef(token?.body ?? '')).toEqual({
      card: cardRef('f1'),
      field: 'password',
      submission: 'submission-7',
    })
    const read = readJsonText(JSON.stringify(value), ANSWER_READ_LIMITS)
    expect((await validate(schemas, hitlDecisionWait.response.ref, read)).kind).toBe('valid')
  })

  it('a tool other than Ask that waits with the decision wait of human intervention gets its cards under its own name and its answers in the same shape', async () => {
    const approval = {
      cardId: 'approval',
      kind: 'question',
      title: 'Delete build/?',
      description: 'It holds stale artifacts.',
      options: [
        { id: 'yes', label: 'Approve', description: 'Delete it now.' },
        { id: 'no', label: 'Reject', description: 'Keep it.' },
      ],
      declineConsequence: 'The directory stays.',
    }
    const original = JSON.stringify({ questions: [{ ...card, cardId: 'q2' }, approval] })
    const w = world({
      tool: 'Approve',
      original,
      register: {
        kind: 'registered',
        operationRef: {
          tenantRef: 't',
          actorRef: standingPrincipalRef(registrar),
          operationId: 'x',
        },
        requestRef: { tenantRef: 't', requestId: 'request-1' },
        revision: '0',
        cards: [cardRef('q2'), cardRef('approval')],
      } as never,
      cards: [
        decided('q2', { kind: 'text', text: 'use 8081' }),
        decided('approval', { kind: 'selection', optionId: 'yes' }),
      ],
    })
    unwrap(await w.ensure())
    expect(w.calls.registered[0]?.displayContext).toBe('Approve')
    expect(w.calls.registered[0]?.questions).toEqual([{ ...card, cardId: 'q2' }, approval])
    w.committed()
    const { decision } = unwrap(await w.bridge.inspect({ ...w.access, wait }))
    const resolved = unwrap(await w.bridge.resolve({ ...w.access, wait, decision: decision! }))
    const value = (resolved as { value: JsonValue }).value
    expect(plain(value)).toEqual({
      answers: [
        { cardId: 'q2', kind: 'text', text: 'use 8081' },
        { cardId: 'approval', kind: 'selection', optionId: 'yes' },
      ],
    })
    const read = readJsonText(writeJsonText(value), ANSWER_READ_LIMITS)
    const verdict = await validate(schemas, hitlDecisionWait.response.ref, read)
    expect(verdict.kind).toBe('valid')
  })

  it('resolve gives no-answer when every card was skipped', async () => {
    const w = world({ cards: [decided('q1', { kind: 'decline' })] })
    w.committed()
    const { decision } = unwrap(await w.bridge.inspect({ ...w.access, wait }))
    expect(unwrap(await w.bridge.resolve({ ...w.access, wait, decision: decision! }))).toEqual({
      kind: 'no-answer',
    })
  })

  it('resolve refuses evidence that is not the decided batch, without taking anything over', async () => {
    const w = world({ cards: [decided('q1', { kind: 'decline' })] })
    w.committed()
    expect(
      await w.bridge.resolve({ ...w.access, wait, decision: evidence('another-batch') }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'decision' } })
    expect(w.calls.bound).toEqual([])
    expect(w.calls.consumed).toEqual([])
  })

  it('resolve does not give a decision that HITL superseded', async () => {
    const w = world({
      cards: [decided('q1', { kind: 'selection', optionId: 'o1' })],
      consume: () => ({ kind: 'superseded', operationRef: {} }),
    })
    w.committed()
    const { decision } = unwrap(await w.bridge.inspect({ ...w.access, wait }))
    expect(await w.bridge.resolve({ ...w.access, wait, decision: decision! })).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('invalidate asks HITL to invalidate the wait under a derived identity, and recalls it', async () => {
    const w = world()
    const terminal = evidence('terminal')
    const cause = 'cancelled' as const
    const answer = unwrap(await w.bridge.invalidate({ ...w.access, wait, terminal, cause }))
    expect(answer).toMatchObject({ revision: '3' })
    expect(w.calls.invalidated).toMatchObject([
      {
        waitRef: { owner: 'tool', waitId: wait },
        reason: 'cancelled',
        operation: { actorRef: standingPrincipalRef(registrar) },
      },
    ])
    unwrap(await w.bridge.invalidate({ ...w.access, wait, terminal, cause }))
    expect(w.calls.invalidated[1]).toEqual(w.calls.invalidated[0])
    w.invalidating({ kind: 'unknown', operationRef: {} })
    expect(await w.bridge.invalidate({ ...w.access, wait, terminal, cause })).toMatchObject({
      failure: { kind: 'commit-unknown', operation: duty },
    })
  })

  it('invalidates a wait whose original execution ended on its own as origin-terminal', async () => {
    const w = world()
    unwrap(await w.bridge.invalidate({ ...w.access, wait, terminal, cause: 'terminal' }))
    expect(w.calls.invalidated).toMatchObject([{ reason: 'origin-terminal' }])
  })

  it('recalls an invalidation with the cause the closed wait of the call names', async () => {
    const committed = {
      kind: 'committed',
      method: 'invalidateWait',
      result: { kind: 'invalidated', affected: 1, revision: '3', operationRef: {} },
    } as const
    const ended = world({ closed: 'terminal' })
    unwrap(
      await ended.bridge.invalidate({
        ...ended.access,
        operation: undo,
        wait,
        terminal,
        cause: 'terminal',
      }),
    )
    unwrap(await ended.inspect(committed, undo))
    expect(ended.calls.operations).toEqual([
      {
        protocol: 'hitl/1',
        ...hitlCommandBinding('invalidateWait', ended.calls.invalidated[0] as InvalidateWait),
      },
    ])
    for (const closed of [null, 'continued'] as const) {
      const open = world({ closed })
      expect(unwrap(await open.inspect(committed, undo))).toMatchObject({ kind: 'unknown' })
      expect(open.calls.operations).toEqual([])
    }
  })

  it('recalls an invalidation whose answer was lost as committed, with the receipt that invalidate gives', async () => {
    const w = world()
    const given = unwrap(
      await w.bridge.invalidate({
        ...w.access,
        operation: undo,
        wait,
        terminal,
        cause: 'cancelled',
      }),
    )
    const command = w.calls.invalidated[0] as InvalidateWait
    const recalled = await w.inspect(
      {
        kind: 'committed',
        method: 'invalidateWait',
        result: { kind: 'invalidated', affected: 1, revision: '3', operationRef: {} },
      },
      undo,
    )
    expect(recalled).toEqual(succeed({ kind: 'committed', operation: undo, receipt: given }))
    expect(w.calls.operations).toEqual([
      { protocol: 'hitl/1', ...hitlCommandBinding('invalidateWait', command) },
    ])
    expect(
      unwrap(
        await w.inspect({ kind: 'committed', method: 'registerRequest', result: w.answer }, undo),
      ),
    ).toMatchObject({ kind: 'unknown', operation: undo })
  })

  it('recalls an invalidation that did not commit as excluded, and an unknown one as unknown', async () => {
    const w = world()
    expect(
      unwrap(await w.inspect({ kind: 'not-committed', sealReceipt: 's' }, undo)),
    ).toMatchObject({
      kind: 'excluded',
      operation: undo,
    })
    expect(unwrap(await w.inspect({ kind: 'unknown' }, undo))).toMatchObject({
      kind: 'unknown',
      operation: undo,
    })
    expect(w.calls.operations).toMatchObject([
      { operationRef: { operationId: expect.stringMatching(/\/invalidate$/) } },
      { operationRef: { operationId: expect.stringMatching(/\/invalidate$/) } },
    ])
    expect(w.calls.registered).toEqual([])
    expect(w.calls.invalidated).toEqual([])
  })
})
