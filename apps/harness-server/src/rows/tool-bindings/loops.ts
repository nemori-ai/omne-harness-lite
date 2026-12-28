import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { OFFICIAL_LOOPS } from '@omne-harness/agent'
import { LIVE_LOOP_NAME } from '@omne-harness/agent-contract'
import {
  attachLoops,
  type BoundLoops,
  type LoopsFailure,
  type LoopSummary,
} from '@omne-harness/agent-tools'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
  loopSelectionText,
  type SessionId,
  type SessionManagement,
} from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import {
  heldLoops,
  LOOP_CATEGORY,
  oneLoop,
  type HeldLoop,
  type LoopLayers,
} from '../agent-loops/catalog.ts'
import { loopFactsFor } from '../agent-adoptions/loop-facts.ts'
import { chosenLoop, loopStandingOf, loopTarget } from '../session-access/loops.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { verifySessionWork, type VerifiedSessionWork } from '../tool-runtime/session-work.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>
export type LoopsPorts = Readonly<{
  session(): Promise<VerifiedSessionWork>
  layers(): Promise<LoopLayers | undefined>
  standing: ReturnType<typeof loopStandingOf>
  facts: ReturnType<typeof loopFactsFor>
  readWork: ReturnType<typeof sessionWorkReaderOf>
  management(): Pick<SessionManagement<unknown>, 'change'> | undefined
}>

type Failed = Readonly<{ failure: LoopsFailure }>
const unavailable = (diagnostic: string): Failed => ({
  failure: { kind: 'unavailable', diagnostic },
})
const NOT_PERMITTED: Failed = { failure: { kind: 'not-permitted' } }
const SELECTABLE = OFFICIAL_LOOPS.filter(({ name }) => name !== LIVE_LOOP_NAME)
const UNREADABLE = 'the loop definitions are not readable now'

const summaryOf = (held: Extract<HeldLoop, { kind: 'held' }>): LoopSummary => ({
  name: held.name,
  summary: held.definition.summary,
  version: held.version,
})

/** The loops of the call's tenant and the selection of its session; `use` and `clear` change it as a person's selection does. */
export function createBoundLoops(parent: Parent, ports: LoopsPorts): BoundLoops {
  const { tenant } = parent

  async function selection() {
    const who = await ports.session()
    if (who.kind === 'denied') return NOT_PERMITTED
    if (who.kind === 'unavailable') return unavailable(who.diagnostic)
    const session = who.session as SessionId
    const work = await ports.readWork({ principal: parent.principal, tenant, session })
    if (work === undefined) return unavailable('the session is not assembled')
    if ('failure' in work)
      return work.failure.kind === 'denied'
        ? NOT_PERMITTED
        : unavailable(`the session answered ${work.failure.kind}`)
    const { adopted: adoption } = work.ok.definition
    return { ok: { session, loop: loopSelectionText(chosenLoop(work.ok)), adoption } }
  }

  async function committed(session: SessionId, name: string | null) {
    const management = ports.management()
    const text = tenantCodec.encode(tenant)
    if (management === undefined) return unavailable('the session is not assembled')
    if (!text.ok) return NOT_PERMITTED
    const { call } = parent
    const operation = deriveSessionOperation({
      kind: 'loop-tool-call',
      tenant: text.value,
      session,
      call,
    })
    const digest = createHash('sha256')
      .update(JSON.stringify([text.value, session, call]))
      .digest('hex')
    const authorization = { owner: 'loops-tool-call', record: call, revision: '1', digest }
    try {
      const result = await management.change({
        principal: parent.principal,
        tenant,
        session,
        operation,
        declaration: { kind: 'loop', name, authorization },
      })
      if ('ok' in result) return { ok: 'selected' as const }
      return result.failure.kind === 'denied'
        ? NOT_PERMITTED
        : unavailable(`the session answered ${result.failure.kind}`)
    } catch {
      return { failure: { kind: 'unknown' } } as const
    }
  }

  return {
    async list() {
      const layers = await ports.layers()
      const held = layers === undefined ? undefined : await heldLoops(layers)
      if (held === undefined || !('ok' in held)) return unavailable(UNREADABLE)
      const tenants = held.ok.flatMap(item => (item.kind === 'held' ? [summaryOf(item)] : []))
      return {
        ok: [...SELECTABLE.map(official => summaryOf({ kind: 'held', ...official })), ...tenants],
      }
    },
    async show(name) {
      const official = SELECTABLE.find(loop => loop.name === name)
      if (name === LIVE_LOOP_NAME) return { failure: { kind: 'refused', reason: 'unknown-name' } }
      const layers = official === undefined ? await ports.layers() : undefined
      const one =
        official !== undefined
          ? { ok: { kind: 'held' as const, ...official } }
          : layers === undefined
            ? undefined
            : await oneLoop(layers, name)
      if (one === undefined || !('ok' in one)) return unavailable(UNREADABLE)
      if (one.ok === null) return { failure: { kind: 'refused', reason: 'unknown-name' } }
      if (one.ok.kind === 'disabled') return { failure: { kind: 'refused', reason: 'disabled' } }
      const { description, points } = one.ok.definition
      return {
        ok: {
          ...summaryOf(one.ok),
          description,
          points: points.map(point => ({
            name: point.name,
            side: point.side,
            allows: [...point.allows],
          })),
        },
      }
    },
    async current() {
      const now = await selection()
      return 'failure' in now ? now : { ok: now.ok.loop }
    },
    async use(name) {
      const now = await selection()
      if ('failure' in now) return now
      if (now.ok.loop === name) return { ok: 'unchanged' }
      const { principal } = parent
      const standing = await ports.standing({ principal, tenant, adoption: now.ok.adoption })
      const facts = ports.facts({ principal, tenant })
      const check = await loopTarget(await ports.layers(), name, standing, facts)
      if (check.kind === 'unavailable') return unavailable(UNREADABLE)
      if (check.kind === 'refused') {
        const { reason, detail } = check
        return reason === 'unknown-name' || reason === 'disabled'
          ? { failure: { kind: 'refused', reason } }
          : { failure: { kind: 'unfit', missing: detail ?? '' } }
      }
      return committed(now.ok.session, name)
    },
    async clear() {
      const now = await selection()
      if ('failure' in now) return now
      if (now.ok.loop === null) return { ok: 'unchanged' }
      const done = await committed(now.ok.session, null)
      return 'failure' in done ? done : { ok: 'cleared' }
    },
  }
}

export function bindReleaseLoops(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  // The agent's selection enters the session as a person's does: through intake.
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const layersOf = askerLayersOf(ctx, LOOP_CATEGORY)
  const bound = createBoundLoops(parent, {
    session: () =>
      verifySessionWork(toolRuntimeHolder(ctx).verifier(), parent.principal, parent.tenant),
    layers: () => layersOf({ tenant: parent.tenant }),
    standing: loopStandingOf(ctx),
    facts: loopFactsFor(ctx),
    readWork: sessionWorkReaderOf(ctx),
    management: () => intake.get(sessionKey, false)?.management,
  })
  return attachLoops(scope, bound)
}
