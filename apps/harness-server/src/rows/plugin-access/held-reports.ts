import type { Context } from '@deepseek-ai/cordis'
import type { ReportedClient } from '@omne-harness/plugin-access'
import {
  ABSENT,
  localityKey,
  matchAsked,
  type Asked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'

export const PLUGIN_REPORTS_TOPIC = 'plugin.reports'

type Asking = Readonly<{ tenant: string }>
type Told = Readonly<{ clients: readonly ReportedClient[] }>
export type HeldReports = readonly ReportedClient[] | 'unavailable'

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** What the holder of a tenant said of its clients; a holder that cannot be asked leaves them unknown, never empty. */
export function heldReportsOf(asked: Asked<Told>, here: () => HeldReports): HeldReports {
  return matchAsked<Told, HeldReports>(asked, {
    answered: told => told.clients,
    absent: here,
    unavailable: () => 'unavailable',
    unknown: () => 'unavailable',
  })
}

/** The clients of a tenant report to the process that holds it; the others ask that process. */
export function reportsOnHolder(
  ctx: Context,
  reportsOf: (tenant: string) => readonly ReportedClient[],
): (tenant: string) => Promise<HeldReports> {
  const held: { body: BodyHandle<Asking, Told> | undefined } = { body: undefined }
  ctx.inject([localityKey], function pluginReportsHolder(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Told>(
        PLUGIN_REPORTS_TOPIC,
        asking => ({ kind: 'tenant', tenant: asking.tenant }),
        {
          async answer({ tenant }) {
            return (await locality.ownsTenant(tenant)) ? { clients: reportsOf(tenant) } : ABSENT
          },
          unpackAsking: raw =>
            isRecord(raw) && typeof raw['tenant'] === 'string'
              ? { tenant: raw['tenant'] }
              : undefined,
          read: answer =>
            isRecord(answer) && Array.isArray(answer['clients'])
              ? { clients: answer['clients'] as readonly ReportedClient[] }
              : undefined,
          drop: () => undefined,
        },
      )
      held.body = body
      return () => {
        if (held.body === body) held.body = undefined
        body.withdraw()
      }
    }, 'plugin-access.reports-holder')
  })
  return async tenant => {
    const body = held.body
    const here = () => reportsOf(tenant)
    return body === undefined ? here() : heldReportsOf(await body.ask({ tenant }), here)
  }
}
