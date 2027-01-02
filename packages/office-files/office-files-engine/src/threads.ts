import { Worker } from 'node:worker_threads'
import type { ReadLimits } from '@omne-harness/office-files'
import type { Cancel, TimeSource } from '@omne-harness/time-source'
import type { Act, Acts, Job } from './reading-thread.ts'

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
/** `failed`: it took too long, or the thread broke. */
export type Ended = 'stopped' | 'failed'
/** `too-large`: the thread ran out of memory over it. */
export type Done<T> = Readonly<{ done: T }> | 'too-large' | Ended

const isOutOfMemory = (error: NodeJS.ErrnoException) => error.code === 'ERR_WORKER_OUT_OF_MEMORY'

/** Threads that read one file each. One that is late, no longer wanted or broken is ended, not waited for. */
export function createReadingThreads(
  { timeMs, heapMegabytes, idleMs }: ThreadLimits,
  time: Pick<TimeSource, 'after'>,
) {
  const all = new Set<Worker>()
  const resting = new Map<Worker, Cancel>()
  let isClosed = false

  function end(worker: Worker): Promise<unknown> {
    resting.get(worker)?.()
    resting.delete(worker)
    return worker.terminate().finally(() => all.delete(worker))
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
    resting.get(rested)?.()
    resting.delete(rested)
    return rested
  }

  function rest(worker: Worker): void {
    if (isClosed) return
    resting.set(
      worker,
      time.after(idleMs, () => void end(worker), { background: true }),
    )
  }

  return {
    ask: <A extends Act>(
      act: A,
      given: Parameters<Acts[A]>[0],
      limits: ReadLimits,
      signal: AbortSignal,
    ): Promise<Done<ReturnType<Acts[A]>>> =>
      answered<ReturnType<Acts[A]>>({ act, given, limits }, signal),
    threads: (): number => all.size,
    async close(): Promise<void> {
      isClosed = true
      await Promise.all([...all].map(end))
    },
  }

  function answered<T>(job: Job, signal: AbortSignal): Promise<Done<T>> {
    if (signal.aborted || isClosed) return Promise.resolve('stopped')
    const worker = taken()
    return new Promise(resolve => {
      const settle = (answer: Done<T>, isAlive = false): void => {
        cancel()
        signal.removeEventListener('abort', onAbort)
        worker.off('message', onAnswer)
        worker.off('error', onError)
        worker.off('exit', onExit)
        if (isAlive) rest(worker)
        else void end(worker)
        resolve(answer)
      }
      const onAnswer = (answer: Readonly<{ done: T }>): void => settle(answer, true)
      const onAbort = (): void => settle('stopped')
      const onExit = (): void => settle(isClosed ? 'stopped' : 'failed')
      const onError = (error: Error): void => settle(isOutOfMemory(error) ? 'too-large' : 'failed')
      const cancel = time.after(timeMs, () => settle('failed'))
      signal.addEventListener('abort', onAbort)
      worker.on('message', onAnswer)
      worker.on('error', onError)
      worker.on('exit', onExit)
      worker.postMessage(job)
    })
  }
}
