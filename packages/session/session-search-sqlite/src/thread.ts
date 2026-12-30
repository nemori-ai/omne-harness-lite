import { Worker, type ResourceLimits } from 'node:worker_threads'

export type ThreadCall = Readonly<{ id: number; method: string; args: readonly unknown[] }>
export type ThreadReply = Readonly<{ id: number; result?: unknown; error?: string }>

const EXTENSION = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
/** The file of a thread, named beside this one without its ending. */
export const threadFile = (name: string): URL => new URL(`./${name}.${EXTENSION}`, import.meta.url)

/** What a thread answers: one synchronous method at a time. */
type Methods<S> = { [K in keyof S]: S[K] extends (...args: never[]) => unknown ? S[K] : never }

export type ThreadOptions<S> = Readonly<{
  file: URL
  data: unknown
  /** How long a call may take before the thread counts as hung and is replaced. */
  deadlineOf(method: keyof S): number
  /** How long a thread with no call in flight stays; absent or 0, it stays. */
  idleMs?: number
  /** How large its heap may grow; absent, as large as that of the process. */
  heap?: ResourceLimits
}>

type Waiting = Readonly<{ resolve(value: unknown): void; reject(cause: Error): void }>

// One thread and its calls in flight. A thread that dies, or does not answer in time, fails them;
// the next call starts another.
export function createThread<S>({ file, data, deadlineOf, idleMs = 0, heap }: ThreadOptions<S>) {
  let worker: Worker | null = null
  let serial = 0
  let rest: NodeJS.Timeout | undefined
  const waiting = new Map<number, Waiting>()

  function restLater(): void {
    clearTimeout(rest)
    if (idleMs === 0 || waiting.size > 0 || worker === null) return
    rest = setTimeout(() => {
      if (waiting.size > 0) return
      const thread = worker
      worker = null
      void thread?.terminate()
    }, idleMs)
    rest.unref()
  }

  let closed = false

  function failAll(cause: Error): void {
    for (const call of waiting.values()) call.reject(cause)
    waiting.clear()
    worker = null
  }

  function started(): Worker {
    if (worker !== null) return worker
    const thread = new Worker(file, { workerData: data, ...(heap && { resourceLimits: heap }) })
    thread.on('message', (reply: ThreadReply) => {
      const call = waiting.get(reply.id)
      waiting.delete(reply.id)
      if (reply.error === undefined) call?.resolve(reply.result)
      else call?.reject(new Error(reply.error))
    })
    thread.on('error', cause => {
      if (worker === thread) failAll(cause)
    })
    thread.on('exit', () => {
      if (worker === thread) failAll(new Error('the index thread ended'))
    })
    thread.unref()
    worker = thread
    return thread
  }

  return {
    call<M extends keyof S & string>(
      method: M,
      ...args: Parameters<Methods<S>[M]>
    ): Promise<ReturnType<Methods<S>[M]>> {
      if (closed) return Promise.reject(new Error('the index is closed'))
      return new Promise((resolve, reject) => {
        serial += 1
        const timer = setTimeout(() => {
          const hung = worker
          failAll(new Error('the index thread did not answer in time'))
          void hung?.terminate()
        }, deadlineOf(method))
        timer.unref()
        const settled = <T>(settle: (value: T) => void) => {
          return (value: T) => {
            clearTimeout(timer)
            settle(value)
            restLater()
          }
        }
        waiting.set(serial, {
          resolve: settled(resolve as Waiting['resolve']),
          reject: settled(reject),
        })
        clearTimeout(rest)
        started().postMessage({ id: serial, method, args } satisfies ThreadCall)
      })
    },
    async close(): Promise<void> {
      closed = true
      clearTimeout(rest)
      const thread = worker
      worker = null
      failAll(new Error('the index is closed'))
      await thread?.terminate()
    },
  }
}
