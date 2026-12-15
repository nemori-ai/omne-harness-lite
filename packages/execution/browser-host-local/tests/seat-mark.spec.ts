import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SEAT_MARK_FILE,
  SEAT_MARK_POLL_MS,
  seatMarkAt,
  type SeatMarkTimers,
} from '../src/seat-mark.ts'

const dirs: string[] = []
const stateDirectory = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'omne-seat-mark-')))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

class Ticks implements SeatMarkTimers {
  readonly runs: { ms: number; run: () => void }[] = []
  stopped = 0
  every(ms: number, run: () => void) {
    this.runs.push({ ms, run })
    return () => {
      this.stopped += 1
    }
  }
  tick() {
    for (const { run } of this.runs) run()
  }
}

describe('the mark that the seat of this machine was touched', () => {
  it('is absent until one worker writes it, then every reader of the same run sees it', () => {
    const dir = stateDirectory()
    const one = seatMarkAt(dir, 'run-1')
    const other = seatMarkAt(dir, 'run-1')
    expect(one.read()).toBeUndefined()
    one.write('window-shown', '2026-12-15T00:00:00.000Z')
    expect(other.read()).toBe('window-shown')
  })

  it.each(['became-active', 'window-shown', 'pasteboard-changed', 'self-check-failed'] as const)(
    'reads back a mark of the way %s',
    which => {
      const dir = stateDirectory()
      seatMarkAt(dir, 'run-1').write(which, '2026-12-15T00:00:00.000Z')
      expect(seatMarkAt(dir, 'run-1').read()).toBe(which)
    },
  )

  it('stops watching on the system clock when asked, and says nothing after', async () => {
    const dir = stateDirectory()
    const seen: string[] = []
    seatMarkAt(dir, 'run-1').watch(which => seen.push(which))()
    seatMarkAt(dir, 'run-1').write('window-shown', '2026-12-15T00:00:00.000Z')
    await new Promise(resolve => setTimeout(resolve, SEAT_MARK_POLL_MS * 2))
    expect(seen).toEqual([])
  })

  it('tells a watcher on the system clock within a poll', async () => {
    const dir = stateDirectory()
    const seen: string[] = []
    const stop = seatMarkAt(dir, 'run-1').watch(which => seen.push(which))
    seatMarkAt(dir, 'run-1').write('window-shown', '2026-12-15T00:00:00.000Z')
    await new Promise(resolve => setTimeout(resolve, SEAT_MARK_POLL_MS * 2))
    stop()
    expect(seen).toEqual(['window-shown'])
  })

  it('does not count in a later run of the server', () => {
    const dir = stateDirectory()
    seatMarkAt(dir, 'run-1').write('became-active', '2026-12-15T00:00:00.000Z')
    expect(seatMarkAt(dir, 'run-2').read()).toBeUndefined()
  })

  it('keeps the first way the seat was touched in a run', () => {
    const dir = stateDirectory()
    const mark = seatMarkAt(dir, 'run-1')
    mark.write('pasteboard-changed', '2026-12-15T00:00:00.000Z')
    mark.write('window-shown', '2026-12-15T00:00:01.000Z')
    expect(mark.read()).toBe('pasteboard-changed')
    expect(JSON.parse(readFileSync(join(dir, SEAT_MARK_FILE), 'utf8'))).toEqual({
      run: 'run-1',
      which: 'pasteboard-changed',
      at: '2026-12-15T00:00:00.000Z',
    })
  })

  it.each([
    ['not JSON', 'touched'],
    ['not an object', '"run-1"'],
    ['a way that is not one', JSON.stringify({ run: 'run-1', which: 'printed' })],
  ])('reads a file that is %s as no mark', (_name, content) => {
    const dir = stateDirectory()
    writeFileSync(join(dir, SEAT_MARK_FILE), content)
    expect(seatMarkAt(dir, 'run-1').read()).toBeUndefined()
  })

  it('tells a watcher once, at the poll after another worker writes it, and stops when asked', () => {
    const dir = stateDirectory()
    const ticks = new Ticks()
    const seen: string[] = []
    const stop = seatMarkAt(dir, 'run-1', ticks).watch(which => seen.push(which))
    expect(ticks.runs.map(each => each.ms)).toEqual([SEAT_MARK_POLL_MS])
    ticks.tick()
    expect(seen).toEqual([])
    seatMarkAt(dir, 'run-1').write('became-active', '2026-12-15T00:00:00.000Z')
    ticks.tick()
    ticks.tick()
    expect(seen).toEqual(['became-active'])
    stop()
    expect(ticks.stopped).toBe(1)
  })
})
