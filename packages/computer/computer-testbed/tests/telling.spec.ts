/** @module-tag slow */
// Slow: puts a window with every kind of control on the screen and reads it back off its picture.
import { afterEach, describe, expect, it } from 'vitest'
import { untrueOf, type Told } from '../src/index.ts'
import { MAY_USE_THE_SCREEN, Stage } from './support/stage.ts'

const stages: Stage[] = []
afterEach(() => Promise.all(stages.splice(0).map(stage => stage.close())))

async function toldAndSeen(options: Readonly<Record<string, string>> = {}) {
  const stage = new Stage()
  stages.push(stage)
  const { window } = await stage.subject({ show: 'controls', ...options })
  const told = (await window.first('truth'))['controls'] as readonly Told[]
  const places = Object.fromEntries(
    told.filter(one => one.measure !== undefined).map(one => [one.id, one.box]),
  )
  const id = Number((await window.first('ready'))['window'])
  const seen = await stage.hand('look', { window: id, places: JSON.stringify(places) }).done()
  return { told, seen }
}

describe('the window that tells the truth', { skip: !MAY_USE_THE_SCREEN }, () => {
  it('holds what its picture shows, on every kind of control', async () => {
    const { told, seen } = await toldAndSeen()
    expect(new Set(told.map(one => one.kind)).size).toBeGreaterThanOrEqual(17)
    expect(untrueOf(told, seen)).toEqual([])
  })

  it.each(['field', 'canvas', 'checked', 'high-slider'])(
    'is caught when it lies about %s',
    async lie => {
      const { told, seen } = await toldAndSeen({ lie })
      const pairs = { checked: 'checked', 'high-slider': 'low-slider' }
      expect(untrueOf(told, seen).map(one => one.id)).toEqual([
        pairs[lie as keyof typeof pairs] ?? lie,
      ])
    },
  )
})
