import { expect, it } from 'vitest'

import { layoutLines, type LineRegion } from '../src/linemap/layout.ts'
import { railOf, returnTrack, ROW, runTrack } from '../src/linemap/track.ts'

function region(start: string, stops: string, links: string): LineRegion {
  return {
    start,
    stops: stops.split(' ').map(id => ({ id, body: null })),
    links: links.split(' ').map(link => {
      const [from, to] = link.split(/[>~]/) as [string, string]
      return { from, to, back: link.includes('~') }
    }),
  }
}

const OFFICIAL = layoutLines(
  region(
    'take',
    'take model wait_person compact act finish',
    'take>model model>act model~take model>finish model>compact model>wait_person wait_person~model compact~model act~take finish~take',
  ),
)
const run = (from: string, to: string) =>
  OFFICIAL.runs.find(one => one.from === from && one.to === to)!
const slot = (id: string): number => OFFICIAL.rows.find(row => row.id === id)!.slot

it('gives every slot one row of the canvas and every lane and return lane a place of its own, left to right', () => {
  const rail = railOf(OFFICIAL, false)
  expect(rail.height).toBe(OFFICIAL.span * ROW)
  expect([0, 1, 2].map(rail.row)).toEqual([ROW / 2, ROW * 1.5, ROW * 2.5])
  const places = [rail.back(0), rail.back(1), rail.lane(0), rail.lane(1), rail.lane(2)]
  expect(places).toEqual([...places].sort((one, other) => one - other))
  expect(new Set(places).size).toBe(5)
  expect(rail.back(0)).toBeGreaterThan(0)
  expect(rail.width).toBeGreaterThan(rail.lane(2))
})

it('keeps room for a bracket left of a nested region, and no return gutter where nothing walks back', () => {
  const plain = layoutLines(region('a', 'a b', 'a>b'))
  expect(railOf(plain, true).lane(0)).toBeGreaterThan(railOf(plain, false).lane(0))
  expect(railOf(plain, false).lane(0)).toBeLessThan(railOf(OFFICIAL, false).lane(0))
})

it('sets the beads of a line on its last stretch: beside the stop it reaches, or between two rows of one lane', () => {
  const rail = railOf(OFFICIAL, false)
  const [onRail] = runTrack(OFFICIAL, rail, run('model', 'finish')).beads(1)
  expect(onRail![1]).toBe(rail.row(slot('finish')))
  expect(onRail![0]).toBeGreaterThan(rail.lane(1))
  expect(onRail![0]).toBeLessThan(rail.lane(2))
  const straight = runTrack(OFFICIAL, rail, run('take', 'model')).beads(2)
  expect(straight.map(([x]) => x)).toEqual([rail.lane(0), rail.lane(0)])
  expect(straight[0]![1]).toBeGreaterThan(rail.row(slot('take')))
  expect(straight[1]![1]).toBeGreaterThan(straight[0]![1])
  expect(straight[1]![1]).toBeLessThan(rail.row(slot('model')))
  expect(runTrack(OFFICIAL, rail, run('take', 'model')).beads(0)).toEqual([])
})

it('draws a return lane as one trunk with a branch from each stop that walks back, or as a turn for a stop alone', () => {
  const rail = railOf(OFFICIAL, false)
  const toTake = returnTrack(OFFICIAL, rail, 0, OFFICIAL.returns[0]!)
  expect(toTake.branches.map(branch => branch.from)).toEqual(['model', 'act', 'finish'])
  expect([toTake.trunks.length, toTake.heads.length, toTake.turn]).toEqual([1, 2, null])
  const [bead] = toTake.branches[2]!.drawn.beads(1)
  expect(bead![1]).toBe(rail.row(slot('finish')))
  expect(bead![0]).toBeGreaterThan(rail.back(0))
  expect(bead![0]).toBeLessThan(rail.lane(2))

  const alone = layoutLines(region('wait', 'wait', 'wait~wait'))
  const turn = returnTrack(alone, railOf(alone, false), 0, alone.returns[0]!)
  expect([turn.trunks.length, turn.branches.length, turn.heads.length]).toEqual([0, 0, 2])
  expect(turn.turn?.beads(1)).toHaveLength(1)
})

it('draws a trunk each way when stops above and below walk back to one stop', () => {
  const both = layoutLines(region('a', 'a b c', 'a>b b>c a~b c~b'))
  const track = returnTrack(both, railOf(both, false), 0, both.returns[0]!)
  expect(track.trunks).toHaveLength(2)
  expect(track.branches.map(branch => branch.from)).toEqual(['a', 'c'])
})
