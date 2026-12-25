import { AsyncLocalStorage } from 'node:async_hooks'
import type {
  FacilityResult,
  FileSetAsideAt,
  FileUnsettled,
} from '@omne-harness/execution-environment-contract'
import { unknown } from '../host-paths.ts'

/** `kept`: what another wrote meanwhile. `leftover`: of an earlier change. `ours`: what never came to the name. */
type LandedAs = 'kept' | 'leftover' | 'ours'
type Landed = { readonly at: FileSetAsideAt; readonly as: LandedAs; isTold: boolean }

/** What goes on in the turns of one change, for whoever has to answer before it comes to its end. */
type TurnWork = {
  readonly stepped: () => void
  readonly landed: Map<string, Landed>
  readonly path: string | undefined
  readonly state: { isOver: boolean }
}

const current = new AsyncLocalStorage<TurnWork>()

/** One more thing was done: the turn is given up only when nothing is for a long time. */
export const stepped = () => current.getStore()?.stepped()

/** What is set aside meanwhile is told of by this path. */
export function forPath<T>(path: string, work: () => Promise<T>): Promise<T> {
  const turn = current.getStore()
  return turn === undefined ? work() : current.run({ ...turn, path }, work)
}

export function landed(at: FileSetAsideAt, as: LandedAs): void {
  const turn = current.getStore()
  const path = turn?.path ?? at.path
  turn?.landed.set(at.kept.id, { at: { ...at, path }, as, isTold: false })
}

/** Whether it was told of for the first time. */
export function firstTold({ kept: { id } }: FileSetAsideAt): boolean {
  const one = current.getStore()?.landed.get(id)
  if (one === undefined) return true
  if (one.isTold) return false
  return (one.isTold = true)
}

/** False when it was told of already, so that it has to stay. */
export function takenBack({ kept: { id } }: FileSetAsideAt): boolean {
  const turn = current.getStore()
  if (turn?.state.isOver) return false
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
  tell: (aside: FileSetAsideAt) => void,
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
    state: { isOver: false },
  }
  const working = current.run(turn, work)
  if (over === undefined) return working
  const left = over.then(() => {
    turn.state.isOver = true
    const all = [...turn.landed.values()]
    current.run(turn, () => {
      for (const { at } of all) tell(at)
    })
    throw new TurnOver(all)
  })
  return Promise.race([working, left])
}

/** What is known of a change whose work did not come to its end. */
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
