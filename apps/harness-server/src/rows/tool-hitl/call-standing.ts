import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import { decodeToolCallId } from '@omne-harness/tool-contract'
import type { ToolInstanceHost } from '@omne-harness/tool-contract/provider'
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
export type CallScheduler = Pick<ToolInstanceHost<unknown>, 'schedule'>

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

type Asking = StandingQuestion & Readonly<{ slot: string; drive?: true }>
type Told = Readonly<{ standing: CallStanding }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

function askingOf(raw: unknown): Asking | undefined {
  if (!isRecord(raw)) return undefined
  const { slot, tenant, call, wait, drive } = raw
  if (typeof slot !== 'string' || typeof tenant !== 'string' || typeof call !== 'string')
    return undefined
  if (wait !== undefined && typeof wait !== 'string') return undefined
  return {
    slot,
    tenant,
    call,
    ...(wait !== undefined && { wait }),
    ...(drive === true && { drive }),
  }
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

async function driven(host: CallScheduler | undefined, question: StandingQuestion) {
  const tenant = tenantCodec.parse(question.tenant)
  const call = decodeToolCallId(question.call)
  if (host === undefined || !tenant.ok || 'failure' in call) return false
  return 'ok' in (await host.schedule({ tenant: tenant.value, call: call.ok }))
}

/**
 * The call a card belongs to is kept by the slot that ran it, and the person may answer in another
 * worker: each slot is asked, and one that cannot be asked leaves the answer unknown, never ended.
 * What is scheduled is driven on by the slot that keeps it.
 */
export function callsOnSlots(
  ctx: Context,
  here: CallStandings,
  host: () => CallScheduler | undefined,
): Readonly<{ standing: CallStandings }> & CallScheduler {
  const held: { body?: BodyHandle<Asking, Told>; locality?: Locality } = {}
  const answered = async (question: Omit<Asking, 'slot'>): Promise<CallStanding> => {
    const standing = await here(question)
    if (question.drive !== true || standing !== 'in-progress') return standing
    return (await driven(host(), question)) ? standing : 'unknown'
  }
  ctx.inject([localityKey], function toolCallStandings(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Told>(
        TOOL_CALL_STANDING_TOPIC,
        ({ slot }) => ({ kind: 'slot', slot }),
        {
          answer: async question => ({ standing: await answered(question) }),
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
  const standing = async (question: Omit<Asking, 'slot'>): Promise<CallStanding> => {
    const { body, locality } = held
    const self = locality?.selfSlot()
    if (body === undefined || locality === undefined || self === undefined)
      return answered(question)
    const found = await findAcrossSlots(locality.slots(), self, async slot => {
      if (slot === self) return askedOf(await answered(question))
      const told = await body.ask({ ...question, slot })
      return told.kind === 'answered' ? askedOf(told.answer.standing) : told
    })
    if (found.kind === 'answered') return found.answer
    return found.kind === 'absent' ? 'absent' : 'unknown'
  }
  return {
    standing,
    async schedule({ tenant, call }) {
      const text = tenantCodec.encode(tenant)
      const found = text.ok ? await standing({ tenant: text.value, call, drive: true }) : 'unknown'
      return found === 'in-progress'
        ? succeed({ queued: true })
        : { failure: { kind: 'unavailable', dependency: 'toolInstanceHost', diagnostic: found } }
    },
  }
}
