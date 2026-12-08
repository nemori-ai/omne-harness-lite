import { describe, expect, it } from 'vitest'
import { Suspects } from '../src/fall-suspects.ts'

const ALL = ['t/a', 't/b', 't/idle']
const untraced = { traced: undefined, slotUnits: ALL }

describe('which units a worker that fell was at work on', () => {
  it('none, when it said it worked on nothing and the door gave it nothing: an idle worker that falls blames no unit', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: [] })
    expect(suspects.fell(1, untraced)).toEqual([])
  })

  it('none, when it never answered a beat and the door gave it nothing, or only a request that names no unit', () => {
    expect(new Suspects().fell(1, untraced)).toEqual([])
    const suspects = new Suspects()
    suspects.given(1, undefined)
    expect(suspects.fell(1, untraced)).toEqual([])
  })

  it('the one its last words trace the fall to, whatever else it worked on', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: ['t/a', 't/b'] })
    suspects.given(1, 't/idle')
    expect(suspects.fell(1, { traced: 't/b', slotUnits: ALL })).toEqual(['t/b'])
  })

  it('those it said at its last beat together with those the door gave it since, each once', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: ['t/a'] })
    suspects.given(1, 't/b')
    suspects.given(1, 't/a')
    expect(suspects.fell(1, untraced)).toEqual(['t/a', 't/b'])
  })

  it('what the door gave it is kept over two beats and forgotten at the third', () => {
    const suspects = new Suspects()
    suspects.given(1, 't/a')
    suspects.beat(1, { control: 'pong', working: [] })
    suspects.given(1, 't/b')
    suspects.beat(1, { control: 'pong', working: [] })
    const kept = new Suspects()
    kept.given(1, 't/a')
    kept.beat(1, { control: 'pong', working: [] })
    expect(kept.fell(1, untraced)).toEqual(['t/a'])
    expect(suspects.fell(1, untraced)).toEqual(['t/b'])
  })

  it('every unit of the slot when the worker said its list was too long to tell', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: [], more: true })
    suspects.given(1, 't/new')
    expect(suspects.fell(1, untraced)).toEqual([...ALL, 't/new'])
  })

  it('keeps the last list it heard when a beat is answered without one, and takes only texts from a list', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: ['t/a', 7, null] })
    suspects.beat(1, { control: 'pong' })
    suspects.beat(1, 'pong')
    suspects.beat(1, null)
    suspects.beat(1, { control: 'pong', working: 't/b' })
    expect(suspects.fell(1, untraced)).toEqual(['t/a'])
  })

  it('a unit blamed at the last fall of the slot that came back to it since: blamed again though it looks idle, for a worker that just started cannot tell what an earlier one left under way', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: ['t/a', 't/b'] })
    expect(suspects.fell(1, untraced)).toEqual(['t/a', 't/b'])
    suspects.given(1, 't/a')
    suspects.given(1, 't/idle')
    for (const _beat of [1, 2, 3]) suspects.beat(1, { control: 'pong', working: [] })
    expect(suspects.fell(1, untraced)).toEqual(['t/a'])
    for (const _beat of [1, 2, 3]) suspects.beat(1, { control: 'pong', working: [] })
    expect(suspects.fell(1, untraced)).toEqual([])
  })

  it('a unit blamed at the last fall counts as back when the worker names it at a beat, and only on the slot it was blamed on', () => {
    const suspects = new Suspects()
    suspects.given(1, 't/a')
    expect(suspects.fell(1, untraced)).toEqual(['t/a'])
    suspects.beat(1, { control: 'pong', working: ['t/a'] })
    suspects.given(2, 't/a')
    for (const slot of [1, 1, 1, 2, 2, 2]) suspects.beat(slot, { control: 'pong', working: [] })
    expect(suspects.fell(2, untraced)).toEqual([])
    expect(suspects.fell(1, untraced)).toEqual(['t/a'])
  })

  it('a fall traced to one unit blames that one only, and only that one is watched for coming back', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: ['t/a', 't/b'] })
    expect(suspects.fell(1, { traced: 't/b', slotUnits: ALL })).toEqual(['t/b'])
    suspects.given(1, 't/a')
    suspects.given(1, 't/b')
    for (const _beat of [1, 2, 3]) suspects.beat(1, { control: 'pong', working: [] })
    expect(suspects.fell(1, untraced)).toEqual(['t/b'])
  })

  it('knows nothing of a worker after its fall, and keeps each slot apart', () => {
    const suspects = new Suspects()
    suspects.beat(1, { control: 'pong', working: ['t/a'] })
    suspects.given(1, 't/b')
    suspects.beat(2, { control: 'pong', working: ['t/c'] })
    expect(suspects.fell(1, untraced)).toEqual(['t/a', 't/b'])
    expect(suspects.fell(1, untraced)).toEqual([])
    expect(suspects.fell(2, untraced)).toEqual(['t/c'])
    suspects.given(1, 't/a')
    for (const _beat of [1, 2, 3]) suspects.beat(1, { control: 'pong', working: [] })
    expect(suspects.fell(1, untraced)).toEqual([])
  })
})
