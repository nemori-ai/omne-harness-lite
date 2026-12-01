export type AssetRef = Readonly<{ category: string; name: string }>

/** The asset to open now; `seq` is new each time, so asking for the same one again opens it again. */
export type Pointing = AssetRef & Readonly<{ seq: number; returning: boolean }>

/** The assets a person went through by following references, and where that ended. */
export type Trail = Readonly<{
  trail: readonly AssetRef[]
  at: AssetRef | null
  point: Pointing | null
  seq: number
}>

export type TrailEvent =
  | Readonly<{ kind: 'follow'; from: AssetRef; to: AssetRef }>
  | Readonly<{ kind: 'back'; from: AssetRef }>
  /** The asset pointed at is not in its category's list. */
  | Readonly<{ kind: 'missing'; ref: AssetRef }>
  /** From outside the trail: the shell points somewhere, a category is chosen, the tenant changes. */
  | Readonly<{ kind: 'point'; to: AssetRef | null }>

export const NO_TRAIL: Trail = Object.freeze({ trail: [], at: null, point: null, seq: 0 })

export const sameAsset = (left: AssetRef, right: AssetRef): boolean =>
  left.category === right.category && left.name === right.name

const cleared = (state: Trail): Trail => ({ trail: [], at: null, point: null, seq: state.seq })

function arrive(state: Trail, trail: readonly AssetRef[], to: AssetRef, returning: boolean): Trail {
  const seq = state.seq + 1
  const at = { category: to.category, name: to.name }
  return { trail, at, point: { ...at, seq, returning }, seq }
}

/** The trail after one event; see T1 of the design. */
export function stepTrail(state: Trail, event: TrailEvent): Trail {
  switch (event.kind) {
    case 'follow': {
      const { from, to } = event
      if (sameAsset(from, to)) return state
      const onTrail = state.at !== null && sameAsset(state.at, from)
      const base = onTrail ? state.trail : []
      const known = base.findIndex(one => sameAsset(one, to))
      return arrive(state, known >= 0 ? base.slice(0, known) : [...base, from], to, false)
    }
    case 'back': {
      const prev = state.trail.at(-1)
      if (prev === undefined || state.at === null || !sameAsset(state.at, event.from))
        return cleared(state)
      return arrive(state, state.trail.slice(0, -1), prev, true)
    }
    case 'missing': {
      const { point } = state
      if (point === null || !sameAsset(point, event.ref)) return state
      return point.returning ? stepTrail(state, { kind: 'back', from: event.ref }) : cleared(state)
    }
    case 'point':
      return event.to === null ? cleared(state) : arrive(state, [], event.to, false)
  }
}

/** The one before `ref` on the trail, when the trail ends at `ref`. */
export function before(state: Trail, ref: AssetRef): AssetRef | undefined {
  return state.at !== null && sameAsset(state.at, ref) ? state.trail.at(-1) : undefined
}
