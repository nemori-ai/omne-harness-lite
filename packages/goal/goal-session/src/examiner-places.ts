import type { HandAnswer } from '@omne-harness/goal'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  placeOf,
  samePlace,
  type SessionFailure,
  type SessionId,
  type SessionPlace,
} from '@omne-harness/session-contract'
import type { ExaminerCalls, SessionCalls } from './ports.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const NOTHING_ATTACHED = 'the workspaces of the session of the goal were all taken away'
export const MOVED = {
  kind: 'refused',
  detail: 'the session of the goal went to work elsewhere while this was being handed over',
} as const
export const GONE = new Set<SessionFailure['kind']>(['archived', 'frozen', 'denied', 'not-found'])

type Calls = Pick<SessionCalls, 'work'> & Pick<ExaminerCalls, 'checkPlace' | 'create'>

/** Where the sessions that examine work. Null, of the two that ask: it is not known now. */
export function createExaminerPlaces(calls: Calls) {
  async function beside(tenant: TenantId, session: SessionId) {
    const at = { tenant, session }
    const work = await calls.work(at).catch(() => UNAVAILABLE)
    if (work.kind !== 'read' || work.value === null) return null
    const place = placeOf(work.value)
    if (place.emptied === true) return { kind: 'unusable', detail: NOTHING_ATTACHED } as const
    const checked = await calls.checkPlace({ ...at, place }).catch(() => UNAVAILABLE)
    return checked.kind === 'read' ? checked.value : null
  }

  async function worksAt(tenant: TenantId, session: SessionId, place: SessionPlace) {
    const work = await calls.work({ tenant, session }).catch(() => UNAVAILABLE)
    if (work.kind !== 'read') return null
    return work.value !== null && samePlace(placeOf(work.value), place)
  }

  /** Null: the session is there. A conflict is a session made for the same batch with other evidence of its place; `elsewhere`: it is there, and works at another one. */
  async function makeAt(
    at: Omit<Parameters<ExaminerCalls['create']>[0], 'place'>,
    place: SessionPlace,
  ): Promise<HandAnswer | 'elsewhere' | null> {
    const made = await calls.create({ ...at, place }).catch(() => 'unknown' as const)
    if (made === 'unknown') return { kind: 'unknown' }
    if ('ok' in made) return null
    const { kind } = made.failure
    if (GONE.has(kind) || kind === 'invalid') return { kind: 'refused' }
    const there = kind === 'conflict' ? await worksAt(at.tenant, at.session, place) : null
    if (there === null) return { kind: 'unknown' }
    return there ? null : 'elsewhere'
  }

  return { beside, worksAt, makeAt }
}
