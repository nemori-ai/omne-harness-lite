import { expect, it } from 'vitest'
import { LINE_START, stepLine, type LineEvent, type LineState } from '../src/line-state.ts'

const after = (...events: readonly LineEvent[]) =>
  events.reduce<LineState>((state, event) => stepLine(state, event).state, LINE_START)
const ask = { kind: 'ask' } as const
const end = { kind: 'end' } as const
const late = (ask: number) => ({ kind: 'late', ask }) as const
const heard = (ask: number) => ({ kind: 'heard', ask }) as const

const waiting = after(ask, ask)
const probing = after(ask, ask, late(1))
const gone = after(ask, ask, end)

it.each<[string, LineState, LineEvent, Partial<LineState>, unknown[]]>([
  ['a question waits', LINE_START, ask, { asked: 1, open: [1] }, []],
  ['an answer in time', waiting, heard(1), { open: [2] }, [{ do: 'answer', ask: 1 }]],
  ['an answer nobody asked for', waiting, heard(9), {}, []],
  [
    'the first that is late',
    waiting,
    late(1),
    { asked: 3, open: [2], probe: 3 },
    [
      { do: 'late', ask: 1 },
      { do: 'probe', ask: 3 },
    ],
  ],
  ['one more that is late', probing, late(2), { open: [] }, [{ do: 'late', ask: 2 }]],
  ['one that was late before', probing, late(1), {}, []],
  ['an answer after its time', probing, heard(1), {}, []],
  ['an answer to the probe', probing, heard(3), { probe: null }, []],
  [
    'no answer to the probe',
    probing,
    late(3),
    { open: [], probe: null, gone: true },
    [{ do: 'cut', lost: [2] }],
  ],
  ['the end', waiting, end, { open: [], gone: true }, [{ do: 'cut', lost: [1, 2] }]],
  ['the end once more', gone, end, {}, []],
  ['a question after the end', gone, ask, { asked: 3 }, [{ do: 'cut', lost: [3] }]],
])('%s', (_case, state, event, changed, effects) => {
  expect(stepLine(state, event)).toEqual({ state: { ...state, ...changed }, effects })
})
