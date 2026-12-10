import type { SystemReminderMessage } from '@omne-harness/message'
import { digestOf } from './operations.ts'

/** A frame of a live call as Session keeps it: what the fold reads, never what the producer said. */
export type LiveFrameFact =
  | Readonly<{
      call: string
      kind: 'transcript'
      seq: number
      who: 'caller' | 'model'
      text: string
      /** Where on the upstream clock it was said, as upstream gave it. */
      startMs?: number
      endMs?: number
    }>
  | Readonly<{ call: string; kind: 'gap'; from: number; to: number }>
  | Readonly<{
      call: string
      kind: 'started'
      seq: number
      /** When Model received it, by the wall clock. */
      at?: string
    }>
  | Readonly<{
      call: string
      kind: 'answer' | 'decided' | 'delegation' | 'asleep' | 'awake' | 'command'
      seq: number
    }>
  | Readonly<{
      call: string
      kind: 'ended'
      outcome?: 'completed' | 'interrupted' | 'failed'
      /** Why it failed: the cause Model names, never the upstream's words. */
      reason?: string
    }>

type Folded = Extract<LiveFrameFact, { kind: 'transcript' | 'gap' }>

/** The reminder one take folds of one call: the first and last frame it covers name it. */
export type LiveFold = Readonly<{
  call: string
  first: number
  last: number
  message: SystemReminderMessage
}>

const FOR_MODEL = { toHuman: false, toModel: true } as const

export const foldsInto = (frame: LiveFrameFact): frame is Folded =>
  frame.kind === 'transcript' || frame.kind === 'gap'

const firstOf = (frame: Folded): number => (frame.kind === 'gap' ? frame.from : frame.seq)
const lastOf = (frame: Folded): number => (frame.kind === 'gap' ? frame.to : frame.seq)

function lineOf(frame: Folded): string {
  if (frame.kind === 'gap') return `[frames ${frame.from}-${frame.to} dropped]`
  const { startMs, endMs } = frame
  const when = startMs === undefined || endMs === undefined ? '' : `[${startMs}-${endMs}] `
  return `${when}${frame.who}: ${frame.text}`
}

function reminderOf(call: string, frames: readonly Folded[]): LiveFold {
  const first = firstOf(frames[0]!)
  const last = lastOf(frames.at(-1)!)
  const id = digestOf(['live-fold', call, first, last])
  const text = [`Live call ${call}, frames ${first}-${last}:`, ...frames.map(lineOf)].join('\n')
  return {
    call,
    first,
    last,
    message: {
      id: `msg_${id.slice(0, 40)}`,
      role: 'system_reminder',
      blocks: [{ kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility: FOR_MODEL, text }],
    } as unknown as SystemReminderMessage,
  }
}

/** The frames one take delivered, folded: per call at most one reminder, its lines in frame order. */
export function foldLive(frames: readonly LiveFrameFact[]): readonly LiveFold[] {
  const byCall = new Map<string, Folded[]>()
  for (const frame of frames.filter(foldsInto))
    byCall.set(frame.call, [...(byCall.get(frame.call) ?? []), frame])
  return [...byCall].map(([call, held]) =>
    reminderOf(
      call,
      held.sort((x, y) => firstOf(x) - firstOf(y)),
    ),
  )
}
