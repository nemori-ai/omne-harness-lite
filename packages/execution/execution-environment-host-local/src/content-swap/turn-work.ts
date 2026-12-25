import { AsyncLocalStorage } from 'node:async_hooks'
import type { EventEmitter } from 'node:events'
import type { FileHandle } from 'node:fs/promises'
import type {
  FacilityResult,
  FileSetAsideAt,
  FileUnsettled,
} from '@omne-harness/execution-environment-contract'
import { unknown } from '../host-paths.ts'

/** `kept`: what another wrote meanwhile. `leftover`: of an earlier change. `ours`: what never came to the name. */
type LandedAs = 'kept' | 'leftover' | 'ours'
type Landed = { readonly at: FileSetAsideAt; readonly as: LandedAs; isTold: boolean }

type TurnWork = {
  readonly stepped: () => void
  readonly landed: Map<string, Landed>
  readonly path: string | undefined
  readonly opened: Set<FileHandle>
  readonly left: { by: Leave | undefined }
}

export type Leave = (file: FileHandle) => void

const current = new AsyncLocalStorage<TurnWork>()

/** The types leave out that it says so. */
export const onceClosed = (file: FileHandle, then: () => void) =>
  void (file as FileHandle & EventEmitter).once('close', then)

/** Counted until it is closed: by the turn it was opened in, or once that is over by who took over. */
export function opened(file: FileHandle): FileHandle {
  const turn = current.getStore()
  if (turn?.left.by !== undefined) turn.left.by(file)
  else if (turn !== undefined) {
    turn.opened.add(file)
    onceClosed(file, () => turn.opened.delete(file))
  }
  return file
}

/** One more thing was done: the turn is given up only when nothing is for a long time. */
export const stepped = () => current.getStore()?.stepped()

export function forPath<T>(path: string, work: () => Promise<T>): Promise<T> {
  const turn = current.getStore()
  return turn === undefined ? work() : current.run({ ...turn, path }, work)
}

export function landed(at: FileSetAsideAt, as: LandedAs): void {
  const turn = current.getStore()
  const path = turn?.path ?? at.path
  turn?.landed.set(at.kept.id, { at: { ...at, path }, as, isTold: false })
}

export function firstTold({ kept: { id } }: FileSetAsideAt): boolean {
  const one = current.getStore()?.landed.get(id)
  if (one === undefined) return true
  if (one.isTold) return false
  return (one.isTold = true)
}

/** False when it was told of already, so that it has to stay. */
export function takenBack({ kept: { id } }: FileSetAsideAt): boolean {
  const turn = current.getStore()
  if (turn?.left.by !== undefined) return false
  turn?.landed.delete(id)
  return true
}

/** The turn ended before the work in it: whether that was done is not known, only what had been set aside by then. */
export class TurnOver extends Error {
  readonly kept: readonly FileSetAsideAt[]
  readonly leftover: readonly FileSetAsideAt[]

  constructor(all: readonly Landed[]) {
    super('nothing was done in the turn for too long')
    const as = (wanted: LandedAs) => all.filter(each => each.as === wanted).map(({ at }) => at)
    this.kept = as('kept')
    this.leftover = as('leftover')
  }
}

export async function untilOver<T>(
  { stepped: step = () => undefined, over }: { stepped?: () => void; over?: Promise<void> },
  { tell, leave }: Readonly<{ tell(aside: FileSetAsideAt): void; leave: Leave }>,
  work: () => Promise<T>,
): Promise<T> {
  const outer = current.getStore()
  const turn: TurnWork = {
    stepped() {
      step()
      outer?.stepped()
    },
    landed: new Map(),
    path: undefined,
    opened: new Set(),
    left: { by: undefined },
  }
  const working = current.run(turn, work)
  if (over === undefined) return working
  const left = over.then(() => {
    turn.left.by = leave
    for (const file of turn.opened) leave(file)
    const all = [...turn.landed.values()]
    current.run(turn, () => {
      for (const { at } of all) tell(at)
    })
    throw new TurnOver(all)
  })
  return Promise.race([working, left])
}

export function unsettledBy(
  requestId: string,
  error: unknown,
): FacilityResult<never> | FileUnsettled {
  if (!(error instanceof TurnOver)) return unknown(requestId)
  const [kept, leftover] = [error.kept.at(-1)?.kept, error.leftover.at(-1)?.kept]
  return {
    kind: 'unknown',
    requestId,
    ...(kept && { kept }),
    ...(leftover && { leftover }),
  }
}
