import { Worker } from 'node:worker_threads'
import type { Cancel, TimeSource } from '@omne-harness/time-source'
import type { Compared } from '@omne-harness/office-files'
import type { CompareJob, ReadAnswer, ReadJob } from './reading-thread.ts'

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
type Answers = Readonly<{ read: ReadAnswer; compare: Readonly<{ compared: Compared }> }>
type TooLarge = Readonly<{ none: 'too-large' }>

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
    read: (job: ReadJob, signal: AbortSignal): Promise<Answers['read'] | Ended> =>
      given<Answers['read']>(job, signal),
    compare: (
      job: CompareJob,
      signal: AbortSignal,
    ): Promise<Answers['compare'] | TooLarge | Ended> => given<Answers['compare']>(job, signal),
    threads: (): number => all.size,
    async close(): Promise<void> {
      isClosed = true
      await Promise.all([...all].map(end))
    },
  }

  function given<A extends object>(
    job: ReadJob | CompareJob,
    signal: AbortSignal,
  ): Promise<A | TooLarge | Ended> {
    if (signal.aborted || isClosed) return Promise.resolve('stopped')
    const worker = taken()
    return new Promise(resolve => {
      const settle = (answer: A | TooLarge | Ended, isAlive = false): void => {
        cancel()
        signal.removeEventListener('abort', onAbort)
        worker.off('message', onAnswer)
        worker.off('error', onError)
        worker.off('exit', onExit)
        if (isAlive) rest(worker)
        else void end(worker)
        resolve(answer)
      }
      const onAnswer = (answer: A): void => settle(answer, true)
      const onAbort = (): void => settle('stopped')
      const onExit = (): void => settle(isClosed ? 'stopped' : 'failed')
      const onError = (error: Error): void =>
        settle(isOutOfMemory(error) ? { none: 'too-large' } : 'failed')
      const cancel = time.after(timeMs, () => settle('failed'))
      signal.addEventListener('abort', onAbort)
      worker.on('message', onAnswer)
      worker.on('error', onError)
      worker.on('exit', onExit)
      worker.postMessage(job)
    })
  }
}
