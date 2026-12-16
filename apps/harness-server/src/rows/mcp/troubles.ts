import type { Context } from '@deepseek-ai/cordis'
import {
  ABSENT,
  localityKey,
  matchAsked,
  type Asked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'
import { mcpEventTroublesKey, type Trouble } from './member-look.ts'

export const MCP_TROUBLES_TOPIC = 'mcp.troubles'

type Asking = Readonly<{ tenant: string }>
type Troubles = Readonly<{ items: readonly Trouble[] }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const troubleOf = (value: unknown): Trouble | undefined =>
  isRecord(value) &&
  typeof value['source'] === 'string' &&
  typeof value['type'] === 'string' &&
  typeof value['since'] === 'string' &&
  typeof value['title'] === 'string'
    ? { source: value['source'], type: value['type'], since: value['since'], title: value['title'] }
    : undefined

/** What the holder said of a tenant's troubles: null, not none, when it never looked or cannot be asked. */
export const heldTroubles = (asked: Asked<Troubles>): readonly Trouble[] | null =>
  matchAsked(asked, {
    answered: answer => answer.items,
    absent: () => null,
    unavailable: () => null,
    unknown: () => null,
  })

/** The troubles of a tenant's events, read here or, where this process never looked, from the holder of the tenant. */
export function troublesOnHolder(
  ctx: Context,
): (tenant: string) => Promise<readonly Trouble[] | null> {
  const local = (tenant: string) => ctx.get(mcpEventTroublesKey, false)?.of(tenant) ?? null
  const held: { body: BodyHandle<Asking, Troubles> | undefined } = { body: undefined }
  ctx.inject([localityKey], function mcpTroublesHolder(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Troubles>(
        MCP_TROUBLES_TOPIC,
        asking => ({ kind: 'tenant', tenant: asking.tenant }),
        {
          async answer({ tenant }) {
            const items = local(tenant)
            return items === null ? ABSENT : { items }
          },
          unpackAsking: raw =>
            isRecord(raw) && typeof raw['tenant'] === 'string'
              ? { tenant: raw['tenant'] }
              : undefined,
          read: answer => {
            if (!isRecord(answer) || !Array.isArray(answer['items'])) return undefined
            const items = answer['items'].map(troubleOf)
            return items.every(each => each !== undefined) ? { items } : undefined
          },
          drop: () => undefined,
        },
      )
      held.body = body
      return () => {
        if (held.body === body) held.body = undefined
        body.withdraw()
      }
    }, 'mcp.troubles-holder')
  })
  return async tenant => {
    const body = held.body
    if (body === undefined) return local(tenant)
    return heldTroubles(await body.ask({ tenant }))
  }
}
