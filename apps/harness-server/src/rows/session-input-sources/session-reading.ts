import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData } from '@omne-harness/plugin-protocol'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { verifySessionWork } from '../tool-runtime/session-work.ts'

const KINDS = ['message.user', 'message.assistant', 'message.tool']
const PAGE_BYTES = 262_144
const PAGES = 4

export type Block = Readonly<{
  kind?: unknown
  callId?: unknown
  outcome?: unknown
  name?: unknown
  arguments?: unknown
  text?: unknown
  visibility?: Readonly<{ toHuman?: unknown; toModel?: unknown }>
}>
export type Asked = Readonly<{ tool: string; arguments: PortData }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTree = (value: unknown): value is JsonValue =>
  isRecord(value) &&
  (value['kind'] === 'object' ? Array.isArray(value['entries']) : 'value' in value)

/** The arguments as plain JSON; a message holds them as a value tree. */
const plain = (value: unknown): PortData =>
  (isTree(value) ? JSON.parse(writeJsonText(value)) : (value ?? null)) as PortData

/** The tool a call is for, and what it hands it: `Tools execute` hands on to the one it names. */
export function calledIn(name: string, given: unknown): Asked {
  const args = plain(given)
  if (name !== 'Tools' || !isRecord(args) || args['command'] !== 'execute')
    return { tool: name, arguments: args }
  const { command: _execute, params, ...beside } = args
  const passed: Readonly<Record<string, unknown>> = {
    ...beside,
    ...(isRecord(params) ? params : {}),
  }
  const { name: target, command: inner, arguments: handed = null } = passed
  const own =
    typeof inner === 'string' && inner !== '' ? { command: inner, params: handed ?? {} } : handed
  return typeof target === 'string'
    ? { tool: target, arguments: own as PortData }
    : { tool: name, arguments: args }
}

export const wordsOf = (blocks: readonly Block[]): readonly string[] =>
  blocks.flatMap(({ kind, text, visibility }) =>
    kind === 'text' && typeof text === 'string' && visibility?.toModel !== false ? [text] : [],
  )

export const away = (reason: string): PortAnswer => ({ outcome: 'unavailable', reason })

type Entry = Readonly<{ kind: string; blocks: readonly Block[] }>

/** Reads the session the caller works in from the newest entry back, a few pages at most, until `take` has enough: undefined then or at the end, the answer when it cannot be read. */
export async function readBack(
  ctx: Context,
  { principal, tenant: tenantRef }: PortCaller,
  take: (entry: Entry) => boolean,
): Promise<PortAnswer | undefined> {
  const tenant = tenantCodec.parse(tenantRef)
  if (!tenant.ok) return away('the tenant cannot be read')
  const verifier = toolRuntimeHolder(ctx).verifier()
  const work = await verifySessionWork(verifier, principal, tenant.value)
  if (work.kind === 'unavailable') return away(work.diagnostic)
  if (work.kind !== 'session') return { outcome: 'refused', reason: 'not-in-a-session' }
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  const service = reader.get(sessionKey, false) as SessionService | undefined
  if (service === undefined) return away('Session is not there now')
  const access = { principal, tenant: tenant.value, session: work.session as SessionId }
  let page = await service.history.begin({
    ...access,
    kinds: KINDS,
    from: null,
    direction: 'backward',
    pageBytes: PAGE_BYTES,
  })
  for (let read = 1; ; read += 1) {
    if ('failure' in page) return away(page.failure.kind)
    for (const { kind, payload } of page.ok.entries) {
      const held = JSON.parse(writeJsonText(payload)) as {
        message?: { blocks?: readonly Block[] }
      }
      if (take({ kind, blocks: held.message?.blocks ?? [] })) return undefined
    }
    if (page.ok.next === null || read >= PAGES) return undefined
    page = await service.history.next({ ...access, cursor: page.ok.next })
  }
}
