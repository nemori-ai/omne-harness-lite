import { Service, type Context } from '@deepseek-ai/cordis'
import { toolCapability } from '../../entry/permission-declarations.ts'
import { releaseToolConsumer } from '../../entry/tool-forward-requests.ts'
import { reachStandingOf } from './reach-standing.ts'
import {
  stoodAt,
  type ActionStanding,
  type ActionStandingPorts,
  type Asked,
  type Standing,
} from './standing-judgement.ts'

export type { ActionStanding, ActionStands, Asked } from './standing-judgement.ts'

export type ToolCallAsked = Readonly<{
  tool: string
  command: string
  /** Why it is made, where the command takes that. */
  intent?: string
  params: unknown
}>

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

export const sessionActionStandingKey = 'sessionActionStanding'

/**
 * Whether a tool of a session would do something for it now, for whoever does it in its place or plans it.
 * @owner apps/harness-server/src/rows/authorization
 */
export class SessionActionStanding extends Service {
  readonly of: (asked: Asked, call: ToolCallAsked) => Promise<ActionStanding>
  readonly reaching: ReturnType<typeof reachStandingOf>

  constructor(
    ctx: Context,
    ports: ActionStandingPorts,
    look?: Parameters<typeof reachStandingOf>[1],
  ) {
    super(ctx, sessionActionStandingKey)
    this.of = actionStandingOf(ports)
    this.reaching = reachStandingOf(ports, look)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionActionStanding: SessionActionStanding
  }
}
