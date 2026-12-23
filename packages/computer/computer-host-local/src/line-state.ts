/** The questions to the helper that wait for an answer. `probe` is one of our own: whether the helper is there at all. */
export type LineState = Readonly<{
  asked: number
  open: readonly number[]
  probe: number | null
  gone: boolean
}>

export type LineEvent =
  | Readonly<{ kind: 'ask' | 'end' }>
  /** `heard`: its answer came. `late`: its time is over. */
  | Readonly<{ kind: 'heard' | 'late'; ask: number }>

export type LineEffect =
  | Readonly<{ do: 'send' | 'probe' | 'answer' | 'late'; ask: number }>
  /** The helper is let go, and with it every question that was open. */
  | Readonly<{ do: 'cut'; lost: readonly number[] }>

export const LINE_START: LineState = { asked: 0, open: [], probe: null, gone: false }

type Step = Readonly<{ state: LineState; effects: readonly LineEffect[] }>

const still = (state: LineState): Step => ({ state, effects: [] })
const without = (state: LineState, ask: number): LineState => ({
  ...state,
  open: state.open.filter(each => each !== ask),
})
const cut = (state: LineState, lost: readonly number[]): Step => ({
  state: { ...state, open: [], probe: null, gone: true },
  effects: [{ do: 'cut', lost }],
})

function asked(state: LineState): Step {
  const ask = state.asked + 1
  if (state.gone) return cut({ ...state, asked: ask }, [ask])
  return {
    state: { ...state, asked: ask, open: [...state.open, ask] },
    effects: [{ do: 'send', ask }],
  }
}

/** One application that hangs keeps one question waiting. Only a helper that does not answer the probe is not there. */
function late(state: LineState, ask: number): Step {
  if (state.probe === ask) return cut(state, state.open)
  if (!state.open.includes(ask)) return still(state)
  const next = without(state, ask)
  if (state.probe !== null) return { state: next, effects: [{ do: 'late', ask }] }
  const probe = state.asked + 1
  return {
    state: { ...next, asked: probe, probe },
    effects: [
      { do: 'late', ask },
      { do: 'probe', ask: probe },
    ],
  }
}

function heard(state: LineState, ask: number): Step {
  if (state.probe === ask) return still({ ...state, probe: null })
  // An answer that comes after its time is nobody's.
  if (!state.open.includes(ask)) return still(state)
  return { state: without(state, ask), effects: [{ do: 'answer', ask }] }
}

export function stepLine(state: LineState, event: LineEvent): Step {
  switch (event.kind) {
    case 'ask':
      return asked(state)
    case 'heard':
      return heard(state, event.ask)
    case 'late':
      return late(state, event.ask)
    case 'end':
      return state.gone ? still(state) : cut(state, state.open)
  }
}
