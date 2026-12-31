import {
  canonicalText,
  effectiveArgumentsOf,
  type AdmissionCheck,
  type GateRef,
  type ReviewFact,
} from '@omne-harness/authorization'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ToolActionResolution, ToolGate } from '@omne-harness/tool-contract'
import type { PermissionDeclaration } from '../../entry/permission-declarations.ts'
import type { ForwardRequestPorts } from '../../entry/tool-forward-requests.ts'
import type { ToolCallTargets } from '../../entry/tool-action-resolution.ts'
import { identityOf, judgeStanding, type Judged } from './action-admission.ts'
import type { ActionRules } from './action-rules.ts'
import {
  declaredPermission,
  readingPermissionOperation,
  type ReadingExecution,
  type ToolPermissionCheck,
} from './current-tool-permission.ts'

export type Asked = Readonly<{
  principal: ActingForTenantPrincipal
  tenant: TenantId
  /** What it runs, or null for the session itself: the Agent definition may take less than the tenant allows. */
  execution: ReadingExecution
}>

export type ActionStandingPorts = Pick<ForwardRequestPorts, 'release' | 'catalog'> &
  Readonly<{
    rules: ActionRules | undefined
    admission: AdmissionCheck
    permission: ToolPermissionCheck
    resolution: ToolActionResolution<unknown>
    targets: ToolCallTargets
    declarations(tenant: TenantId): readonly PermissionDeclaration[]
  }>

export type Standing = Judged & Readonly<{ under?: ToolGate }>

/** `asks`: a person is asked at each call. `reviews`: another looks at each first. */
export type ActionStands = 'allowed' | 'reviews' | 'asks' | 'denied' | 'unavailable'
/** `gate`: the one it comes to; null where none is declared for it. `isOnce`: a person allowed this one doing of it, and no other. `asksEach`: its owner has a person asked at each, whatever was allowed. */
export type ActionStanding = Readonly<{
  stands: ActionStands
  gate: GateRef | null
  isOnce?: true
  asksEach?: true
  /** What came of having it looked at, in words. */
  said?: string
}>

function gateOf(
  { declarations }: ActionStandingPorts,
  { tenant }: Pick<Asked, 'tenant'>,
  judged: Judged,
  target: string | undefined,
) {
  const { gate: action, capability, definition } = judged
  if (action.kind === 'ungated') return null
  const found = declaredPermission(declarations(tenant), {
    capability,
    definition,
    gate: action.gate,
  })
  if (found === undefined) return null
  const { capabilityId, enforcementKey } = found.interpretation.binding
  return {
    capability: capabilityId,
    key: enforcementKey,
    ...(action.gate.targeted === true && target !== undefined ? { target } : {}),
  }
}

/** By the same judgement a call gets. Nothing is done, and nobody is asked. `by`: what released it. */
export async function stoodAt(
  ports: ActionStandingPorts,
  { principal, tenant, execution }: Asked,
  judged: Standing,
  lands: string | undefined,
  review?: ReviewFact,
): Promise<ActionStanding & Readonly<{ by: string | null }>> {
  const { rules, admission, permission } = ports
  if (rules === undefined) return { stands: 'denied', gate: null, by: null }
  const { effectiveArguments } = judged
  const target = { owner: 'agent', kind: 'reading', key: canonicalText([execution]) }
  const argumentsDigest = effectiveArgumentsOf(effectiveArguments)
  const identity = await identityOf(admission, { principal, tenant }, target, argumentsDigest)
  let by: string | null = null
  const seen: typeof permission = permission && {
    async check(input) {
      const decision = await permission.check(input)
      if (decision.kind === 'allow') ({ by } = decision.release)
      return decision
    },
  }
  const judge = (one: Judged) =>
    judgeStanding({ rules, identity, target, argumentsDigest, permission: seen }, one, of => ({
      principal,
      tenant,
      operation: readingPermissionOperation(execution),
      capability: { ...one.capability },
      definition: { ...one.definition },
      effectiveArguments,
      gate: { ...of },
      ...(of.targeted === true && lands !== undefined ? { target: lands } : {}),
      ...(one.carrier === true ? { carrier: true as const } : {}),
      ...(review === undefined ? {} : { review }),
      origin: { kind: 'session-reading', execution },
    }))
  const { under, ...own } = judged
  const bottom =
    under === undefined
      ? null
      : await judge({ ...own, gate: { kind: 'gate', gate: under }, carrier: true })
  const answer = bottom === null || bottom.kind === 'allow' ? await judge(own) : bottom
  const gate = gateOf(ports, { tenant }, judged, lands)
  const { gate: before } = judged
  const asksEach = before.kind !== 'ungated' && before.gate.ceiling === 'ask'
  const each = asksEach ? { asksEach } : {}
  if (answer.kind === 'allow') {
    const isOnce = by === 'once'
    return { stands: 'allowed', gate, by, ...each, ...(isOnce && { isOnce }) }
  }
  if (answer.kind === 'ask') {
    const { because } = answer
    return { stands: 'asks', gate, by: null, ...each, ...(because && { said: because }) }
  }
  if (answer.kind === 'review') return { stands: 'reviews', gate, by: null }
  const isForNow =
    answer.kind === 'unavailable' || (answer.kind === 'undecidable' && answer.passing === true)
  const said = answer.kind === 'deny' && answer.reason === 'held-back' ? answer.notice : undefined
  return { stands: isForNow ? 'unavailable' : 'denied', gate, by: null, ...(said && { said }) }
}
