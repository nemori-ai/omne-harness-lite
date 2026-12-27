import type { TimeSource } from '@omne-harness/time-source'
import type { WorkspaceContents } from '@omne-harness/workspace-contract'

export type ReadingLimits = Readonly<{ maxConcurrent: number; waitMs: number }>
export type PortContents = Pick<WorkspaceContents, 'list' | 'read' | 'find' | 'spelled'>

const TOO_LONG = Object.freeze({
  kind: 'unavailable' as const,
  diagnostic: 'too many files are being read for plugins now; ask again',
})

/** Every read made for the code of a plugin takes a turn, of one number for the whole process: in the order they came, and one that waited too long is answered so. */
export function readingInTurn(
  contents: PortContents,
  { maxConcurrent, waitMs }: ReadingLimits,
  time: Pick<TimeSource, 'after'>,
): PortContents {
  const waiting = new Set<() => void>()
  let running = 0

  function entered(): Promise<boolean> {
    if (running < maxConcurrent) {
      running += 1
      return Promise.resolve(true)
    }
    return new Promise(resolve => {
      const giveUp = time.after(
        waitMs,
        () => {
          waiting.delete(goOn)
          resolve(false)
        },
        { background: true },
      )
      const goOn = () => {
        giveUp()
        resolve(true)
      }
      waiting.add(goOn)
    })
  }

  function left(): void {
    const [next] = waiting
    if (next === undefined) running -= 1
    else {
      waiting.delete(next)
      next()
    }
  }

  async function inTurn<T>(read: () => Promise<T>): Promise<T | typeof TOO_LONG> {
    if (!(await entered())) return TOO_LONG
    try {
      return await read()
    } finally {
      left()
    }
  }

  return {
    list: (at, asked) => inTurn(() => contents.list(at, asked)),
    read: (at, range, signal) => inTurn(() => contents.read(at, range, signal)),
    find: (at, asked) => inTurn(() => contents.find(at, asked)),
    spelled: at => inTurn(() => contents.spelled(at)),
  }
}
