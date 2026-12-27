/** One row that has to be on a disk as it was last wanted, told as text: one write of it at a time, and again until it is
 * there. A write that did not say it went well may have been done all the same: what the disk has is not known then. */
export type Keeping = Readonly<{
  wanted: string
  disk: string | 'not-known'
  going: 'nothing' | 'write' | 'wait'
  sent: string
}>
export type KeepingEvent =
  | Readonly<{ kind: 'want'; row: string }>
  | Readonly<{ kind: 'wrote'; well: boolean } | { kind: 'again' }>
export type KeepingEffect = Readonly<{ do: 'write'; row: string } | { do: 'wait' }>
type Step = Readonly<{ state: Keeping; effect: KeepingEffect | null }>

export const NO_ROW = 'null'
export const keepingOf = (row: string): Keeping => ({
  wanted: row,
  disk: row,
  going: 'nothing',
  sent: row,
})
export const isThere = ({ going, disk, wanted }: Keeping): boolean =>
  going === 'nothing' && disk === wanted

const next = (state: Keeping): Step =>
  state.disk === state.wanted
    ? { state: { ...state, going: 'nothing' }, effect: null }
    : {
        state: { ...state, going: 'write', sent: state.wanted },
        effect: { do: 'write', row: state.wanted },
      }

export function stepKeeping(state: Keeping, event: KeepingEvent): Step {
  switch (event.kind) {
    case 'want': {
      const wants = { ...state, wanted: event.row }
      return state.going === 'nothing' ? next(wants) : { state: wants, effect: null }
    }
    case 'wrote': {
      if (state.going !== 'write') return { state, effect: null }
      if (event.well) return next({ ...state, disk: state.sent })
      return { state: { ...state, disk: 'not-known', going: 'wait' }, effect: { do: 'wait' } }
    }
    case 'again':
      return state.going === 'wait' ? next(state) : { state, effect: null }
  }
}
