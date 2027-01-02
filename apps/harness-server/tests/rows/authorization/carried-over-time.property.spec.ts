// ID-60: what a dispatched session is let do on what was carried to it, while people take back and change the settings.
import {
  decodeActionId,
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeExecutionAttachmentId,
  decodePassageId,
} from '@omne-harness/agent-contract'
import { decisionEvidence, effectiveArgumentsOf } from '@omne-harness/authorization'
import { judgeBlockIdentity } from '@omne-harness/content-block'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { organizationCodec, tenantCodec } from '@omne-harness/legal-identity'
import type { PermissionBasisReading, PermissionBasisRequest } from '@omne-harness/permissions'
import type { SessionInquiryView } from '@omne-harness/session-adapters'
import type { CarriedPermission, SessionId } from '@omne-harness/session-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { releasedDeclaration } from '../../../src/entry/permission-declarations.ts'
import { loadProductionRelease, TOOL_RELEASE_TENANT } from '../../../src/entry/tool-release.ts'
import {
  createCurrentToolPermission,
  type ToolPermissionAction,
  type ToolPermissionDecision,
} from '../../../src/rows/authorization/current-tool-permission.ts'
import { createDispatcherGrant } from '../../../src/rows/authorization/dispatcher-side.ts'
import { sessionWorkOf } from '../../../src/rows/tool-runtime/session-work.ts'
import { okOf } from '../../entry/support.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error('Production release unavailable')
const shell = release.manifest.entries.find(({ asset }) => asset.name === 'Shell')!
const interpretation = shell.governance.interpretations.find(
  ({ binding }) => binding.enforcementKey === 'tool.run',
)!
const definition = { ...interpretation.definition, targeted: true as const }
const { binding } = interpretation
const declared = [
  releasedDeclaration({
    ...shell,
    governance: {
      ...shell.governance,
      interpretations: shell.governance.interpretations.map(each =>
        each === interpretation ? { ...each, definition } : each,
      ),
    },
  }),
]
const tenant = okValue(tenantCodec.encode(TOOL_RELEASE_TENANT))
const organization = okValue(organizationCodec.encode(TOOL_RELEASE_TENANT.organization))
function okValue(encoded: Readonly<{ ok: boolean; value?: string }>): string {
  if (!encoded.ok || encoded.value === undefined) throw new Error('not encoded')
  return encoded.value
}

const SESSIONS = ['top', 'between', 'child'] as const
type Name = (typeof SESSIONS)[number]
const PARENT = { between: 'top', child: 'between' } as const
const TARGETS = ['here', 'there'] as const
type Target = (typeof TARGETS)[number]
type Pick = 'auto' | 'ask' | 'deny'
const MODES = ['ask-human', 'deny', 'skip-ask'] as const

type Side = Readonly<{
  mode: (typeof MODES)[number]
  rule: Readonly<{ pick: Pick | null; revision: number }>
  /** What a person let this session do, and the basis it rests on; of one target or of the whole gate. */
  granted: readonly Readonly<{ basis: string; target: Target | null }>[]
  isWithdrawn: boolean
  isGone: boolean
}>
type State = Readonly<{
  setting: Readonly<{ pick: Pick; revision: number }>
  sides: Readonly<Record<Name, Side>>
}>
/** Fixed when the session was made. */
type Carried = Readonly<Record<'between' | 'child', readonly (Target | 'whole')[]>>

type Change =
  | Readonly<{ kind: 'setting'; pick: Pick }>
  | Readonly<{ kind: 'rule'; of: Name; pick: Pick | null }>
  | Readonly<{ kind: 'mode'; of: Name; mode: Side['mode'] }>
  | Readonly<{ kind: 'let'; of: Name; target: Target | null }>
  | Readonly<{ kind: 'take back'; of: Name }>
  | Readonly<{ kind: 'withdraw' | 'close'; of: Name }>

const { issuer } = inProcessPrincipalAuthority()
const actor = okOf(issuer.issueSystem({ component: 'sessionWorkPrincipals' }), 'actor')
const principals = Object.fromEntries(
  SESSIONS.map(name => {
    const work = { owner: 'session', work: name } as const
    return [
      name,
      okOf(issuer.issueActingForTenant({ actor, tenant: TOOL_RELEASE_TENANT, work }), 'work'),
    ]
  }),
) as Readonly<Record<Name, ToolPermissionAction['principal']>>
const nameOf = ({ principal, tenant: of }: ToolPermissionAction) =>
  sessionWorkOf(principal, of)!.session as Name

const identity = judgeBlockIdentity({ id: 'block', visibility: { toHuman: true, toModel: true } })
if ('rejected' in identity) throw new Error(identity.rejected)
const execution = okOf(decodeAgentExecutionId('execution'), 'execution')
const actionOf = (name: Name, target: Target): ToolPermissionAction => ({
  principal: principals[name],
  tenant: TOOL_RELEASE_TENANT,
  operation: { owner: 'agent', operationId: 'action' },
  capability: { category: 'tool', name: 'Shell' },
  definition: shell.asset.adoption,
  effectiveArguments: '{"command":"execute","intent":"test","params":{"script":"echo"}}',
  gate: { id: 'run', title: '执行', default: 'ask', targeted: true },
  target,
  origin: {
    kind: 'agent-action',
    original: {
      ...identity.ok,
      kind: 'tool_call',
      callId: 'call',
      name: 'Shell',
      arguments: { kind: 'object', entries: [] },
    },
    execution,
    passage: okOf(decodePassageId('passage'), 'passage'),
    action: okOf(decodeActionId('action'), 'action'),
    advance: {
      execution,
      executionAttachment: okOf(decodeExecutionAttachmentId('attachment'), 'attachment'),
      instance: okOf(decodeAgentInstanceId('instance'), 'instance'),
      generation: '1',
      source: decisionEvidence('advance', '1', {}),
    },
  },
})

function requestOf(input: ToolPermissionAction): PermissionBasisRequest {
  return {
    scope: {
      tenantId: tenant,
      organizationId: organization,
      sessionId: nameOf(input),
      targetId: 'target',
      deploymentId: 'test',
      logicalServiceId: 'tools',
    },
    operation: input.operation,
    argumentsDigest: effectiveArgumentsOf(input.effectiveArguments).digest,
    definition: definition.reference,
    implementationRef: binding.implementationRef,
    capabilityId: binding.capabilityId,
    enforcementKey: binding.enforcementKey,
    target: input.target!,
  }
}

function readingOf({ setting, sides }: State, request: PermissionBasisRequest) {
  const { rule } = sides[request.scope.sessionId as Name]
  const from = { scope: request.scope, definition: request.definition }
  return {
    kind: 'current',
    request,
    evaluation: {
      ...from,
      capabilityId: request.capabilityId,
      enforcementKey: request.enforcementKey,
      declaration: { kind: 'available', definition },
      sources: {
        organization: { kind: 'absent', revision: '1' },
        session:
          rule.pick === null
            ? { kind: 'absent', revision: String(rule.revision) }
            : {
                ...from,
                kind: 'available',
                sourceRef: 'session',
                revision: String(rule.revision),
                rule: { pick: rule.pick, allowedSet: null },
              },
        tenant: {
          ...from,
          kind: 'available',
          sourceRef: 'tenant',
          revision: String(setting.revision),
          rule: { pick: setting.pick, allowedSet: null },
        },
      },
      requiredConstraintIds: [],
      constraints: [],
      adoptionRevision: '1',
      targetRevision: '1',
      target: request.target!,
    },
  } satisfies PermissionBasisReading
}

const inquiryOf = ({ sides }: State, name: Name): SessionInquiryView => {
  const source = { owner: 'session', record: 'mode', revision: '1', digest: 'mode' }
  return {
    inquiry: {
      policy: { onAsk: sides[name].mode },
      source,
      translation: { owner: 'test', name: 'test', revision: '1', digest: 'test' },
    },
    basis: {
      tenant,
      session: name,
      sessionRevision: '1',
      permissionRevision: '1',
      permissionSource: source,
    },
  }
}

const GATE = { capabilityId: binding.capabilityId, enforcementKey: binding.enforcementKey }
const evidence = decisionEvidence('card', '1', {})

/** The judgement a call of a session gets, over a state that every read asks for anew. */
function judging(now: () => State | Promise<State>, carried: Carried, flaw?: Flaw) {
  const permission = createCurrentToolPermission({
    declarations: () => declared,
    declarationState: async () => ({ kind: 'not-held' }),
    isUnsettled: async () => false,
    inquiry: async input => inquiryOf(await now(), nameOf(input)),
    hasReviewer: () => false,
    letThrough: async () => null,
    source: () => ({
      async readCurrent(input) {
        const state = await now()
        const request = requestOf(input)
        const session = state.sides[nameOf(input)].granted.map(({ basis, target }) => ({
          ...GATE,
          basis,
          source: evidence,
          ...(target !== null && { target }),
        }))
        return {
          request,
          reading: readingOf(state, request),
          authorizations: { revision: '1', once: null, session },
          consumer: null,
        }
      },
    }),
    dispatcherGrant: createDispatcherGrant({
      async carried({ session }) {
        await now()
        if (session === 'top') return null
        const name = session as unknown as 'between' | 'child'
        return {
          parent: PARENT[name] as unknown as SessionId,
          permissions: carried[name].map((target): CarriedPermission =>
            target === 'whole' ? GATE : { ...GATE, target },
          ),
        }
      },
      async stands({ session }) {
        const { isWithdrawn } = (await now()).sides[session as unknown as Name]
        return flaw === 'withdrawn' || !isWithdrawn
      },
      async principal(_tenant, session) {
        const name = session as unknown as Name
        return (await now()).sides[name].isGone ? null : principals[name]
      },
    }),
  })
  return (name: Name, target: Target) => permission.check(actionOf(name, target))
}
type Flaw = 'withdrawn'

const isLet = (decision: ToolPermissionDecision) =>
  decision.kind === 'allow' && decision.release.by !== 'once'

async function basisOf(state: State, name: Name): Promise<string> {
  const setting = { ...state.setting, pick: 'ask' as const }
  const side = { ...state.sides[name], granted: [], mode: 'ask-human' as const }
  const rule = side.rule.pick === null ? side.rule : { ...side.rule, pick: 'ask' as const }
  const asking = { setting, sides: { ...state.sides, [name]: { ...side, rule } } }
  const asked = await judging(() => asking, { between: [], child: [] })(name, 'here')
  if (asked.kind !== 'ask' || asked.gate === undefined) throw new Error(JSON.stringify(asked))
  return asked.gate.basis
}

async function changed(state: State, change: Change): Promise<State> {
  if (change.kind === 'setting') {
    const { revision } = state.setting
    return { ...state, setting: { pick: change.pick, revision: revision + 1 } }
  }
  const side = state.sides[change.of]
  const as = (next: Partial<Side>) => ({
    ...state,
    sides: { ...state.sides, [change.of]: { ...side, ...next } },
  })
  switch (change.kind) {
    case 'rule':
      return as({ rule: { pick: change.pick, revision: side.rule.revision + 1 } })
    case 'mode':
      return as({ mode: change.mode })
    case 'let':
      return as({
        granted: [
          ...side.granted,
          { basis: await basisOf(state, change.of), target: change.target },
        ],
      })
    case 'take back':
      return as({ granted: [] })
    case 'withdraw':
      return as({ isWithdrawn: true })
    case 'close':
      return as({ isGone: true })
  }
}

const name = fc.constantFrom(...SESSIONS)
const pick = fc.constantFrom<Pick>('auto', 'ask', 'ask', 'deny')
const target = fc.constantFrom(...TARGETS)
const change: fc.Arbitrary<Change> = fc.oneof(
  fc.record({ kind: fc.constant('setting' as const), pick }),
  fc.record({ kind: fc.constant('rule' as const), of: name, pick: fc.option(pick) }),
  fc.record({ kind: fc.constant('mode' as const), of: name, mode: fc.constantFrom(...MODES) }),
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('let' as const),
      of: name,
      target: fc.option(target),
    }),
  },
  fc.record({ kind: fc.constant('take back' as const), of: name }),
  fc.record({ kind: fc.constantFrom('withdraw' as const, 'close' as const), of: name }),
)
const carriedTo = fc.array(fc.constantFrom('whole' as const, 'whole' as const, ...TARGETS), {
  maxLength: 2,
})
/** Between two calls, or at the reads of one: that many reads into it. */
const steps = fc.array(
  fc.record({
    before: fc.array(change, { maxLength: 2 }),
    during: fc.array(fc.record({ after: fc.nat(8), change }), { maxLength: 2 }),
    target,
  }),
  { minLength: 1, maxLength: 5 },
)

const START: Side = {
  mode: 'ask-human',
  rule: { pick: null, revision: 1 },
  granted: [],
  isWithdrawn: false,
  isGone: false,
}

type Counted = { carried: number; twice: number; between: number }

/** Plays the steps, and says of each call of a dispatched session what it was let do and its dispatcher could not. */
async function played(
  carried: Carried,
  given: readonly Readonly<{
    before: readonly Change[]
    during: readonly Readonly<{ after: number; change: Change }>[]
    target: Target
  }>[],
  counted: Counted,
  flaw?: Flaw,
): Promise<readonly string[]> {
  const wrong: string[] = []
  let state: State = {
    setting: { pick: 'ask', revision: 1 },
    sides: { top: START, between: START, child: START },
  }
  for (const { before, during, target: at } of given) {
    for (const each of before) state = await changed(state, each)
    for (const of of ['between', 'child'] as const) {
      const seen = [state]
      let reads = 0
      const left = [...during]
      const now = async () => {
        reads += 1
        for (const each of left.filter(({ after }) => after < reads)) {
          left.splice(left.indexOf(each), 1)
          state = await changed(state, each.change)
          seen.push(state)
        }
        return state
      }
      const decision = await judging(now, carried, flaw)(of, at)
      const still = seen.map(each => judging(() => each, carried))
      const parent = PARENT[of]
      const theirs = await Promise.all(still.map(judge => judge(parent, at)))
      const said = `${of} at ${at}, ${seen.length - 1} changes meanwhile`
      const isCarried = decision.kind === 'allow' && decision.release.by === 'carried'
      const names = carried[of].some(each => each === 'whole' || each === at)
      if (isCarried) {
        counted.carried += 1
        if (seen.length > 1) counted.between += 1
        if (
          of === 'child' &&
          theirs.some(each => each.kind === 'allow' && each.release.by === 'carried')
        )
          counted.twice += 1
        if (!theirs.some(isLet)) wrong.push(`${said}: let do what its dispatcher is not`)
        if (!names) wrong.push(`${said}: let do what was never carried to it`)
        if (seen.every(({ sides }) => sides[of].isWithdrawn)) wrong.push(`${said}: withdrawn`)
        if (seen.every(({ sides }) => sides[parent].isGone))
          wrong.push(`${said}: nobody carries it`)
      }
      if (seen.length > 1) continue
      const { isWithdrawn } = state.sides[of]
      const isThere = names && !isWithdrawn && !state.sides[parent].isGone && isLet(theirs[0]!)
      const alone = await judging(() => state, { ...carried, [of]: [] })(of, at)
      const waits =
        alone.kind === 'ask' || (alone.kind === 'deny' && alone.reason === 'inquiry-policy')
      if (isThere && waits && !isCarried) wrong.push(`${said}: not let do what was carried to it`)
    }
  }
  return wrong
}

describe('what a dispatched session is let do on what was carried to it', () => {
  it('is never more than its dispatcher is let do then, whatever is taken back or changed, between the reads too', async () => {
    const counted = { carried: 0, twice: 0, between: 0 }
    await fc.assert(
      fc.asyncProperty(carriedTo, carriedTo, steps, async (between, child, given) => {
        expect(await played({ between, child }, given, counted)).toEqual([])
      }),
      { numRuns: 500 },
    )
    expect(counted.carried).toBeGreaterThan(100)
    expect(counted.twice).toBeGreaterThan(5)
    expect(counted.between).toBeGreaterThan(30)
  }, 60_000)

  it('would be more if a dispatch that was withdrawn still counted', async () => {
    const found: string[] = []
    const counted = { carried: 0, twice: 0, between: 0 }
    await fc.check(
      fc.asyncProperty(carriedTo, carriedTo, steps, async (between, child, given) => {
        found.push(...(await played({ between, child }, given, counted, 'withdrawn')))
      }),
      {
        numRuns: 150,
        // Chance alone misses it in some runs; this one always has it: withdrawn, and then its dispatcher is let do all.
        examples: [
          [
            ['whole'],
            [],
            [
              {
                before: [
                  { kind: 'withdraw', of: 'between' },
                  { kind: 'let', of: 'top', target: null },
                ],
                during: [],
                target: 'here',
              },
            ],
          ],
        ],
      },
    )
    expect(found.some(each => each.endsWith('withdrawn'))).toBe(true)
  })
})
