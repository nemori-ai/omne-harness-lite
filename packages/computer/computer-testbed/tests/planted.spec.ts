/** @module-tag slow */
// Slow: starts real windows and a real witness, and disturbs the person on purpose.
import { afterEach, describe, expect, it } from 'vitest'
import { countKeys, judgeSeat, missedClaims, SEAT_PARTS, type Claim } from '../src/index.ts'
import { MAY_USE_THE_SCREEN, Stage } from './support/stage.ts'

const stages: Stage[] = []
const staged = () => {
  const stage = new Stage()
  stages.push(stage)
  return stage
}
afterEach(() => Promise.all(stages.splice(0).map(stage => stage.close())))

describe('the witness', { skip: !MAY_USE_THE_SCREEN }, () => {
  it('sees each of the six parts of the seat being disturbed', async () => {
    const stage = staged()
    const other = await stage.subject()
    const { pid, window } = await stage.person()
    const witness = stage.hand('witness', { seconds: 12 })
    const from = (await witness.first('keyboard')).t
    const planted = await stage.hand('plant', { person: pid, other: other.pid }).done()
    const claims = planted.filter(line => line.kind === 'claim') as unknown as Claim[]
    const to = planted.at(-1)!.t
    const verdict = judgeSeat({
      lines: witness.lines(),
      window: window.lines(),
      person: pid,
      from,
      to,
      claims,
    })
    expect(claims.map(claim => claim.part).sort()).toEqual([...SEAT_PARTS].sort())
    expect(missedClaims(verdict, claims)).toEqual([])
    expect(verdict).toMatchObject({ awake: true, blind: [] })
  })

  it(
    'sees nothing, and every key arrives, while the person types and nobody else acts',
    { tags: ['slow'] },
    async () => {
      const stage = staged()
      const { pid, window } = await stage.person()
      const witness = stage.hand('witness', { seconds: 14 })
      const from = (await witness.first('keyboard')).t
      const typed = await stage.hand('person', { person: pid, keys: 120 }).done()
      const to = typed.at(-1)!.t
      const verdict = judgeSeat({
        lines: witness.lines(),
        window: window.lines(),
        person: pid,
        from,
        to,
      })
      expect(verdict).toEqual({ awake: true, blind: [], disturbances: [] })
      expect(countKeys(typed, window.lines())).toMatchObject({ sent: 120, lost: [], strange: [] })
    },
  )
})
