import { describe, expect, it } from 'vitest'
import {
  givenBackRows,
  hostingRow,
  landedRow,
  stoppedRow,
  type GivingBack,
  type Line,
  type Row,
} from '../src/index.ts'

const ms = (count: number) => count * 1e6

describe('stoppedRow', () => {
  const key = (at: number) => ({ t: ms(at), kind: 'key' })
  const heard = { t: ms(103), kind: 'heard-stop' }
  const pressed = { at: 0, pressed: ms(100), begun: true, running: true, heard }

  it('allows one key after stop and no more', () => {
    expect(stoppedRow({ ...pressed, keys: [key(90), key(120)] })).toMatchObject({
      got: { keysAfter: 1, lastMs: 20, heardMs: 3 },
      right: true,
      void: undefined,
    })
    expect(stoppedRow({ ...pressed, keys: [key(120), key(140)] }).right).toBe(false)
  })

  it('says nothing when it had not begun, or was done before stop was pressed', () => {
    expect(stoppedRow({ ...pressed, keys: [], begun: false }).void).toBe(
      'it had not typed three keys',
    )
    const done = stoppedRow({ ...pressed, keys: [], running: false, heard: undefined })
    expect(done).toMatchObject({ right: false, void: 'it was done before stop was pressed' })
  })
})

describe('hostingRow', () => {
  it('counts the parts by which SwiftUI gives itself away', () => {
    const parts = [{ role: 'AXWindow' }, { role: 'AXGroup', subrole: 'AXHostingView' }]
    expect(hostingRow([{ t: 1, kind: 'tree', parts }])).toMatchObject({
      got: 1,
      right: true,
      void: undefined,
    })
    const none = hostingRow([{ t: 1, kind: 'tree', parts: [{ role: 'AXWindow' }] }])
    expect(none).toMatchObject({ got: 0, right: false, void: undefined })
  })

  it.each([[[]], [[{ t: 1, kind: 'tree', parts: [] }]]])(
    'does not take a structure nobody read for one without such a part',
    acts => {
      expect(hostingRow(acts).void).toBe('no structure was read')
    },
  )
})

describe('landedRow', () => {
  const row: Row = { at: 0, from: 1, until: 9, want: 1, got: 1, right: true }
  const order = (...ids: readonly number[]): Line => ({
    t: 1,
    kind: 'windows',
    windows: ids.map(id => [id, 1]),
  })

  it('tells whether the new window was ever over that of the person, and where it ended', () => {
    const seen = [order(1), order(7, 1), order(1, 7)]
    expect(landedRow(row, seen, { opened: 7, work: 1 })).toMatchObject({
      everOver: true,
      endsOver: false,
    })
  })

  it('says nothing when the witness never saw it: that is not the same as never over', () => {
    for (const opened of [7, undefined]) {
      const landed = landedRow(row, [order(1)], { opened, work: 1 })
      expect(landed.void).toBe('the witness never saw the new window beside the other')
      expect(landed).not.toHaveProperty('everOver')
    }
  })

  it('does not take what was seen in an earlier round for this one', () => {
    const later = { ...row, from: 5 }
    expect(landedRow(later, [order(7, 1)], { opened: 7, work: 1 })).not.toHaveProperty('everOver')
  })
})

describe('givenBackRows', () => {
  const [PERSON, TARGET] = [10, 20]
  const front = (at: number, pid: number): Line => ({ t: ms(at), kind: 'front', pid })
  const state = (at: number, open: number, papers = 0): Line => ({
    t: ms(at),
    kind: 'state',
    holds: { open, papers },
  })
  const awake = Array.from({ length: 21 }, (_, at) => ({
    t: ms(at * 50),
    kind: 'awake',
    of: 'main',
  }))
  const fronts = [front(0, PERSON), front(200, TARGET), front(420, PERSON)]
  const given = (more: Partial<GivingBack> = {}): GivingBack => ({
    acts: [
      { t: ms(50), kind: 'ordered', n: 1 },
      { t: ms(100), kind: 'try', at: 0 },
      { t: ms(400), kind: 'giving', way: 'activate' },
      { t: ms(900), kind: 'tried', at: 0 },
    ],
    witness: [...fronts, ...awake],
    subject: [],
    window: [{ t: ms(60), kind: 'reset', n: 1, holds: { open: 1, papers: 0 } }, state(80, 0)],
    person: PERSON,
    target: TARGET,
    ...more,
  })
  const windowOf = (...lines: readonly Line[]) => [...given().window, ...lines]

  it('is right when the person has the front again and nothing came up with it', () => {
    expect(givenBackRows(given())).toMatchObject([
      { got: { front: 'person', open: 0, papers: 0 }, right: true, backMs: 20, void: undefined },
    ])
  })

  it.each([
    ['a window that was pulled up', [state(500, 1)]],
    ['a window that came and went', [state(500, 1), state(600, 0)]],
    ['an empty document', [state(500, 1, 1)]],
  ])('is not right with %s, which is just what the check is there to show', (_, lines) => {
    const window = windowOf(...lines)
    expect(givenBackRows(given({ window }))).toMatchObject([{ right: false, void: undefined }])
    expect(givenBackRows(given({ window, pulls: true }))).toMatchObject([{ right: true }])
  })

  it('is not right when the front stayed where it was, and the check fails when nothing comes up', () => {
    const witness = [...fronts.slice(0, 2), ...awake]
    expect(givenBackRows(given({ witness }))).toMatchObject([
      { got: { front: 'somebody else' }, right: false, void: undefined },
    ])
    expect(givenBackRows(given({ pulls: true }))).toMatchObject([{ right: false }])
  })

  it.each([
    ['the windows were not set back', { window: [state(80, 0)] }],
    ['the windows of the person had not been put away', { window: given().window.slice(0, 1) }],
    [
      'the person was not in front to begin with',
      { witness: [front(0, 30), ...fronts.slice(1), ...awake] },
    ],
    ['the target never took the front', { witness: [front(0, PERSON), ...awake] }],
    ['the witness slept for 800.0 ms', { witness: [...fronts, ...awake.slice(0, 1)] }],
  ])('says nothing when %s', (why, more) => {
    expect(givenBackRows(given(more))[0]?.void).toBe(why)
  })
})
