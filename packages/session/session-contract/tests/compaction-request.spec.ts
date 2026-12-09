import { describe, expect, it } from 'vitest'
import {
  compactionAfterTerminal,
  judgeCompactionRequest,
  type CompactionRequestQuestion,
} from '../src/compaction-request.ts'

const asked = (over: Partial<CompactionRequestQuestion> = {}): CompactionRequestQuestion => ({
  eligible: true,
  replayed: false,
  standing: 'open',
  pending: false,
  run: 'none',
  ...over,
})
const accepted = (starts: string) => ({ kind: 'accepted', starts })

// Table C-1 of the design: what `/compact` is answered, by what the session is doing.
describe('a compaction request, where the session takes it in', () => {
  it('row 1: with no run and no request held it is accepted, and a run that only compacts is started', () => {
    expect(judgeCompactionRequest(asked())).toEqual(accepted('compact-only-run'))
  })

  it('row 2: while a run goes on it is accepted and kept, to compact before the next model request', () => {
    expect(judgeCompactionRequest(asked({ run: 'running' }))).toEqual(
      accepted('before-next-request'),
    )
  })

  it('row 3: a run that ended without another model request leaves the request held, and owes it a run that only compacts', () => {
    expect(compactionAfterTerminal({ pending: true, standing: 'open' })).toBe('compact-only-run')
    expect(compactionAfterTerminal({ pending: false, standing: 'open' })).toBe('nothing')
    for (const standing of ['archived', 'frozen'] as const)
      expect(compactionAfterTerminal({ pending: true, standing })).toBe('nothing')
  })

  it('row 4: while a run is being cancelled or wound up it is accepted and kept until that run ends', () => {
    expect(judgeCompactionRequest(asked({ run: 'ending' }))).toEqual(accepted('after-this-run'))
  })

  it('row 5: with a request held or a compaction under way it recognises that one and keeps no second', () => {
    for (const run of ['none', 'running', 'ending'] as const)
      expect(judgeCompactionRequest(asked({ pending: true, run }))).toEqual({ kind: 'already' })
  })

  it('row 6: the same request replayed is answered by its first receipt, whatever the session does now', () => {
    const now: Partial<CompactionRequestQuestion>[] = [
      {},
      { pending: true },
      { run: 'running' },
      { standing: 'archived' },
    ]
    for (const each of now)
      expect(judgeCompactionRequest(asked({ replayed: true, ...each }))).toEqual({
        kind: 'recalled',
      })
  })

  it('row 7: an archived or frozen session refuses it as it refuses a reload in that standing', () => {
    for (const standing of ['archived', 'frozen'] as const)
      for (const pending of [false, true])
        expect(judgeCompactionRequest(asked({ standing, pending }))).toEqual({
          kind: 'refused',
          as: 'reload-in-this-standing',
        })
  })

  it('row 8: one who may not continue the session is answered as if it were not there, before anything else is told', () => {
    const anything: Partial<CompactionRequestQuestion>[] = [
      {},
      { replayed: true },
      { standing: 'archived' },
      { pending: true },
      { run: 'running' },
    ]
    for (const each of anything)
      expect(judgeCompactionRequest(asked({ eligible: false, ...each }))).toEqual({
        kind: 'refused',
        as: 'absent',
      })
  })

  it('row 9: an agent that asks in its run asks as its session, and is answered as the second row', () => {
    expect(judgeCompactionRequest(asked({ run: 'running', eligible: true }))).toEqual(
      accepted('before-next-request'),
    )
  })

  it('answers no request as a command it does not know', () => {
    const everything = [true, false].flatMap(eligible =>
      [true, false].flatMap(replayed =>
        (['open', 'archived', 'frozen'] as const).flatMap(standing =>
          [true, false].flatMap(pending =>
            (['none', 'running', 'ending'] as const).map(run =>
              judgeCompactionRequest({ eligible, replayed, standing, pending, run }),
            ),
          ),
        ),
      ),
    )
    expect(everything).toHaveLength(72)
    expect(everything.filter(answer => JSON.stringify(answer).includes('no-such-command'))).toEqual(
      [],
    )
  })
})
