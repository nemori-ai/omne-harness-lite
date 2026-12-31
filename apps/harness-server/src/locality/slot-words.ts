import type { Locality } from './types.ts'

export type SlotWords<W> = Readonly<{
  /** To every other process; one that is lost is not sent again. */
  tell(word: W): void
  withdraw(): void
}>

export type SlotWordsOptions<W> = Readonly<{
  locality: Pick<Locality, 'body' | 'slots' | 'selfSlot'>
  topic: string
  read(raw: unknown): W | undefined
  hear(word: W): void
}>

type Wire<W> = Readonly<{ slot: string; word: W }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** What a process says to the others of something no commit tells of: each tells its own listeners. */
export function createSlotWords<W>({
  locality,
  topic,
  read,
  hear,
}: SlotWordsOptions<W>): SlotWords<W> {
  const body = locality.body<Wire<W>, true>(topic, ({ slot }) => ({ kind: 'slot', slot }), {
    async answer({ word }) {
      hear(word)
      return true
    },
    unpackAsking(raw) {
      if (!isRecord(raw) || typeof raw['slot'] !== 'string') return undefined
      const word = read(raw['word'])
      return word === undefined ? undefined : { slot: raw['slot'], word }
    },
    read: raw => (raw === true ? true : undefined),
    drop: () => undefined,
  })
  return {
    tell(word) {
      const own = locality.selfSlot()
      for (const slot of locality.slots())
        if (slot !== own) void body.ask({ slot, word }).catch(() => undefined)
    },
    withdraw: () => body.withdraw(),
  }
}
