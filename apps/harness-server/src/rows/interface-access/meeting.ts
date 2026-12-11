import type { Inspections } from '@omne-harness/interface-access'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import { meetingOf } from '../../route-request.ts'

/** The ask by which one worker has another ask the clients of a tenant. */
export const INSPECT_TOPIC = 'interface.inspect'

export type InspectHere = Inspections['inspect']

type Peers = Pick<UnitPeers, 'self' | 'ask' | 'answer'>
type Answer = Awaited<ReturnType<InspectHere>>

/** Bytes cross between workers as base64 text; everything else crosses as it is. */
const packed = (value: unknown): unknown => {
  if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString('base64') }
  if (Array.isArray(value)) return value.map(packed)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, packed(each)]))
}

const unpacked = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(unpacked)
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value)
  const [only] = entries
  if (entries.length === 1 && only?.[0] === 'base64' && typeof only[1] === 'string')
    return new Uint8Array(Buffer.from(only[1], 'base64'))
  return Object.fromEntries(entries.map(([key, each]) => [key, unpacked(each)]))
}

/** A look goes to the worker the tenant meets at; where that one cannot be asked, this one asks its own clients. */
export function meetingInspect(
  peers: Peers | undefined,
  running: () => readonly string[],
  here: InspectHere,
): InspectHere {
  return async (tenant, asked, signal) => {
    const meeting = meetingOf(tenant, running())
    if (peers === undefined || meeting === undefined || meeting === peers.self)
      return here(tenant, asked, signal)
    const told = await peers.ask(meeting, INSPECT_TOPIC, packed({ tenant, asked }))
    if (signal?.aborted === true) return { kind: 'cancelled' }
    return told.kind === 'answered'
      ? (unpacked(told.answer) as Answer)
      : here(tenant, asked, signal)
  }
}

/** This worker asks its own clients for another worker; an answer carries its bytes as base64 text. */
export function answerInspections(peers: Peers, here: InspectHere): () => void {
  return peers.answer(INSPECT_TOPIC, async asking => {
    const { tenant, asked } = unpacked(asking) as Readonly<{
      tenant: string
      asked: Parameters<InspectHere>[1]
    }>
    return packed(await here(tenant, asked))
  })
}
