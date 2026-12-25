import { describe, expect, it } from 'vitest'
import { UnitActivity, WORKING_LIMIT, unitKeyOf } from '../src/unit-activity.ts'

describe('what a worker tells the daemon it is at work on', () => {
  it('nothing while nothing runs and nothing was touched', () => {
    expect(new UnitActivity(() => undefined).beat()).toEqual({ working: [], running: [] })
  })

  it('a unit with a run open at every beat until the run ends, and for two beats after that', () => {
    const activity = new UnitActivity(() => undefined)
    activity.opened('t/a')
    expect([activity.beat(), activity.beat(), activity.beat()]).toEqual([
      { working: ['t/a'], running: ['t/a'] },
      { working: ['t/a'], running: ['t/a'] },
      { working: ['t/a'], running: ['t/a'] },
    ])
    activity.closed('t/a')
    expect([activity.beat(), activity.beat(), activity.beat()]).toEqual([
      { working: ['t/a'], running: [] },
      { working: ['t/a'], running: [] },
      { working: [], running: [] },
    ])
  })

  it('a unit that was only touched for two beats, each unit once and in order', () => {
    const activity = new UnitActivity(() => undefined)
    activity.touched('t/b')
    activity.touched('t/a')
    activity.touched('t/b')
    activity.opened('t/c')
    expect([activity.beat(), activity.beat(), activity.beat()]).toEqual([
      { working: ['t/a', 't/b', 't/c'], running: ['t/c'] },
      { working: ['t/a', 't/b', 't/c'], running: ['t/c'] },
      { working: ['t/c'], running: ['t/c'] },
    ])
  })

  it('says only that there is more once the list is over the limit, and the whole list at the limit', () => {
    const activity = new UnitActivity(() => undefined)
    for (let at = 0; at < WORKING_LIMIT; at += 1) activity.opened(`t/${String(at)}`)
    expect(activity.beat().working).toHaveLength(WORKING_LIMIT)
    activity.opened('t/one-more')
    expect(activity.beat()).toEqual({ working: [], more: true })
  })

  it('reads a commit of a session by what it wrote: a run under way opens the unit, its end closes it, anything else only touches it', () => {
    const activity = new UnitActivity(() => undefined)
    activity.committed('t/a', ['message.user', 'run.started'])
    activity.committed('t/b', ['session.mode-changed'])
    activity.committed('t/c', ['run.attempt-started'])
    activity.beat()
    activity.beat()
    expect(activity.beat()).toEqual({ working: ['t/a', 't/c'], running: ['t/a', 't/c'] })
    activity.committed('t/a', ['run.call-recorded', 'run.terminal'])
    activity.committed('t/c', ['call.bound'])
    activity.beat()
    activity.beat()
    expect(activity.beat()).toEqual({ working: ['t/c'], running: ['t/c'] })
  })

  it('names a unit as the door does: the tenant text, a slash, the session', () => {
    expect(unitKeyOf('{"organization":"o","account":"a"}', 'ses_1')).toBe(
      '{"organization":"o","account":"a"}/ses_1',
    )
  })

  it('says at once that it came to keep a unit and that a run began or ended, each once', () => {
    const told: unknown[] = []
    const activity = new UnitActivity(said => void told.push(said))
    activity.committed('t/a', ['session.created'])
    activity.committed('t/a', ['run.started'])
    activity.committed('t/a', ['run.attempt-started'])
    activity.committed('t/a', ['run.terminal'])
    activity.closed('t/a')
    activity.touched('t/b')
    expect(told).toEqual([
      { announce: 'held', unit: 't/a' },
      { announce: 'runs', unit: 't/a', on: true },
      { announce: 'runs', unit: 't/a', on: false },
    ])
  })

  it('says again that it keeps a unit it had let go of', () => {
    const told: unknown[] = []
    const activity = new UnitActivity(said => void told.push(said))
    activity.committed('t/a', ['session.created'])
    activity.left('t/a')
    activity.committed('t/a', ['session.mode-changed'])
    expect(told).toEqual([
      { announce: 'held', unit: 't/a' },
      { announce: 'held', unit: 't/a' },
    ])
  })
})
