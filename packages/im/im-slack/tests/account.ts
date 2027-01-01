import type {
  AccountAccess,
  AccountFault,
  Heard,
  ImLink,
  LinkState,
  Press,
} from '@omne-harness/im-contract'
import { createSlackProvider } from '../src/index.ts'
import { KEYS, startSlack, type SlackOptions, type StandIn } from './stand-in/slack.ts'

/** Retries come fast enough to be waited for. */
export const FAST = { retriesMs: [20, 200, 400], ackMs: 300 } as const
export const until = async (holds: () => boolean, ms = 8_000): Promise<void> => {
  const end = Date.now() + ms
  while (!holds()) {
    if (Date.now() > end) throw new Error('it did not come to hold in time')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

export async function connected(options: SlackOptions = {}) {
  const slack = await startSlack({ ...FAST, ...options })
  const provider = createSlackProvider({ apiUrl: slack.apiUrl, timeoutMs: 2_000 })
  const access = (more: Partial<AccountAccess> = {}): AccountAccess => ({
    account: 'a',
    options: {},
    keys: KEYS,
    signal: new AbortController().signal,
    ...more,
  })
  return { slack, provider, access }
}

/** One who writes down what is heard, by its id, and can be made to fail. */
export function ledger() {
  const heard: Heard[] = []
  const book = {
    heard,
    ids: new Set<string>(),
    arrivals: 0,
    states: [] as LinkState[],
    faults: [] as AccountFault[],
    moves: [] as string[],
    presses: [] as Press[],
    cursor: null as string | null,
    fails: 0,
    goingOn: [] as { place: string | null; topic: string | null; sent: string[] }[],
    on: {
      async taken(one: Heard, cursor: string | null) {
        book.arrivals += 1
        if (book.fails > 0) {
          book.fails -= 1
          throw new Error('the storage is away')
        }
        book.cursor = cursor
        if (book.ids.has(one.id)) return
        book.ids.add(one.id)
        heard.push(one)
      },
      async pressed(press: Press): Promise<void> {
        book.presses.push(press)
      },
      async moved(place: string, now: 'out' | 'in') {
        book.moves.push(`${place} ${now}`)
      },
      goingOn: async () => book.goingOn,
      state: (now: LinkState) => void book.states.push(now),
      lost: (fault: AccountFault) => void book.faults.push(fault),
    },
    said: () => heard.filter(({ from }) => from.kind !== 'bot'),
  }
  return book
}
export type Ledger = ReturnType<typeof ledger>
export type Open = Readonly<{ slack: StandIn; link: ImLink }>
