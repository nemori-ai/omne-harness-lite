import { fork, type ChildProcess } from 'node:child_process'
import type { News, Order, ProgramSetting } from './wire.ts'

type Asking = Extract<Order, { n: number }>
type Unnumbered = Asking extends infer A ? (A extends unknown ? Omit<A, 'n'> : never) : never

const PROGRAM = new URL(
  import.meta.url.endsWith('.ts') ? './program.ts' : './program.js',
  import.meta.url,
)
const FIRST_WAIT_MS = 100
const LONGEST_WAIT_MS = 30_000

export type ChildInput = Readonly<{
  setting: ProgramSetting
  diagnose(line: string): void
  hear(news: Exclude<News, { news: 'done' }>): void
  /** Answers whether it is still needed; it is then started again, and `back` told. */
  down(): boolean
  back(): Promise<void>
}>

/** Keeps the process of the proxy going. */
export function keepChild({ setting, diagnose, hear, down, back }: ChildInput) {
  const replies = new Map<number, (value: unknown) => void>()
  let child: ChildProcess | undefined
  let serial = 0
  let wait = FIRST_WAIT_MS
  let retry: NodeJS.Timeout | undefined
  let isClosed = false

  const tell = (order: Order) => {
    if (child?.connected === true) child.send(order, () => undefined)
  }
  const received = (news: News) => {
    wait = FIRST_WAIT_MS
    if (news.news !== 'done') return hear(news)
    replies.get(news.n)?.(news.value)
    replies.delete(news.n)
  }
  function ended(gone: ChildProcess, how: string) {
    if (child !== gone) return
    child = undefined
    for (const settle of replies.values()) settle(undefined)
    replies.clear()
    const isNeeded = down()
    if (isClosed) return
    diagnose(`the proxy went down: ${how}`)
    if (!isNeeded) return
    retry = setTimeout(() => {
      start()
      void back()
    }, wait)
    wait = Math.min(wait * 2, LONGEST_WAIT_MS)
  }
  function start(): void {
    if (child !== undefined || isClosed) return
    const began = fork(PROGRAM, [], {
      // It gives back the memory of large transfers; nothing of this process goes along.
      env: { MallocLargeCache: '0' },
      execArgv: [],
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    child = began
    began.stderr?.setEncoding('utf8').on('data', (text: string) => diagnose(text.trimEnd()))
    began.on('message', message => received(message as News))
    began.on('error', error => ended(began, error.message))
    began.once('exit', (code, signal) => ended(began, String(signal ?? code)))
    tell({ order: 'setting', setting })
  }

  return Object.freeze({
    start,
    tell,
    /** Undefined: it went down before it answered. */
    ask: (order: Unnumbered) =>
      new Promise<unknown>(settle => {
        if (child?.connected !== true) return settle(undefined)
        const n = (serial += 1)
        replies.set(n, settle)
        tell({ ...order, n } as Order)
      }),
    async close(): Promise<void> {
      isClosed = true
      clearTimeout(retry)
      const last = child
      if (last === undefined || last.exitCode !== null || last.signalCode !== null) return
      const gone = new Promise<void>(settle => last.once('exit', () => settle()))
      last.kill('SIGKILL')
      await gone
    },
  })
}
