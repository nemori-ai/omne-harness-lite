import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ContentReference, Representations } from '@omne-harness/media-contract'
import {
  localityKey,
  matchAsked,
  type Asked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'

export const MEDIA_RUNNING_TOPIC = 'media.running'

type Asking = Readonly<{ slot: string; tenant: string; ref: ContentReference }>
type Running = Readonly<{ running: boolean }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** Whether some other worker converts the medium now: unknown when one of them cannot be asked. */
export async function runningElsewhere(
  slots: readonly string[],
  self: string,
  ask: (slot: string) => Promise<Asked<Running>>,
): Promise<boolean | 'unknown'> {
  let unknown = false
  for (const slot of slots) {
    if (slot === self) continue
    const running = matchAsked(await ask(slot), {
      answered: answer => answer.running,
      absent: () => false,
      unavailable: () => undefined,
      unknown: () => undefined,
    })
    if (running === true) return true
    if (running === undefined) unknown = true
  }
  return unknown ? 'unknown' : false
}

/** A medium is converted by one worker at a time; the others read it as running from that worker. */
export function representationsOnSlots(local: Representations, ctx: Context): Representations {
  const held: { body: BodyHandle<Asking, Running> | undefined; locality: Locality | undefined } = {
    body: undefined,
    locality: undefined,
  }
  ctx.inject([localityKey], function mediaRunningSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Running>(
        MEDIA_RUNNING_TOPIC,
        asking => ({ kind: 'slot', slot: asking.slot }),
        {
          async answer(asking) {
            const tenant = tenantCodec.parse(asking.tenant)
            if (!tenant.ok) throw new TypeError('media.running: tenant is not a tenant')
            const here = await local.read({ tenant: tenant.value, ref: asking.ref })
            return { running: 'ok' in here && here.ok.kind === 'running' }
          },
          read: answer =>
            isRecord(answer) && typeof answer['running'] === 'boolean'
              ? { running: answer['running'] }
              : undefined,
          drop: () => undefined,
        },
      )
      Object.assign(held, { body, locality })
      return () => {
        if (held.body === body) Object.assign(held, { body: undefined, locality: undefined })
        body.withdraw()
      }
    }, 'media.running-slots')
  })
  return {
    ensure: input => local.ensure(input),
    watch: input => local.watch(input),
    async read(input) {
      const here = await local.read(input)
      const { body, locality } = held
      const self = locality?.selfSlot()
      if (body === undefined || locality === undefined || self === undefined) return here
      if ('failure' in here || (here.ok.kind !== 'not-started' && here.ok.kind !== 'failed'))
        return here
      const tenant = tenantCodec.encode(input.tenant)
      if (!tenant.ok) return here
      const elsewhere = await runningElsewhere(locality.slots(), self, slot =>
        body.ask({ slot, tenant: tenant.value, ref: input.ref }),
      )
      if (elsewhere === 'unknown')
        throw new Error('media: a worker that may convert the medium cannot be asked')
      return elsewhere ? { ok: { kind: 'running' } } : here
    },
  }
}
