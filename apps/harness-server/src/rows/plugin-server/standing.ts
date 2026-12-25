import type { Context } from '@deepseek-ai/cordis'
import { pointsThere, type Kept } from '@omne-harness/plugin-protocol'
import {
  collectAcrossSlots,
  localityKey,
  type Asked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'

export const PLUGIN_SERVER_STATES_TOPIC = 'plugin.server-states'

type States = ReadonlyMap<string, Kept>
type Asking = Readonly<{ slot: string; tenant: string }>
type Told = Readonly<{ states: readonly (readonly [string, Kept])[] }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const isEntry = (entry: unknown): entry is readonly [string, Kept] =>
  Array.isArray(entry) &&
  typeof entry[0] === 'string' &&
  isRecord(entry[1]) &&
  typeof entry[1]['kind'] === 'string' &&
  typeof entry[1]['version'] === 'string'

function toldOf(answer: unknown): Told | undefined {
  if (!isRecord(answer) || !Array.isArray(answer['states'])) return undefined
  const states: unknown[] = answer['states']
  return states.every(isEntry) ? { states } : undefined
}

/** A version is in effect only where every worker has it in effect: a worker that stopped it or could not load it tells why. */
export function standingAcross(here: States, there: readonly States[]): States {
  return new Map(
    Array.from(here, ([name, kept]): [string, Kept] => {
      if (kept.kind !== 'loaded') return [name, kept]
      const others = there.map(states => states.get(name))
      const worse = others.find(
        other =>
          other?.version === kept.version && (other.kind === 'held' || other.kind === 'failed'),
      )
      if (worse !== undefined) return [name, worse]
      if (kept.present === undefined) return [name, kept]
      const loaded = others.flatMap(other =>
        other?.kind === 'loaded' && other.version === kept.version ? [other] : [],
      )
      const present = loaded.reduce((points, other) => {
        const there = pointsThere(other.present)
        return points.filter(point => pointsThere([point]).every(name => there.includes(name)))
      }, kept.present)
      const aside = [kept, ...loaded]
        .flatMap(each => each.aside ?? [])
        .filter(
          (one, index, all) =>
            all.findIndex(
              other => other.point === one.point && other.key === one.key && other.id === one.id,
            ) === index,
        )
      return [name, { ...kept, present, ...(aside.length > 0 && { aside }) }]
    }),
  )
}

/** How every worker stands with the plugins of a tenant, put together; undefined when a worker cannot be asked. */
export async function standingOnSlots(
  here: States,
  slots: readonly string[],
  self: string,
  ask: (slot: string) => Promise<Asked<Told>>,
): Promise<States | undefined> {
  const told = await collectAcrossSlots(slots, self, slot =>
    slot === self ? Promise.resolve({ kind: 'absent' } as const) : ask(slot),
  )
  if (told.kind !== 'answered') return undefined
  return standingAcross(
    here,
    told.answer.map(answer => new Map(answer.states)),
  )
}

/** Each worker counts the failed calls it ran and stops a version by itself; a reader asks the other workers how they stand. */
export function standingOfSlots(
  ctx: Context,
  states: (tenant: string) => States | undefined,
): (tenant: string) => Promise<States | undefined> {
  const held: { body: BodyHandle<Asking, Told> | undefined; locality: Locality | undefined } = {
    body: undefined,
    locality: undefined,
  }
  ctx.inject([localityKey], function pluginServerStates(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Told>(
        PLUGIN_SERVER_STATES_TOPIC,
        asking => ({ kind: 'slot', slot: asking.slot }),
        {
          answer: async ({ tenant }) => ({ states: [...(states(tenant) ?? [])] }),
          unpackAsking: raw =>
            isRecord(raw) && typeof raw['slot'] === 'string' && typeof raw['tenant'] === 'string'
              ? { slot: raw['slot'], tenant: raw['tenant'] }
              : undefined,
          read: toldOf,
          drop: () => undefined,
        },
      )
      Object.assign(held, { body, locality })
      return () => {
        if (held.body === body) Object.assign(held, { body: undefined, locality: undefined })
        body.withdraw()
      }
    }, 'plugin-server.states-slots')
  })
  return async tenant => {
    const here = states(tenant) ?? new Map<string, Kept>()
    const { body, locality } = held
    const self = locality?.selfSlot()
    if (body === undefined || locality === undefined || self === undefined) return here
    return standingOnSlots(here, locality.slots(), self, slot => body.ask({ slot, tenant }))
  }
}
