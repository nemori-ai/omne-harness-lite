import { describe, expect, it } from 'vitest'
import {
  admissionPassageOf,
  decodeExecutionRevision,
  loopCallAction,
  type Authority,
  type Failure,
  type LoopNamedCall,
  type LoopNamedCalls,
  type LoopRecordEntry,
  type LoopRecordRead,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed } from '@omne-harness/operation-result'
import { testToolDefinition } from '@omne-harness/agent/testing'
import { createAgentActionQualification } from '../src/action-qualification.ts'
import type { LoopDrive, Step } from '../src/engine/drive.ts'
import { askDecisionsRoute, resolveImplicitRoute } from '../src/engine/live-route.ts'
import { NamedSteps } from '../src/engine/named-steps.ts'
import { gatedToolCall } from '../src/engine/requests.ts'
import {
  access,
  adoption,
  attachment,
  evidence,
  execution,
  instance,
  ok,
  type Principal,
} from './journal-support.ts'

const UNAVAILABLE: Failure = {
  kind: 'unavailable',
  owner: '@omne-harness/model',
  diagnostic: 'profiles unreachable',
}

const DECIDE_NO_MODEL: LoopNamedCall = {
  command: 'decide',
  fields: {
    name: 'exchange',
    state: { turn: 1 },
    instructions: 'Closed?',
    options: { open: 'still going', closed: 'done' },
    questions: { hang_now: { type: 'noul', instructions: 'True when closed.' } },
  },
}

const DECIDE_WITH_MODEL: LoopNamedCall = {
  command: 'decide',
  fields: { ...DECIDE_NO_MODEL.fields, model: 'd-explicit' },
}

const LIVE_NO_MODEL: LoopNamedCall = {
  command: 'live',
  fields: { instructions: 'Speak.' },
}

const LIVE_NAMED_PLAIN: LoopNamedCall = {
  command: 'live',
  fields: { model: 'live-1', instructions: 'Speak.' },
}

const LIMITS = {
  instructionsTokens: '16384',
  historyMessages: '128',
  historyTokens: '8192',
  commandTokens: '500',
}

const authorityOf = (execId: string, attId: string): Authority => ({
  execution: execution(execId),
  executionAttachment: attachment(attId),
  instance: instance(`inst-${execId}`),
  generation: '1',
  source: evidence(`auth-${execId}`),
})

const recordOf = (auth: Authority, entries: readonly LoopRecordEntry[]): LoopRecordRead => ({
  revision: ok(decodeExecutionRevision('1')),
  entries,
  inputWatermark: evidence('watermark'),
  effects: [],
  history: evidence('history'),
  executionAttachment: auth,
  lastAttachment: auth,
  definition: adoption('def'),
  inputBatch: null,
  controls: [],
  state: { kind: 'advancing' },
  handoff: null,
})

describe('implicit model route resolution for decide and live loop nodes', () => {
  it('resolves omitted decide models, preserves explicit models, and reports refusal or failure', async () => {
    expect(askDecisionsRoute(undefined, access, LIVE_NO_MODEL)).toBeNull()
    expect(askDecisionsRoute(undefined, access, DECIDE_WITH_MODEL)).toBeNull()
    expect(
      await askDecisionsRoute(undefined, access, {
        command: 'decide',
        fields: { ...DECIDE_NO_MODEL.fields, model: '' },
      }),
    ).toEqual({
      ok: { kind: 'refused', text: 'no decisions model can be chosen now: the call names none.' },
    })
    expect(await askDecisionsRoute(undefined, access, DECIDE_NO_MODEL)).toEqual({
      ok: { kind: 'refused', text: 'no decisions model can be chosen now: the call names none.' },
    })

    const ports = (
      decisions?: LoopNamedCalls<Principal>['decisions'],
      live: LoopNamedCalls<Principal>['live'] = async () =>
        succeed({
          kind: 'live',
          route: 'live-auto',
          profile: adoption('live-auto'),
          limits: LIMITS,
        }),
    ): Pick<LoopNamedCalls<Principal>, 'live' | 'decisions'> => ({
      live,
      ...(decisions === undefined ? {} : { decisions }),
    })

    expect(await resolveImplicitRoute(ports(), access, DECIDE_WITH_MODEL)).toEqual(
      succeed({ kind: 'routed', named: DECIDE_WITH_MODEL }),
    )
    expect(await resolveImplicitRoute(ports(), access, DECIDE_NO_MODEL)).toEqual(
      succeed({
        kind: 'refused',
        text: 'no decisions model can be chosen now: the call names none.',
      }),
    )
    expect(
      await resolveImplicitRoute(
        ports(async () => succeed({ kind: 'decisions', route: 'gpt-6-luna' })),
        access,
        DECIDE_NO_MODEL,
      ),
    ).toEqual(
      succeed({
        kind: 'routed',
        named: {
          ...DECIDE_NO_MODEL,
          fields: { ...DECIDE_NO_MODEL.fields, model: 'gpt-6-luna' },
        },
      }),
    )
    expect(
      await resolveImplicitRoute(
        ports(async () => fail(UNAVAILABLE)),
        access,
        DECIDE_NO_MODEL,
      ),
    ).toEqual(fail(UNAVAILABLE))

    expect(await resolveImplicitRoute(ports(), access, LIVE_NAMED_PLAIN)).toEqual(
      succeed({ kind: 'routed', named: LIVE_NAMED_PLAIN }),
    )
    expect(await resolveImplicitRoute(ports(), access, LIVE_NO_MODEL)).toEqual(
      succeed({
        kind: 'routed',
        named: { ...LIVE_NO_MODEL, fields: { ...LIVE_NO_MODEL.fields, model: 'live-auto' } },
      }),
    )
    expect(
      await resolveImplicitRoute(
        ports(undefined, async () => succeed({ kind: 'refused', text: 'no live model' })),
        access,
        LIVE_NO_MODEL,
      ),
    ).toEqual(succeed({ kind: 'refused', text: 'no live model' }))
    expect(
      await resolveImplicitRoute(
        ports(undefined, async () => fail(UNAVAILABLE)),
        access,
        LIVE_NO_MODEL,
      ),
    ).toEqual(fail(UNAVAILABLE))
  })

  it('qualifies an omitted-model decide call under the resolved route, or unavailable when profiles fail', async () => {
    const auth = authorityOf('exec-qual', 'att-qual')
    const action = ok(loopCallAction(1))
    const passage = ok(admissionPassageOf(action))
    const entries: readonly LoopRecordEntry[] = [
      {
        kind: 'adopted',
        adoption: {
          name: 'test-loop',
          version: '1',
          attendance: 'attended',
          closing: 'custody',
        },
      },
      {
        kind: 'asked',
        call: 1,
        target: { kind: 'model', named: 'decide', action },
        request: DECIDE_NO_MODEL.fields,
      },
      { kind: 'agent-pass', call: 1, point: 'before_action', action: null, chain: [] },
      {
        kind: 'agent-passed',
        call: 1,
        point: 'before_action',
        action: null,
        outcome: 'go',
        effect: null,
      },
    ]
    const read = recordOf(auth, entries)
    const modelsDef = testToolDefinition(adoption('Models'))
    const gateOf = (call: LoopNamedCall) => ({
      name: 'Models',
      arguments: { command: call.command, params: call.fields },
    })
    const makeQualifier = (decisions?: LoopNamedCalls<Principal>['decisions']) =>
      createAgentActionQualification<Principal>({
        entries: { receivedOf: async () => succeed([]) },
        materials: { read: async () => fail(UNAVAILABLE) },
        toolRequests: {
          describe: async () => succeed({ kind: 'tool', definition: modelsDef }),
        },
        namedCalls: {
          gate: gateOf,
          live: async () => succeed({ kind: 'refused', text: 'no live' }),
          ...(decisions === undefined ? {} : { decisions }),
        },
        loops: { loadLoop: async () => succeed(read) },
      })

    const routedCall = {
      ...DECIDE_NO_MODEL,
      fields: { ...DECIDE_NO_MODEL.fields, model: 'gpt-6-luna' },
    }
    const routedTool = gatedToolCall(1, gateOf(routedCall))!
    const qualified = await makeQualifier(async () =>
      succeed({ kind: 'decisions', route: 'gpt-6-luna' }),
    ).qualify({
      ...access,
      execution: auth.execution,
      advance: auth,
      action,
      passage,
      original: routedTool.original,
      effectiveArguments: routedTool.effectiveArguments,
      definition: modelsDef.adoption,
    })
    expect(qualified).toHaveProperty('ok')

    const unroutedTool = gatedToolCall(1, gateOf(DECIDE_NO_MODEL))!
    const refusedQualified = await makeQualifier(async () =>
      succeed({ kind: 'refused', text: 'none enabled' }),
    ).qualify({
      ...access,
      execution: auth.execution,
      advance: auth,
      action,
      passage,
      original: unroutedTool.original,
      effectiveArguments: unroutedTool.effectiveArguments,
      definition: modelsDef.adoption,
    })
    expect(refusedQualified).toHaveProperty('ok')

    const failedQualified = await makeQualifier(async () => fail(UNAVAILABLE)).qualify({
      ...access,
      execution: auth.execution,
      advance: auth,
      action,
      passage,
      original: routedTool.original,
      effectiveArguments: routedTool.effectiveArguments,
      definition: modelsDef.adoption,
    })
    expect(failedQualified).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'agentActionQualification',
        diagnostic: 'The original action source is unavailable.',
      },
    })
  })

  it('NamedSteps.issue routes omitted-model decide calls, exits unformed when refused, and propagates port failures', async () => {
    const auth = authorityOf('exec-named', 'att-named')
    const action = ok(loopCallAction(1))
    const asked = {
      kind: 'asked' as const,
      call: 1,
      target: { kind: 'model' as const, named: 'decide' as const, action },
      request: DECIDE_NO_MODEL.fields,
    }
    const read = recordOf(auth, [
      {
        kind: 'adopted',
        adoption: {
          name: 'test-loop',
          version: '1',
          attendance: 'attended',
          closing: 'custody',
        },
      },
      asked,
      { kind: 'agent-pass', call: 1, point: 'before_action', action: null, chain: [] },
      {
        kind: 'agent-passed',
        call: 1,
        point: 'before_action',
        action: null,
        outcome: 'go',
        effect: null,
      },
    ])
    const commits: unknown[] = []
    const formedCalls: LoopNamedCall[] = []
    const makeSteps = (decisions?: LoopNamedCalls<Principal>['decisions']) => {
      const ports: LoopNamedCalls<Principal> = {
        gate: call => ({
          name: 'Models',
          arguments: { command: call.command, params: call.fields },
        }),
        live: async () => succeed({ kind: 'refused', text: 'no live' }),
        ...(decisions === undefined ? {} : { decisions }),
        form: async ({ call }) => {
          formedCalls.push(call)
          return succeed({ kind: 'refused', text: 'unformed-after-route' })
        },
        read: () => ({ ok: false, failed: true, text: 'unused' }),
      }
      const modelsDef = testToolDefinition(adoption('Models'))
      const host = {
        access,
        execution: auth.execution,
        authority: auth,
        definition: adoption('def'),
        deps: {
          namedCalls: ports,
          admission: {
            admit: async (input: { effectiveArguments: string }) =>
              succeed({
                kind: 'allow',
                effectiveArguments: input.effectiveArguments,
                evidence: evidence('allow'),
              }),
          },
          toolRequests: {
            describe: async () => succeed({ kind: 'tool', definition: modelsDef }),
          },
        },
        cards: { rounds: () => [] },
        folded: () => ({ cards: [], acts: [], calls: [], passes: [], nested: [] }),
        pass: async (_r: unknown, _c: unknown, _a: unknown, _p: unknown, subject: unknown) => ({
          effect: { route: 'go', subject },
        }),
        at: () => ({ ...access, execution: auth.execution }),
        unless: async (f: Failure): Promise<Step> =>
          ({ kind: 'halted', failure: f }) as unknown as Step,
        block: async (_r: unknown, _a: unknown, by: string, reason: string): Promise<Step> =>
          ({ kind: 'blocked', by, reason }) as unknown as Step,
        commit: async (_r: unknown, _c: number, tag: string, patch: unknown): Promise<Step> => {
          commits.push({ tag, patch })
          return { kind: 'committed', tag } as unknown as Step
        },
      } as unknown as LoopDrive<Principal, ContentBlock>
      return new NamedSteps(host)
    }

    const refusedStep = await makeSteps(async () =>
      succeed({ kind: 'refused', text: 'no decisions model enabled' }),
    ).issue(read, asked, new Set())
    expect(refusedStep).toEqual({ kind: 'committed', tag: 'unformed' })
    expect(commits.at(-1)).toMatchObject({
      tag: 'unformed',
      patch: {
        append: [
          { kind: 'blocked', call: 1, by: 'model', reason: 'no decisions model enabled' },
          {
            kind: 'fed',
            call: 1,
            answer: {
              kind: 'inline',
              value: { ok: false, failed: true, text: 'no decisions model enabled' },
            },
          },
        ],
      },
    })

    const routedStep = await makeSteps(async () =>
      succeed({ kind: 'decisions', route: 'gpt-6-luna' }),
    ).issue(read, asked, new Set())
    expect(routedStep).toEqual({ kind: 'committed', tag: 'unformed' })
    expect(formedCalls.at(-1)?.fields['model']).toBe('gpt-6-luna')

    const haltedStep = await makeSteps(async () => fail(UNAVAILABLE)).issue(read, asked, new Set())
    expect(haltedStep).toEqual({ kind: 'halted', failure: UNAVAILABLE })
  })
})
