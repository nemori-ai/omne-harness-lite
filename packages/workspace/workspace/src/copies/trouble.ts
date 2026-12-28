import { because, type CopyTrouble } from '@omne-harness/workspace-contract'
import type { StoreAnswer, StoreRead } from '../store.ts'

/** What is needed cannot be had: `now` it cannot, or it `never` will by asking again. */
export class Hindered extends Error {
  readonly is: 'now' | 'never'
  readonly side: 'source' | 'copy'
  constructor(is: 'now' | 'never', why: string, side: 'source' | 'copy' = 'source') {
    super(why)
    this.is = is
    this.side = side
  }
}

export async function ofCopy<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof Hindered ? new Hindered(error.is, error.message, 'copy') : error
  }
}

export function kept<T extends { kind: string }>(answer: T): Exclude<T, CopyTrouble> {
  const trouble = answer as unknown as CopyTrouble
  switch (trouble.kind) {
    case 'unsupported':
      throw new Hindered('never', trouble.reason)
    case 'gone':
      throw new Hindered('never', because('checkpoint-gone', trouble.checkpoint))
    case 'unavailable':
      throw new Hindered('now', trouble.reason)
    default:
      return answer as Exclude<T, CopyTrouble>
  }
}

export function readIn<T>(read: StoreRead<T>): T {
  if (read.kind !== 'read') throw new Hindered('now', because('store-away'))
  return read.value
}

/** Whether it was written is not known when the answer was lost: every script says the same when it is asked again. */
export function committed<T>(answer: StoreAnswer<T>): T {
  if (answer.kind !== 'committed') throw new Hindered('now', because('store-away'))
  return answer.value
}
