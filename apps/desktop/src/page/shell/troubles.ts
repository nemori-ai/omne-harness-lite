import type { Trouble, TroubleMoment } from '@omne-harness/shell-contract'

const KEPT = 20
const SAYS = 240

const ALLOWS: Readonly<Record<TroubleMoment, string>> = {
  draw: 'a drawing that draws without throwing',
  event: 'a handler that answers without throwing',
}

const words = (thrown: unknown): string => {
  const said =
    thrown instanceof Error
      ? thrown.message === ''
        ? thrown.name
        : `${thrown.name}: ${thrown.message}`
      : typeof thrown === 'string'
        ? thrown
        : safely(thrown)
  const one = said.replace(/\s+/gu, ' ').trim()
  return one.length <= SAYS ? one : `${one.slice(0, SAYS - 1)}…`
}

function safely(thrown: unknown): string {
  try {
    return JSON.stringify(thrown) ?? String(thrown)
  } catch {
    return 'something that cannot be written down'
  }
}

export type Spot = Readonly<{ point: string; key: string; id: string }>

/** What went wrong in the items this shell drew, newest first: it names the place, never who put it. */
export function troubleBook() {
  let kept: readonly Trouble[] = []
  return {
    told: (spot: Spot, moment: TroubleMoment) => (thrown: unknown) => {
      const next: Trouble = {
        ...spot,
        at: [],
        given: words(thrown),
        allows: ALLOWS[moment],
        moment,
      }
      const rest = kept.filter(
        each =>
          !(
            each.point === next.point &&
            each.key === next.key &&
            each.id === next.id &&
            each.moment === next.moment &&
            each.given === next.given
          ),
      )
      kept = [next, ...rest].slice(0, KEPT)
    },
    troubles: (): readonly Trouble[] => kept,
  }
}
