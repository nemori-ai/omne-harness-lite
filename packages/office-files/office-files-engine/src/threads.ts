import { Worker } from 'node:worker_threads'
import type { ReadAnswer, ReadJob } from './reading-thread.ts'

const FILE = new URL(
  `./reading-thread.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`,
  import.meta.url,
)

export type ThreadLimits = Readonly<{
  /** How long one file may take. */
  timeMs: number
  heapMegabytes: number
  /** How long a thread with nothing to read stays. */
  idleMs: number
}>
export type Read = ReadAnswer | 'late' | 'stopped' | 'broken'

const isOutOfMemory = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ERR_WORKER_OUT_OF_MEMORY'

/** Threads that read one file each. One that is late, no longer wanted or broken is ended, not waited for. */
export function createReadingThreads({ timeMs, heapMegabytes, idleMs }: ThreadLimits) {
  const all = new Set<Worker>()
  const ending = new Set<Worker>()
  const resting = new Map<Worker, NodeJS.Timeout>()
  let isClosed = false

  function end(worker: Worker): Promise<unknown> {
    clearTimeout(resting.get(worker))
    resting.delete(worker)
    ending.add(worker)
    return worker.terminate().finally(() => {
      ending.delete(worker)
      all.delete(worker)
    })
  }

  function started(): Worker {
    const worker = new Worker(FILE, { resourceLimits: { maxOldGenerationSizeMb: heapMegabytes } })
    all.add(worker)
    worker.on('error', () => void end(worker))
    worker.unref()
    return worker
  }

  function taken(): Worker {
    const [rested] = resting.keys()
    if (rested === undefined) return started()
    clearTimeout(resting.get(rested))
    resting.delete(rested)
    return rested
  }

  function rest(worker: Worker): void {
    if (ending.has(worker) || !all.has(worker)) return
    const timer = setTimeout(() => void end(worker), idleMs)
    resting.set(worker, timer.unref())
  }

  return {
    read(job: ReadJob, signal: AbortSignal): Promise<Read> {
      if (signal.aborted || isClosed) return Promise.resolve('stopped')
      const worker = taken()
      return new Promise(resolve => {
        const settle = (read: Read): void => {
          clearTimeout(timer)
          signal.removeEventListener('abort', onAbort)
          worker.off('message', settle)
          worker.off('error', onError)
          worker.off('exit', onExit)
          if (typeof read === 'string') void end(worker)
          else rest(worker)
          resolve(read)
        }
        const onAbort = (): void => settle('stopped')
        const onExit = (): void => settle(isClosed ? 'stopped' : 'broken')
        const onError = (error: unknown): void =>
          settle(isOutOfMemory(error) ? { none: 'too-large' } : 'broken')
        const timer = setTimeout(() => settle('late'), timeMs)
        signal.addEventListener('abort', onAbort)
        worker.on('message', settle)
        worker.on('error', onError)
        worker.on('exit', onExit)
        worker.postMessage(job)
      })
    },
    threads: (): number => all.size,
    async close(): Promise<void> {
      isClosed = true
      await Promise.all([...all].map(end))
    },
  }
}
