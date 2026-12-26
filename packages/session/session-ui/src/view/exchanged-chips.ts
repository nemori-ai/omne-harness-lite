import { invertedEffects } from '@codemirror/commands'
import { StateEffect, StateField, type Extension } from '@codemirror/state'

/** A thing in the words and a copy of it beside them took each other's place. `id`: that of the copy. */
export type Exchanged = Readonly<{ id: string; isAttached: boolean }>

export const exchanged = StateEffect.define<Exchanged>()

/** Where in the words what is a copy now stood: there it is put when it is pointed at again. */
export const stoodAt = StateField.define<ReadonlyMap<string, number>>({
  create: () => new Map(),
  update(held, { changes, effects, startState }) {
    const left = effects.find(effect => effect.is(exchanged) && effect.value.isAttached)
    if (left === undefined && (held.size === 0 || changes.empty)) return held
    const now = new Map([...held].map(([id, at]) => [id, changes.mapPos(at)]))
    if (left?.is(exchanged)) {
      let from = startState.doc.length
      changes.iterChangedRanges(at => {
        from = Math.min(from, at)
      })
      now.set(left.value.id, changes.mapPos(from, -1))
    }
    return now
  },
})

export const exchanging: Extension = [
  stoodAt,
  invertedEffects.of(({ effects }) =>
    effects.flatMap(effect =>
      effect.is(exchanged)
        ? [exchanged.of({ ...effect.value, isAttached: !effect.value.isAttached })]
        : [],
    ),
  ),
]
