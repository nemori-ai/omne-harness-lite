import type { Context } from '@deepseek-ai/cordis'
import { holdRunTime, hostTime } from '../../src/entry/time.ts'
import { createBody, localityKey, type BodyPeers } from '../../src/locality/index.ts'

/** The workers of one deployment that can ask each other, without the processes: what crosses is copied, as over a socket. */
export function slotPeers(names: readonly string[]) {
  const answers = new Map<string, Parameters<BodyPeers['answer']>[1]>()
  const sent: unknown[] = []
  const peersOf = (self: string): BodyPeers => ({
    self,
    answer: (topic, by) => {
      answers.set(`${self}/${topic}`, by)
      return () => void answers.delete(`${self}/${topic}`)
    },
    async ask(owner, topic, asking) {
      sent.push(asking)
      const by = answers.get(`${owner}/${topic}`)
      if (by === undefined) throw new Error('no such process')
      return { kind: 'answered', answer: await by(structuredClone(asking)) }
    },
    holderOf: async () => null,
  })
  return {
    sent,
    answerOf: (name: string, topic: string) => answers.get(`${name}/${topic}`),
    /** Makes a tree the one of this worker. */
    seat(ctx: Context, name: string): void {
      const peers = peersOf(name)
      holdRunTime(ctx, hostTime())
      ctx.provide(localityKey)
      ctx.set(localityKey, {
        body: (topic: string, of: never, here: never) =>
          createBody(() => peers, new Set(), topic, of, here),
        slots: () => names,
        selfSlot: () => name,
      } as never)
    },
  }
}
