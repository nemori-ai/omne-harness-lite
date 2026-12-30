import { describe, expect, it } from 'vitest'
import type { PlaceWaiting } from '../src/cordis.ts'
import { blocksOf, contentsOf, lineOf, type Thing } from '../src/model/blocks.ts'
import type { StandingEntry } from '../src/model/standing.ts'
import { done, entry, instant } from './fixtures/entries.ts'

const at = (minute: number) => instant(`2026-11-18T06:${String(minute).padStart(2, '0')}:00.000Z`)
const note = (place: string, minute: number, more = {}): Thing => ({
  kind: 'entry',
  entry: entry(`${place}-${String(minute)}`, minute, { place, acceptedAt: at(minute), ...more }),
})
const open = (place: string, minute: number): Thing => ({
  kind: 'standing',
  item: { id: place, title: `事项 ${place}`, place, since: at(minute) } as StandingEntry,
})
const waits = (place: string, count: number, minute = 0): Thing => ({
  kind: 'waiting',
  from: {} as never,
  told: { place, count, line: `问 ${place}`, at: minute } satisfies PlaceWaiting,
})
const order = (...things: Thing[]) => blocksOf(things).map(({ place }) => place)
const line = (...things: Thing[]) => lineOf(contentsOf(blocksOf(things)[0]!))

describe('the order of the blocks', () => {
  it('is by what moved last, a notification or something still open, whichever came in first', () => {
    expect(order(note('old', 1), note('new', 9), open('mid', 5))).toEqual(['new', 'mid', 'old'])
  })

  it('something still open neither waits nor presses: it does not go before a strong notification', () => {
    const strong = note('strong', 1, { level: 'strong' })
    expect(order(open('open', 9), strong)).toEqual(['strong', 'open'])
    expect(order(open('open', 9), waits('asked', 1))).toEqual(['asked', 'open'])
  })

  it('a domain that has nothing left to ask of a place makes nothing wait there', () => {
    expect(order(waits('answered', 0), note('new', 9))).toEqual(['new', 'answered'])
    const strong = note('strong', 1, { level: 'strong' })
    expect(order(waits('answered', 0, Number.MAX_SAFE_INTEGER), strong)).toEqual([
      'strong',
      'answered',
    ])
  })
})

describe('what a closed block says is inside', () => {
  it('is the first thing that waits, and how many more when there are more', () => {
    expect(line(waits('a', 1), open('a', 3))).toBe('问 a')
    expect(line(waits('a', 3))).toBe('问 a　另有 2 件')
  })

  it('is what is still open, else the newest open notification, else a settled one', () => {
    const settled = note('a', 8, { title: '办完的', marks: done })
    const news = note('a', 7, { title: '新的' })
    expect(line(settled, news, open('a', 1))).toBe('事项 a')
    expect(line(settled, news)).toBe('新的')
    expect(line(settled)).toBe('办完的')
  })
})
