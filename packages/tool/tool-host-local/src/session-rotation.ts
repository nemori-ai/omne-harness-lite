import type { DrrQueue } from './environment-policy.ts'

// A tenant's queued work is served a session at a time, in turns: one session's backlog does not
// stand in front of another's. The tenant queue keeps its own list for the selector's counts.
export type SessionRotation = {
  readonly sessions: Map<string, string[]>
  readonly order: string[]
  cursor: number
}

export const createRotation = (): SessionRotation => ({ sessions: new Map(), order: [], cursor: 0 })

const sessionKeyOf = (consumer: Readonly<{ owner: string; work: string }>): string =>
  JSON.stringify([consumer.owner, consumer.work])

/** The next key of this queue, taking turns between the sessions that queued work. */
export function popFrom(
  queue: DrrQueue,
  rotation: SessionRotation | undefined,
): string | undefined {
  if (rotation === undefined) return queue.pending.shift()
  for (let scanned = 0; scanned < rotation.order.length; scanned += 1) {
    const at = (rotation.cursor + scanned) % rotation.order.length
    const session = rotation.order[at]
    const list = session === undefined ? undefined : rotation.sessions.get(session)
    if (list === undefined || list.length === 0) continue
    const key = list.shift()
    rotation.cursor = at + 1
    const index = key === undefined ? -1 : queue.pending.indexOf(key)
    if (index >= 0) queue.pending.splice(index, 1)
    return key
  }
  return queue.pending.shift()
}

type Consumer = Readonly<{ owner: string; work: string }>

export function enqueueSession(
  rotation: SessionRotation | undefined,
  consumer: Consumer,
  key: string,
): void {
  if (rotation === undefined) return
  const session = sessionKeyOf(consumer)
  const list = rotation.sessions.get(session)
  if (list === undefined) {
    rotation.sessions.set(session, [key])
    rotation.order.push(session)
    return
  }
  list.push(key)
}

export function dropSession(
  rotation: SessionRotation | undefined,
  consumer: Consumer,
  key: string,
): void {
  if (rotation === undefined) return
  const list = rotation.sessions.get(sessionKeyOf(consumer))
  if (list === undefined) return
  const index = list.indexOf(key)
  if (index >= 0) list.splice(index, 1)
}
