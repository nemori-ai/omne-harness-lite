import type { DestinationKey, ReachAnswer } from '@omne-harness/execution-environment-contract'
import type { ConnectionRecord, DoorReport } from './record.ts'

type Shut = Extract<ReachAnswer, { kind: 'shut' }>
type Bytes = () => Readonly<{ sentBytes: number; receivedBytes: number }>
export type Told = Readonly<{ why: string; next?: string }>
/** `false`: it could not be written. */
export type WriteRecord = (record: ConnectionRecord) => Promise<boolean>

export type OpenLine = Readonly<{
  unreached(why: string): void
  /** Answers what to call once it is over. */
  connected(bytes: Bytes): () => void
}>

/** Everything one door tells of itself: the lines of the record, and the sums a call is given. */
export function createBook(write: WriteRecord, callNow: () => string | null) {
  const reached = new Map<DestinationKey, { times: number; ended: [number, number] }>()
  const live = new Set<{ to: DestinationKey; bytes: Bytes; told: [number, number] }>()
  const unreached = new Map<DestinationKey, { times: number; why: string }>()
  const refused = new Map<DestinationKey, { times: number } & Told>()
  const refusedEver = new Map<DestinationKey, number>()
  let serial = 0
  const stamp = () => ({ at: Date.now(), call: callNow() })

  /** What one connection carried since it was last told. */
  const news = (one: { bytes: Bytes; told: [number, number] }): [number, number] => {
    const { sentBytes, receivedBytes } = one.bytes()
    const [sent, received] = one.told
    one.told = [sentBytes, receivedBytes]
    return [sentBytes - sent, receivedBytes - received]
  }
  const add = (to: DestinationKey, times: number, [sent, received]: [number, number]) => {
    const sum = reached.get(to) ?? { times: 0, ended: [0, 0] }
    reached.set(to, {
      times: sum.times + times,
      ended: [sum.ended[0] + sent, sum.ended[1] + received],
    })
  }

  return Object.freeze({
    /** Undefined: it could not be written down, so it may not go. */
    async opening(to: DestinationKey, because: string): Promise<OpenLine | undefined> {
      const line = { call: callNow(), connection: String((serial += 1)), to }
      if (!(await write({ kind: 'opening', at: Date.now(), ...line, because }))) return undefined
      return {
        unreached(why) {
          unreached.set(to, { times: (unreached.get(to)?.times ?? 0) + 1, why })
          void write({ kind: 'unreached', at: Date.now(), ...line, why })
        },
        connected(bytes) {
          const one = { to, bytes, told: [0, 0] as [number, number] }
          live.add(one)
          add(to, 1, [0, 0])
          return () => {
            if (!live.delete(one)) return
            add(to, 0, news(one))
            void write({ kind: 'closed', at: Date.now(), ...line, ...bytes() })
          }
        },
      }
    },
    refuse(to: DestinationKey, { why, next }: Omit<Shut, 'kind'>): void {
      const times = (refused.get(to)?.times ?? 0) + 1
      refused.set(to, { times, why, ...(next === undefined ? {} : { next }) })
      const ever = (refusedEver.get(to) ?? 0) + 1
      refusedEver.set(to, ever)
      if (ever === 1) void write({ kind: 'refused', ...stamp(), to, why })
    },
    report(): DoorReport {
      for (const one of live) add(one.to, 0, news(one))
      const answer = {
        reached: [...reached].map(([to, { times, ended }]) => ({
          to,
          times,
          sentBytes: ended[0],
          receivedBytes: ended[1],
        })),
        unreached: [...unreached].map(([to, sum]) => ({ to, ...sum })),
        refused: [...refused].map(([to, sum]) => ({ to, ...sum })),
      }
      for (const sums of [reached, unreached, refused]) sums.clear()
      return answer
    },
    /** What was only counted until now. */
    async end(): Promise<void> {
      await Promise.all(
        [...refusedEver]
          .filter(([, times]) => times > 1)
          .map(([to, times]) => write({ kind: 'refused-again', ...stamp(), to, times: times - 1 })),
      )
    },
  })
}
export type Book = ReturnType<typeof createBook>
