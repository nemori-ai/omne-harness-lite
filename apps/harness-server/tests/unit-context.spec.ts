import { describe, expect, it } from 'vitest'
import { onUnit, unitNow } from '../src/unit-context.ts'

const later = (ms = 1): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

describe('the unit a piece of work is traced to', () => {
  it('is none outside the work of a unit', () => {
    expect(unitNow()).toBeUndefined()
  })

  it('is the unit while its work runs, after a wait, and in a timer the work started; the inner unit where one runs inside another', async () => {
    const seen: (string | undefined)[] = []
    let fired = (): void => {}
    const timer = new Promise<void>(resolve => (fired = resolve))
    await onUnit('t/a', async () => {
      seen.push(unitNow())
      setTimeout(() => {
        seen.push(unitNow())
        fired()
      }, 2)
      await later()
      seen.push(unitNow())
      onUnit('t/b', () => seen.push(unitNow()))
      seen.push(unitNow())
    })
    await timer
    expect(seen).toEqual(['t/a', 't/a', 't/b', 't/a', 't/a'])
    expect(unitNow()).toBeUndefined()
  })

  it('keeps two units that run at the same time apart', async () => {
    const seen = await Promise.all(
      ['t/a', 't/b'].map(unit =>
        onUnit(unit, async () => {
          await later(unit === 't/a' ? 4 : 1)
          return unitNow()
        }),
      ),
    )
    expect(seen).toEqual(['t/a', 't/b'])
  })
})
