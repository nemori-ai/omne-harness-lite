import type { Context } from '@deepseek-ai/cordis'
import { runTimeOf } from '../../entry/time.ts'
import {
  createSlotWords,
  localityKey,
  type Heeded,
  type Locality,
  type SlotWords,
} from '../../locality/index.ts'
import { NOTICED_AFTER_MS } from './held-outbox.ts'

/** Each tenant another process committed in, for a change feed of this process that heeds these commits; nothing without
 *  locality. With a system domain, every tenant at each commit another process made there. */
export function elsewhereOf(
  ctx: Context,
  heeds: Heeded,
): (told: (tenant: string) => void) => () => void {
  const locality = ctx.get(localityKey, false) as Locality | undefined
  return told => {
    if (locality === undefined) return () => undefined
    const signal = locality.signal('access.elsewhere', heeds)
    const unsub = signal.subscribe(told)
    return () => {
      unsub()
      signal.withdraw()
    }
  }
}

/** Two subscriptions ended as one. */
export const bothEnded =
  (first: () => void, second: () => void): (() => void) =>
  () => {
    first()
    second()
  }

export type SaidElsewhere<W> = (hear: (word: W) => void) => () => void

export type Saying<W> = Readonly<{
  topic: string
  needs?: readonly string[]
  read(raw: unknown): W | undefined
  /** Says each change of this process; answers how to stop. */
  own(child: Context, say: (word: W) => void): () => void
}>

/** What the other processes say of a change no commit tells of, and this process's own said to them: once for a burst,
 *  after as long as a commit takes to be noticed. What is heard is not said on. */
export function saidElsewhere<W>(ctx: Context, saying: Saying<W>): SaidElsewhere<W> {
  const listeners = new Set<(word: W) => void>()
  ctx.inject([localityKey, ...(saying.needs ?? [])], function saidToSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const words: SlotWords<W> = createSlotWords({
        locality,
        topic: saying.topic,
        read: saying.read,
        hear: word => listeners.forEach(hear => hear(word)),
        settle: run => runTimeOf(child).after(NOTICED_AFTER_MS, run),
      })
      const stop = saying.own(child, words.tell)
      return () => {
        stop()
        words.withdraw()
      }
    }, `${saying.topic}.said`)
  })
  return hear => {
    listeners.add(hear)
    return () => void listeners.delete(hear)
  }
}
