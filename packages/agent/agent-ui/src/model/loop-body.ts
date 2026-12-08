import type { SessionLoopBody } from '@omne-harness/agent-protocol'
import { writeJsonText } from '@omne-harness/json-text'
import { chartOf, type Chart } from './loop-chart.ts'
import type { Standing } from './loop-faces.ts'

const OFFICIAL = 'default'

type Pin = Extract<SessionLoopBody, { kind: 'idle' }>['next']['pin']

const pinOf = (body: SessionLoopBody): Pin => (body.kind === 'idle' ? body.next.pin : body.loop.pin)

export const nameOf = (body: SessionLoopBody): string => {
  const pin = pinOf(body)
  return pin.kind === 'graph' ? '交来的图' : pin.name === OFFICIAL ? '官方环' : pin.name
}

export const isOfficial = (body: SessionLoopBody): boolean => {
  const pin = pinOf(body)
  return pin.kind === 'named' && pin.name === OFFICIAL
}

export function graphOf(body: SessionLoopBody): Chart | null {
  const graph = body.kind === 'idle' ? body.next.graph : body.loop.graph
  return chartOf(JSON.parse(writeJsonText(graph)))
}

export function standingOf(body: SessionLoopBody, ended: boolean): Standing {
  if (body.kind === 'driven') return { kind: 'live', ...body.standing }
  if (body.kind === 'undriven') return { kind: 'unread' }
  if (ended && body.last !== undefined) return { kind: 'ended', ...body.last.standing }
  return { kind: 'resting' }
}
