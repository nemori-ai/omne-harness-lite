import type { SessionLoopBody, SessionLoopFrame } from '@omne-harness/agent-protocol'

export type LoopProblem = 'not-found' | 'denied' | 'unreadable'
/** What a client knows of the loop of one session: the last body it read or framed, whether it still hears, what went wrong. */
export type LoopView = Readonly<{
  shown: SessionLoopBody | null
  link: 'opening' | 'open' | 'lost'
  problem: LoopProblem | null
}>

export type LoopRead =
  | Readonly<{ outcome: 'succeeded'; body: SessionLoopBody }>
  | Readonly<{ outcome: 'not-found' | 'denied' }>
  | Readonly<{ outcome: string }>

export type LoopEvent =
  | Readonly<{ kind: 'read'; answer: LoopRead }>
  | Readonly<{ kind: 'frame'; frame: SessionLoopFrame }>
  | Readonly<{ kind: 'opened' }>
  | Readonly<{ kind: 'ended'; refused: boolean }>

/** What the driver is to do after a step: read again, open the frames again after a while, or nothing. */
export type LoopEffect = 'read' | 'reopen' | null

export const UNREAD: LoopView = { shown: null, link: 'opening', problem: null }

const later = (one: string, other: string): boolean => BigInt(one) > BigInt(other)

function read(view: LoopView, answer: LoopRead): LoopView {
  if (answer.outcome === 'not-found' || answer.outcome === 'denied')
    return { ...view, shown: null, problem: answer.outcome }
  if (!('body' in answer)) return { ...view, problem: 'unreadable' }
  const { shown } = view
  const { body } = answer
  const newer =
    shown?.kind === 'driven' &&
    body.kind === 'driven' &&
    shown.execution === body.execution &&
    later(shown.revision, body.revision)
  return { ...view, shown: newer ? shown : body, problem: null }
}

function framed(view: LoopView, frame: SessionLoopFrame): readonly [LoopView, LoopEffect] {
  if (frame.kind === 'changed') return [view, 'read']
  const { shown } = view
  const held = shown?.kind === 'driven' || shown?.kind === 'undriven' ? shown : null
  if (held === null || held.execution !== frame.execution) return [view, 'read']
  if (held.kind === 'driven' && !later(frame.revision, held.revision)) return [view, null]
  const { execution, revision, standing } = frame
  return [
    { ...view, shown: { kind: 'driven', execution, loop: held.loop, revision, standing } },
    null,
  ]
}

/** One step of the view: total over every view and every event. */
export function stepLoop(view: LoopView, event: LoopEvent): readonly [LoopView, LoopEffect] {
  switch (event.kind) {
    case 'read':
      return [read(view, event.answer), null]
    case 'frame':
      return framed(view, event.frame)
    case 'opened':
      return [{ ...view, link: 'open' }, null]
    case 'ended':
      return event.refused
        ? [{ ...view, link: 'lost', problem: 'denied', shown: null }, null]
        : [{ ...view, link: 'lost' }, 'reopen']
  }
}
