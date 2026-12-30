import { Service, type Context } from '@deepseek-ai/cordis'
import {
  canonicalText,
  effectiveArgumentsOf,
  type AdmissionCheck,
  type GateRef,
} from '@omne-harness/authorization'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  reachGateOf,
  type ToolActionResolution,
  type ToolDefinition,
  type ToolGate,
} from '@omne-harness/tool-contract'
import { toolCapability, type PermissionDeclaration } from '../../entry/permission-declarations.ts'
import { releaseToolConsumer, type ForwardRequestPorts } from '../../entry/tool-forward-requests.ts'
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

export type ToolCallAsked = Readonly<{
  tool: string
  command: string
  /** Why it is made, where the command takes that. */
  intent?: string
  params: unknown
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

type Standing = Judged & Readonly<{ under?: ToolGate }>

/** The action a call of the tool would do now. */
async function actionOf(
  { release: releaseNow, catalog: catalogNow, resolution }: ActionStandingPorts,
  { principal, tenant }: Asked,
  { tool: name, ...said }: ToolCallAsked,
): Promise<Standing | 'unavailable' | null> {
  const release = releaseNow()
  const catalog = catalogNow()
  if (catalog === undefined || release.kind !== 'trusted') return 'unavailable'
  const access = { principal, tenant }
  const { command } = said
  const consumer = releaseToolConsumer(release)
  const inspected = await catalog.inspect({ ...access, name, command, consumer })
  if ('failure' in inspected) return 'unavailable'
  if (inspected.ok.kind !== 'available') return null
  const definition = inspected.ok.definition.adoption
  const effectiveArguments = JSON.stringify(said)
  const resolved = await resolution.resolve({ ...access, name, definition, effectiveArguments })
  if ('failure' in resolved) return 'unavailable'
  if (resolved.ok.kind !== 'own') return null
  const { gate, target, under, capability = toolCapability(name) } = resolved.ok
  const lands = target === undefined ? {} : { target }
  const bottom = under === undefined ? {} : { under }
  return { capability, definition, effectiveArguments, gate, ...lands, ...bottom }
}

/** `asks`: a person is asked at each call. */
export type ActionStands = 'allowed' | 'asks' | 'denied' | 'unavailable'
/** `gate`: the one it comes to; null where none is declared for it. `isOnce`: a person allowed this one doing of it, and no other. `asksEach`: its owner has a person asked at each, whatever was allowed. */
export type ActionStanding = Readonly<{
  stands: ActionStands
  gate: GateRef | null
  isOnce?: true
  asksEach?: true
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

type Lands = string | undefined

/** By the same judgement a call gets. Nothing is done, and nobody is asked. `by`: what released it. */
async function stoodAt(
  ports: ActionStandingPorts,
  { principal, tenant, execution }: Asked,
  judged: Standing,
  lands: Lands,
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
  if (answer.kind === 'ask') return { stands: 'asks', gate, by: null, ...each }
  const isForNow =
    answer.kind === 'unavailable' || (answer.kind === 'undecidable' && answer.passing === true)
  return { stands: isForNow ? 'unavailable' : 'denied', gate, by: null }
}

/** Whether a tool of a session would do this for it now. */
export const actionStandingOf =
  (ports: ActionStandingPorts) =>
  async (asked: Asked, call: ToolCallAsked): Promise<ActionStanding> => {
    if (ports.rules === undefined) return { stands: 'denied', gate: null }
    const judged = await actionOf(ports, asked, call)
    if (judged === null) return { stands: 'denied', gate: null }
    if (judged === 'unavailable') return { stands: 'unavailable', gate: null }
    const { principal, tenant } = asked
    const { effectiveArguments, definition } = judged
    const landing =
      judged.target === true
        ? await ports.targets.target({ principal, tenant, definition, effectiveArguments })
        : judged.target === undefined
          ? null
          : ({ kind: 'target', ...judged.target } as const)
    if (landing?.kind === 'unavailable') return { stands: 'unavailable', gate: null }
    const lands = landing?.kind === 'target' ? landing.key : undefined
    const { by: _by, ...stands } = await stoodAt(ports, asked, judged, lands)
    return stands
  }

/** A call that runs, as it was fixed when it was accepted. */
export type RunningCall = Readonly<{
  definition: ToolDefinition
  command: string | null
  effectiveArguments: string
}>
export type ReachStanding =
  /** `isKnown`: let through because the tool brings it along, not because somebody decided. */
  | Readonly<{ stands: 'allowed'; by: string; isKnown: boolean }>
  | Readonly<{ stands: Exclude<ActionStands, 'allowed'> }>

/** Whether what a running call started may connect to this destination: as if the call had named it. */
export const reachStandingOf =
  (ports: ActionStandingPorts) =>
  async (
    asked: Asked,
    { definition, command, effectiveArguments }: RunningCall,
    destination: string,
  ): Promise<ReachStanding> => {
    const found = reachGateOf(definition, command)
    if (found === undefined) return { stands: 'denied' }
    const { gate, under } = found
    const judged = {
      capability: toolCapability(definition.name),
      definition: definition.adoption,
      effectiveArguments,
      gate: { kind: 'gate', gate },
      ...(under === undefined ? {} : { under }),
    } as const
    const { stands, by } = await stoodAt(ports, asked, judged, destination)
    if (stands !== 'allowed') return { stands }
    const isKnown = by === 'verdict' && gate.known?.includes(destination) === true
    return { stands, by: by ?? 'rule', isKnown }
  }

export const sessionActionStandingKey = 'sessionActionStanding'

/**
 * Whether a tool of a session would do something for it now, for whoever does it in its place or plans it.
 * @owner apps/harness-server/src/rows/authorization
 */
export class SessionActionStanding extends Service {
  readonly of: (asked: Asked, call: ToolCallAsked) => Promise<ActionStanding>
  readonly reaching: ReturnType<typeof reachStandingOf>

  constructor(ctx: Context, ports: ActionStandingPorts) {
    super(ctx, sessionActionStandingKey)
    this.of = actionStandingOf(ports)
    this.reaching = reachStandingOf(ports)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionActionStanding: SessionActionStanding
  }
}
