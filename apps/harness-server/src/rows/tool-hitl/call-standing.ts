import type { Context } from '@deepseek-ai/cordis'
import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import { readToolCallGoing, readToolWaitOpen } from '@omne-harness/tool-storage-sql'
import {
  findAcrossSlots,
  localityKey,
  type Asked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'

export const TOOL_CALL_STANDING_TOPIC = 'tool-hitl.call-standing'

const STANDINGS = ['in-progress', 'ended', 'absent', 'unknown'] as const
/** Absent: the ledger asked keeps no such call, or keeps it as over. */
export type CallStanding = (typeof STANDINGS)[number]
/** One wait of a call, or the call itself when no wait is named. */
export type StandingQuestion = Readonly<{ tenant: string; call: string; wait?: string }>
export type CallStandings = (question: StandingQuestion) => Promise<CallStanding>

const WAIT = { open: 'in-progress', closed: 'ended', absent: 'absent', unknown: 'unknown' } as const
const CALL = { going: 'in-progress', ended: 'absent', unknown: 'unknown' } as const

/** What the ledger of the slot of this process says. */
export function callStandingsHere(
  storage: Pick<SqlStorage, 'read'>,
  slots: () => TenantDomainLookup | undefined,
): CallStandings {
  return async ({ tenant, call, wait }) => {
    const found = await slots()?.lookup({ tenant })
    if (found?.kind !== 'ready') return 'unknown'
    return wait === undefined
      ? CALL[await readToolCallGoing(storage, found.domain, { tenant, call })]
      : WAIT[await readToolWaitOpen(storage, found.domain, { tenant, call, wait })]
  }
}

type Asking = StandingQuestion & Readonly<{ slot: string }>
type Told = Readonly<{ standing: CallStanding }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

function askingOf(raw: unknown): Asking | undefined {
  if (!isRecord(raw)) return undefined
  const { slot, tenant, call, wait } = raw
  if (typeof slot !== 'string' || typeof tenant !== 'string' || typeof call !== 'string')
    return undefined
  if (wait === undefined) return { slot, tenant, call }
  return typeof wait === 'string' ? { slot, tenant, call, wait } : undefined
}

function toldOf(raw: unknown): Told | undefined {
  const standing = isRecord(raw) ? STANDINGS.find(each => each === raw['standing']) : undefined
  return standing === undefined ? undefined : { standing }
}

const askedOf = (standing: CallStanding): Asked<CallStanding> => {
  if (standing === 'absent') return { kind: 'absent' }
  return standing === 'unknown'
    ? { kind: 'unavailable', diagnostic: 'tool-ledger' }
    : { kind: 'answered', answer: standing }
}

/**
 * The call a card belongs to is kept by the slot that ran it, and the person may answer in another
 * worker: each slot is asked, and one that cannot be asked leaves the answer unknown, never ended.
 */
export function callStandingsOnSlots(ctx: Context, here: CallStandings): CallStandings {
  const held: { body?: BodyHandle<Asking, Told>; locality?: Locality } = {}
  ctx.inject([localityKey], function toolCallStandings(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Told>(
        TOOL_CALL_STANDING_TOPIC,
        ({ slot }) => ({ kind: 'slot', slot }),
        {
          answer: async question => ({ standing: await here(question) }),
          unpackAsking: askingOf,
          read: toldOf,
          drop: () => undefined,
        },
      )
      Object.assign(held, { body, locality })
      return () => {
        if (held.body === body) Object.assign(held, { body: undefined, locality: undefined })
        body.withdraw()
      }
    }, 'tool-hitl.call-standing')
  })
  return async question => {
    const { body, locality } = held
    const self = locality?.selfSlot()
    if (body === undefined || locality === undefined || self === undefined) return here(question)
    const found = await findAcrossSlots(locality.slots(), self, async slot => {
      if (slot === self) return askedOf(await here(question))
      const told = await body.ask({ ...question, slot })
      return told.kind === 'answered' ? askedOf(told.answer.standing) : told
    })
    if (found.kind === 'answered') return found.answer
    return found.kind === 'absent' ? 'absent' : 'unknown'
  }
}
